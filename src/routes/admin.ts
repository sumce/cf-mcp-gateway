import { Hono } from "hono";
import { z } from "zod";
import { authenticateAdmin, changeAdminPassword, clearSessionCookie, enforceSameOrigin, loginWithPassword, sessionCookie } from "../middleware/admin-auth";
import { recordAudit } from "../services/db";
import { getAdminConfig, getEffectiveAllowedUpstreamHosts, getInstallationStatus, getSystemSetting, normalizeAllowedHostList, setupTokenMatches } from "../services/installation";
import { safeEqual } from "../services/crypto";
import { hashAdminPassword, validateAdminPassword } from "../services/password";
import { formatZodError } from "../services/validation";
import { canonicalBaseUrl } from "../middleware/ssrf";
import type { AdminIdentity, Env, RequestContext } from "../types";
import { HttpError } from "../types";

type AdminContext = { Bindings: Env; Variables: { requestContext: RequestContext } };

export const adminRouter = new Hono<AdminContext>();

adminRouter.get("/status", async (c) => {
  const status = await getInstallationStatus(c.env);
  const checks: Array<{ id: string; status: "ok" | "warning" | "error"; message: string }> = [];
  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first();
    checks.push({ id: "database", status: "ok", message: "D1 is reachable" });
  } catch {
    checks.push({ id: "database", status: "error", message: "D1 is unavailable" });
  }
  try {
    canonicalBaseUrl(c.env.PUBLIC_BASE_URL);
    checks.push({ id: "origin", status: "ok", message: "Canonical origin is valid" });
  } catch {
    checks.push({ id: "origin", status: "error", message: "Configure a canonical HTTPS origin" });
  }
  checks.push({ id: "encryption", status: c.env.CREDENTIAL_MASTER_KEY ? "ok" : "error", message: c.env.CREDENTIAL_MASTER_KEY ? "Credential encryption is configured" : "Configure CREDENTIAL_MASTER_KEY" });
  checks.push({ id: "session", status: c.env.ADMIN_SESSION_SECRET && c.env.ADMIN_SESSION_SECRET.length >= 32 ? "ok" : status.mode === "ready" && c.env.ACCESS_TEAM_DOMAIN ? "warning" : "error", message: c.env.ADMIN_SESSION_SECRET && c.env.ADMIN_SESSION_SECRET.length >= 32 ? "Admin password sessions are configured" : "Configure ADMIN_SESSION_SECRET or use Access-only administration" });
  checks.push({ id: "ownership", status: status.initialized || status.setupAvailable ? "ok" : "error", message: status.initialized ? "Administrator is initialized" : status.setupAvailable ? "An ownership check is available" : "Configure SETUP_TOKEN or Cloudflare Access" });
  const preferences = {
    language: (await getSystemSetting(c.env, "language")) || "en",
    theme: (await getSystemSetting(c.env, "theme")) || "system",
    siteName: (await getSystemSetting(c.env, "siteName")) || "CF MCP Gateway",
  };
  return c.json({ status, checks, preferences }, 200, { "Cache-Control": "no-store, max-age=0" });
});

const setupSchema = z.object({
  setupToken: z.string().max(4096).optional(),
  currentPassword: z.string().max(1024).optional(),
  username: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9._-]+$/, "Username contains unsupported characters"),
  password: z.string().min(12).max(1024),
  confirmPassword: z.string().max(1024),
  allowedUpstreamHosts: z.union([z.array(z.string()), z.string()]).optional(),
  siteName: z.string().trim().min(1).max(80).optional(),
  language: z.enum(["zh-CN", "zh-TW", "en"]).optional(),
  theme: z.enum(["light", "dark", "system"]).optional(),
});

