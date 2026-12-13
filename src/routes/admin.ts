import { Hono } from "hono";
import { z } from "zod";
import { authenticateAdmin, clearSessionCookie, loginWithPassword, sessionCookie } from "../middleware/admin-auth";
import { recordAudit } from "../services/db";
import type { Env, RequestContext } from "../types";
import { HttpError } from "../types";

type AdminContext = { Bindings: Env; Variables: { requestContext: RequestContext } };

export const adminRouter = new Hono<AdminContext>();

adminRouter.get("/session", async (c) => {
  const identity = c.get("requestContext").actor;
  if (!identity) throw new HttpError(401, "admin_unauthorized", "Authentication required");
  return c.json({ identity: { subject: identity.subject, email: identity.email, via: identity.via } });
});

adminRouter.post("/login", async (c) => {
  let body: { password?: unknown };
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Valid JSON is required");
  }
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
  return c.json({
    settings: {
      publicBaseUrl: new URL(env.PUBLIC_BASE_URL).origin,
      allowedUpstreamHosts: (env.ALLOWED_UPSTREAM_HOSTS || "").split(/[\n,]/).map((v) => v.trim()).filter(Boolean),
      adminEmails: (env.ADMIN_EMAILS || "").split(/[\n,]/).map((v) => v.trim()).filter(Boolean),
      accessConfigured,
      passwordLoginConfigured: !!env.ADMIN_PASSWORD,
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