adminRouter.post("/setup", async (c) => {
  enforceSameOrigin(c.req.raw, c.env.PUBLIC_BASE_URL);
  const config = await getAdminConfig(c.env);
  if (!config) throw new HttpError(503, "migration_required", "Apply the admin control-plane migration before setup");
  if (config.initialized === 1) throw new HttpError(409, "already_initialized", "Administrator setup has already been completed");
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new HttpError(400, "invalid_json", "Valid JSON is required"); }
  let body: z.infer<typeof setupSchema>;
  try { body = setupSchema.parse(raw); } catch (error) { if (error instanceof z.ZodError) throw formatZodError(error); throw error; }
  if (body.password !== body.confirmPassword) throw new HttpError(400, "password_mismatch", "Passwords do not match");
  try { validateAdminPassword(body.password); } catch { throw new HttpError(400, "invalid_password", "Administrator password must be between 12 and 1024 characters"); }

  let accessIdentity: AdminIdentity | null = null;
  try {
    const identity = await authenticateAdmin(c.req.raw, c.env);
    if (identity.via === "access") accessIdentity = identity;
  } catch (error) {
    if (error instanceof HttpError && error.code === "control_plane_unavailable") throw error;
    // Token or legacy-password ownership can be used when Access is not set up.
  }
  const legacyVerified = !!body.currentPassword && !!c.env.ADMIN_PASSWORD && body.currentPassword.length <= 1024
    && body.currentPassword.length === c.env.ADMIN_PASSWORD.length
    && safeEqual(body.currentPassword, c.env.ADMIN_PASSWORD);
  if (!accessIdentity && !setupTokenMatches(c.env, body.setupToken) && !legacyVerified) {
    throw new HttpError(403, "setup_ownership_required", "A valid one-time setup token or existing administrator credential is required");
  }
  if (!accessIdentity && (!c.env.ADMIN_SESSION_SECRET || c.env.ADMIN_SESSION_SECRET.length < 32)) {
    throw new HttpError(503, "admin_auth_not_configured", "ADMIN_SESSION_SECRET must contain at least 32 characters for password login");
  }

  const allowedHosts = body.allowedUpstreamHosts === undefined
    ? normalizeAllowedHostList(await getEffectiveAllowedUpstreamHosts(c.env))
    : normalizeAllowedHostList(body.allowedUpstreamHosts);
  const passwordHash = await hashAdminPassword(body.password);
  const settings = [
    ["allowed_upstream_hosts", JSON.stringify(allowedHosts)] as const,
    ["site_name", body.siteName || "CF MCP Gateway"] as const,
    ["language", body.language || "en"] as const,
    ["theme", body.theme || "system"] as const,
  ];
  // D1 batch runs atomically. Settings are conditional on this request's
  // unique password hash winning the singleton claim, so a concurrent loser
  // cannot commit a partial setup or overwrite the winner's settings.
  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE admin_config SET initialized = 1, username = ?, password_hash = ?, setup_completed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP WHERE id = 1 AND initialized = 0`,
    ).bind(body.username, passwordHash),
    ...settings.map(([key, value]) => c.env.DB.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       SELECT ?, ?, CURRENT_TIMESTAMP
       WHERE EXISTS (SELECT 1 FROM admin_config WHERE id = 1 AND initialized = 1 AND password_hash = ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).bind(key, value, passwordHash)),
  ]);
  if ((results[0]?.meta?.changes ?? 0) !== 1) {
    throw new HttpError(409, "already_initialized", "Administrator setup has already been completed");
  }
  const login = accessIdentity
    ? { token: null, identity: accessIdentity }
    : await loginWithPassword(c.req.raw, c.env, body.password);
  await recordAudit(c.env, { actorId: login.identity.subject, action: "admin.setup", status: 201, requestId: c.get("requestContext").requestId });
  const responseHeaders: Record<string, string> = {};
  if (login.token) responseHeaders["Set-Cookie"] = sessionCookie(login.token, 8 * 60 * 60, c.env.PUBLIC_BASE_URL);
  return c.json({ identity: login.identity, status: await getInstallationStatus(c.env) }, 201, responseHeaders);
});

adminRouter.get("/session", async (c) => {
  const identity = c.get("requestContext").actor;
  if (!identity) throw new HttpError(401, "admin_unauthorized", "Authentication required");
  return c.json({ identity: { subject: identity.subject, email: identity.email, via: identity.via } });
});

adminRouter.post("/login", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Valid JSON is required");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "invalid_json", "A JSON object is required");
  const body = raw as { password?: unknown };
  if (typeof body.password !== "string") throw new HttpError(400, "password_required", "Password is required");
  const result = await loginWithPassword(c.req.raw, c.env, body.password);
  await recordAudit(c.env, {
    actorId: result.identity.subject, action: "admin.login", status: 200,
    requestId: c.get("requestContext").requestId,
  });
  return c.json(
    { identity: result.identity },
    200,
    { "Set-Cookie": sessionCookie(result.token, 8 * 60 * 60, c.env.PUBLIC_BASE_URL) },
  );
});

adminRouter.post("/logout", async (c) => {
  return c.json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(c.env.PUBLIC_BASE_URL) });
});

adminRouter.post("/password", async (c) => {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new HttpError(400, "invalid_json", "Valid JSON is required"); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "invalid_json", "A JSON object is required");
  const body = raw as { currentPassword?: unknown; password?: unknown; confirmPassword?: unknown };
  if (typeof body.currentPassword !== "string" || typeof body.password !== "string" || typeof body.confirmPassword !== "string") {
    throw new HttpError(400, "password_required", "Current, new and confirmation passwords are required");
  }
  if (body.password !== body.confirmPassword) throw new HttpError(400, "password_mismatch", "Passwords do not match");
  const username = await changeAdminPassword(c.env, body.currentPassword, body.password);
  const identity = c.get("requestContext").actor;
  await recordAudit(c.env, { actorId: identity?.subject || `password:${username}`, action: "admin.password_change", status: 200, requestId: c.get("requestContext").requestId });
  return c.json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(c.env.PUBLIC_BASE_URL) });
});

adminRouter.get("/logs", async (c) => {
  const page = Math.max(1, Number(c.req.query("page") || 1));
  const pageSize = Math.min(100, Math.max(10, Number(c.req.query("pageSize") || 25)));
  const offset = (page - 1) * pageSize;
  const appId = c.req.query("appId");
  const action = c.req.query("action");
  const conditions: string[] = [];
  const bindings: string[] = [];
  if (appId) {
    conditions.push("l.app_id = ?");
    bindings.push(appId);
  }
  if (action) {
    conditions.push("l.action LIKE ?");
    bindings.push(`${action.slice(0, 40)}%`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await c.env.DB.prepare(
    `SELECT l.id, l.app_id, l.actor_id, l.action, l.status, l.duration_ms,
      l.request_id, l.metadata, l.created_at, a.name AS app_name, a.slug
     FROM audit_logs l LEFT JOIN apps a ON a.id = l.app_id
     ${where} ORDER BY l.created_at DESC, l.rowid DESC LIMIT ? OFFSET ?`,
  ).bind(...bindings, pageSize, offset).all<Record<string, unknown>>();
  const count = await c.env.DB.prepare(`SELECT COUNT(*) AS total FROM audit_logs l ${where}`)
    .bind(...bindings).first<{ total: number }>();
  const logs = result.results.map((row) => ({
    id: row.id,
    appId: row.app_id,
    appName: row.app_name ?? null,
    slug: row.slug ?? null,
    actorId: row.actor_id,
    action: row.action,
    status: row.status,
    durationMs: row.duration_ms,
    requestId: row.request_id,
    createdAt: row.created_at,
    metadata: safeMetadata(row.metadata),
  }));
  return c.json({ logs, pagination: { page, pageSize, total: count?.total ?? 0 } });
});

adminRouter.get("/grants", async (c) => {
  const result = await c.env.DB.prepare(
    `SELECT g.grant_id, g.app_id, g.subject_id, g.client_id, g.scopes,
      g.created_at, g.last_used_at, a.name AS app_name, a.slug, a.enabled
     FROM oauth_grants g LEFT JOIN apps a ON a.id = g.app_id
     ORDER BY g.created_at DESC`,
  ).all<Record<string, unknown>>();
  return c.json({
    grants: result.results.map((row) => ({
      id: row.grant_id,
      appId: row.app_id,
      appName: row.app_name ?? "Deleted app",
      slug: row.slug ?? null,
      subject: row.subject_id,
      clientId: row.client_id,
      scopes: String(row.scopes || "").split(" ").filter(Boolean),
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
      appEnabled: row.enabled === 1,
    })),
  });
});

adminRouter.post("/grants/:id/revoke", async (c) => {
  const id = c.req.param("id");
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(id)) throw new HttpError(400, "invalid_grant_id", "Invalid grant ID");
  const row = await c.env.DB.prepare("SELECT app_id, subject_id FROM oauth_grants WHERE grant_id = ?")
    .bind(id).first<{ app_id: string; subject_id: string }>();
  if (!row) throw new HttpError(404, "grant_not_found", "Grant record not found or already revoked");
  const { createAuthorizationServer } = await import("../services/oauth");
  const oauth = (await createAuthorizationServer(c.env)).getOAuthApi(c.env);
  await oauth.revokeGrant(id, row.subject_id);
  await c.env.DB.prepare("DELETE FROM oauth_grants WHERE grant_id = ?").bind(id).run();
  await recordAudit(c.env, {
    appId: row.app_id, actorId: c.get("requestContext").actor?.subject,
    action: "grant.revoke", status: 200, requestId: c.get("requestContext").requestId,
  });
  return c.json({ ok: true });
});

adminRouter.get("/settings", async (c) => {
  const env = c.env;
  const accessConfigured = !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
  const allowedUpstreamHosts = (await getEffectiveAllowedUpstreamHosts(env)).split(",").filter(Boolean);
  const siteName = (await getSystemSetting(env, "site_name")) || "CF MCP Gateway";
  const language = (await getSystemSetting(env, "language")) || "en";
  const theme = (await getSystemSetting(env, "theme")) || "system";
  return c.json({
    settings: {
      publicBaseUrl: new URL(env.PUBLIC_BASE_URL).origin,
      allowedUpstreamHosts,
      siteName,
      language,
      theme,
      adminEmails: (env.ADMIN_EMAILS || "").split(/[\n,]/).map((v) => v.trim()).filter(Boolean),
      accessConfigured,
      passwordLoginConfigured: !!env.ADMIN_PASSWORD || !!(await getAdminConfig(env))?.initialized,
      dcrEnabled: env.ENABLE_DCR !== "false",
      cimdEnabled: env.ENABLE_CIMD !== "false",
      credentialKeyVersion: env.CREDENTIAL_KEY_VERSION || "v1",
      credentialMasterKeyConfigured: !!env.CREDENTIAL_MASTER_KEY,
      logRetentionDays: Math.min(365, Math.max(1, Number(env.LOG_RETENTION_DAYS || 30))),
      protocol: "Streamable HTTP (JSON and SSE)",
      scope: "mcp:access",
    },
  });
});

const settingsSchema = z.object({
  allowedUpstreamHosts: z.union([z.array(z.string()), z.string()]).optional(),
  siteName: z.string().trim().min(1).max(80).optional(),
  language: z.enum(["zh-CN", "zh-TW", "en"]).optional(),
  theme: z.enum(["light", "dark", "system"]).optional(),
});

adminRouter.patch("/settings", async (c) => {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new HttpError(400, "invalid_json", "Valid JSON is required"); }
  let body: z.infer<typeof settingsSchema>;
  try { body = settingsSchema.parse(raw); } catch (error) { if (error instanceof z.ZodError) throw formatZodError(error); throw error; }
  const updates: Array<[string, string]> = [];
  if (body.allowedUpstreamHosts !== undefined) updates.push(["allowed_upstream_hosts", JSON.stringify(normalizeAllowedHostList(body.allowedUpstreamHosts))]);
  if (body.siteName !== undefined) updates.push(["site_name", body.siteName]);
  if (body.language !== undefined) updates.push(["language", body.language]);
  if (body.theme !== undefined) updates.push(["theme", body.theme]);
  if (updates.length === 0) throw new HttpError(400, "no_settings", "No editable settings were supplied");
  try {
    await c.env.DB.batch(updates.map(([key, value]) => c.env.DB.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    ).bind(key, value)));
  } catch {
    throw new HttpError(503, "settings_unavailable", "Apply the admin control-plane migration before editing settings");
  }
  await recordAudit(c.env, { actorId: c.get("requestContext").actor?.subject, action: "settings.update", status: 200, requestId: c.get("requestContext").requestId, metadata: { keys: updates.map(([key]) => key).join(",") } });
  return c.json({ ok: true });
});

function safeMetadata(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export const loginSchema = z.object({ password: z.string().min(1).max(1024) });

// Keep authentication imported here for route-level integration checks.
void authenticateAdmin;
