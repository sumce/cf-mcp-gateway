import { Hono } from "hono";
import type { Context } from "hono";
import { assertSlugAvailable, getAppById, incrementAuthEpoch, recordAudit, searchAppsPage, toPublicApp } from "../services/db";
import { encryptSecret, loadMasterKeys } from "../services/crypto";
import { parseCreateApp, parsePatchApp, formatZodError } from "../services/validation";
import { saveTestResult, testMcpConnection } from "../services/test-connection";
import { createAuthorizationServer } from "../services/oauth";
import type { Env, RequestContext } from "../types";
import { HttpError } from "../types";
import { safeErrorMessage } from "../services/http";
import { z } from "zod";
import { getEffectiveAllowedUpstreamHosts } from "../services/installation";
import { validateUpstreamUrl } from "../middleware/ssrf";

type AppContext = { Bindings: Env; Variables: { requestContext: RequestContext } };

export const appsRouter = new Hono<AppContext>();

function ctx(c: Context<AppContext>): RequestContext {
  return c.get("requestContext");
}

async function encryptCredentials(env: Env, appId: string, value: unknown): Promise<string> {
  const keys = await loadMasterKeys(env);
  return encryptSecret(keys, appId, "upstream-credentials", JSON.stringify(value));
}

appsRouter.get("/", async (c) => {
  const parseIntQuery = (name: string, fallback: number, minimum: number, maximum: number) => {
    const raw = c.req.query(name);
    if (raw === undefined) return fallback;
    if (!/^\d+$/.test(raw)) throw new HttpError(400, "invalid_pagination", `${name} must be a positive integer`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new HttpError(400, "invalid_pagination", `${name} is outside the supported range`);
    }
    return value;
  };
  const page = parseIntQuery("page", 1, 1, 100_000);
  const pageSize = parseIntQuery("pageSize", 25, 1, 100);
  const query = (c.req.query("q") || "").trim().slice(0, 80);
  const status = c.req.query("status") || "all";
  const sort = c.req.query("sort") || "updated";
  if (!["all", "enabled", "disabled", "untested", "success", "error"].includes(status)) {
    throw new HttpError(400, "invalid_filter", "Unsupported server status filter");
  }
  if (!["updated", "created", "name", "status"].includes(sort)) {
    throw new HttpError(400, "invalid_sort", "Unsupported server sort order");
  }
  const result = await searchAppsPage(c.env, { page, pageSize, query, status, sort });
  const base = new URL(c.env.PUBLIC_BASE_URL).origin;
  return c.json({
    apps: result.apps.map((app) => toPublicApp(app, base)),
    pagination: { page, pageSize, total: result.total },
  });
});

appsRouter.post("/", async (c) => {
  const requestContext = ctx(c);
  const appId = crypto.randomUUID();
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON");
  }
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new HttpError(400, "invalid_request", "Request body must be a JSON object");
  }
  const body = rawBody as Record<string, unknown>;
  let input;
  try {
    input = parseCreateApp(body, await getEffectiveAllowedUpstreamHosts(c.env));
  } catch (error) {
    if (error instanceof z.ZodError) throw formatZodError(error);
    throw error;
  }
  await assertSlugAvailable(c.env, input.slug!);
  const encrypted = input.credentialsProvided
    ? await encryptCredentials(c.env, appId, input.credentials)
    : null;
  try {
    await c.env.DB.prepare(
      `INSERT INTO apps (id, slug, name, upstream_url, auth_type, credentials_encrypted,
        credential_key_version, enabled, auth_epoch)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).bind(
      appId, input.slug, input.name, input.upstreamUrl, input.authType, encrypted,
      c.env.CREDENTIAL_KEY_VERSION || "v1", input.enabled ? 1 : 0,
    ).run();
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new HttpError(409, "slug_conflict", "This slug is already in use");
    }
    throw error;
  }
  await recordAudit(c.env, {
    appId, actorId: requestContext.actor?.subject, action: "app.create", status: 201,
    durationMs: Date.now() - requestContext.startedAt, requestId: requestContext.requestId,
    metadata: { slug: input.slug ?? null, authType: input.authType, enabled: input.enabled },
  });
  const app = await getAppById(c.env, appId);
  return c.json({ app: toPublicApp(app!, new URL(c.env.PUBLIC_BASE_URL).origin) }, 201);
});

appsRouter.get("/:id", async (c) => {
  const app = await getAppById(c.env, c.req.param("id"));
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  return c.json({ app: toPublicApp(app, new URL(c.env.PUBLIC_BASE_URL).origin) });
});

appsRouter.patch("/:id", async (c) => {
  const app = await getAppById(c.env, c.req.param("id"));
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON");
  }
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new HttpError(400, "invalid_request", "Request body must be a JSON object");
  }
  const body = rawBody as Record<string, unknown>;
  let input;
  try {
    input = parsePatchApp(body, await getEffectiveAllowedUpstreamHosts(c.env), app.auth_type);
  } catch (error) {
    if (error instanceof z.ZodError) throw formatZodError(error);
    throw error;
  }
  const nextAuthType = input.authType ?? app.auth_type;
  const authTypeChanged = nextAuthType !== app.auth_type;
  let encrypted = app.credentials_encrypted;
  let epoch = false;
  if (input.clearCredentials) {
    encrypted = null;
    epoch = true;
  }
  if (input.credentialsProvided) {
    if (nextAuthType === "none") throw new HttpError(400, "credentials_forbidden", "Cannot store credentials for no-auth upstream");
    encrypted = await encryptCredentials(c.env, app.id, input.credentials);
    epoch = true;
  } else if (authTypeChanged) {
    // A bearer token must never be reinterpreted as custom headers or vice versa.
    encrypted = null;
    epoch = true;
  }
  if (authTypeChanged) epoch = true;
  const upstreamChanged = input.upstreamUrl !== undefined && input.upstreamUrl !== app.upstream_url;
  if (upstreamChanged) epoch = true;
  if (nextAuthType !== "none" && !encrypted) {
    throw new HttpError(400, "credentials_required", "Provide credentials for this authentication type");
  }
  const connectionChanged = upstreamChanged || authTypeChanged || input.credentialsProvided || input.clearCredentials;
  if (!input.name && input.enabled === undefined && !upstreamChanged && !authTypeChanged && !input.credentialsProvided && !input.clearCredentials) {
    throw new HttpError(400, "no_changes", "Provide at least one application setting to update");
  }
  const nextEnabled = input.enabled ?? app.enabled === 1;
  if (input.enabled !== undefined && input.enabled !== (app.enabled === 1)) epoch = true;

  const updatedResult = await c.env.DB.prepare(
    `UPDATE apps SET name = ?, upstream_url = ?, auth_type = ?, credentials_encrypted = ?,
      enabled = ?, auth_epoch = auth_epoch + ?,
      last_test_status = CASE WHEN ? = 1 THEN NULL ELSE last_test_status END,
      last_test_at = CASE WHEN ? = 1 THEN NULL ELSE last_test_at END,
      last_test_latency_ms = CASE WHEN ? = 1 THEN NULL ELSE last_test_latency_ms END,
      last_test_protocol = CASE WHEN ? = 1 THEN NULL ELSE last_test_protocol END,
      last_test_tool_count = CASE WHEN ? = 1 THEN NULL ELSE last_test_tool_count END,
      last_test_error = CASE WHEN ? = 1 THEN NULL ELSE last_test_error END,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND deleted_at IS NULL AND name = ? AND slug = ? AND upstream_url = ?
       AND auth_type = ? AND enabled = ? AND auth_epoch = ? AND credentials_encrypted IS ?`,
  ).bind(
    input.name ?? app.name,
    input.upstreamUrl ?? app.upstream_url,
    nextAuthType,
    encrypted,
    nextEnabled ? 1 : 0,
    epoch ? 1 : 0,
    connectionChanged ? 1 : 0,
    connectionChanged ? 1 : 0,
    connectionChanged ? 1 : 0,
    connectionChanged ? 1 : 0,
    connectionChanged ? 1 : 0,
    connectionChanged ? 1 : 0,
    app.id,
    app.name,
    app.slug,
    app.upstream_url,
    app.auth_type,
    app.enabled,
    app.auth_epoch,
    app.credentials_encrypted,
  ).run();
  if ((updatedResult.meta?.changes ?? 0) !== 1) {
    throw new HttpError(409, "app_changed", "This application changed while you were editing it. Reload and retry");
  }
  let pendingCleanup = 0;
  if (epoch) {
    await c.env.DB.prepare("DELETE FROM mcp_sessions WHERE app_id = ?").bind(app.id).run();
    const revocation = await revokeAppGrants(c.env, app.id);
    pendingCleanup = revocation.pendingCleanup;
  }
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.update", status: pendingCleanup > 0 ? 202 : 200,
    durationMs: Date.now() - ctx(c).startedAt, requestId: ctx(c).requestId,
    metadata: { authEpochChanged: epoch, enabled: nextEnabled, revocationCleanupPending: pendingCleanup > 0 },
  });
  const updated = await getAppById(c.env, app.id);
  if (pendingCleanup > 0) {
    return c.json({
      app: toPublicApp(updated!, new URL(c.env.PUBLIC_BASE_URL).origin),
      accessBlocked: true,
      revocationComplete: false,
      pendingCleanup,
    }, 202);
  }
  return c.json({ app: toPublicApp(updated!, new URL(c.env.PUBLIC_BASE_URL).origin) });
});

appsRouter.delete("/:id", async (c) => {
  const app = await getAppById(c.env, c.req.param("id"));
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE apps SET deleted_at = CURRENT_TIMESTAMP, enabled = 0, auth_epoch = auth_epoch + 1, credentials_encrypted = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(app.id),
    c.env.DB.prepare("INSERT INTO revoked_slugs (slug, app_id) VALUES (?, ?) ON CONFLICT(slug) DO NOTHING").bind(app.slug, app.id),
    c.env.DB.prepare("DELETE FROM mcp_sessions WHERE app_id = ?").bind(app.id),
  ]);
  const revocation = await revokeAppGrants(c.env, app.id);
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.delete", status: revocation.pendingCleanup > 0 ? 202 : 200,
    durationMs: Date.now() - ctx(c).startedAt, requestId: ctx(c).requestId,
    metadata: { slug: app.slug, revocationCleanupPending: revocation.pendingCleanup > 0 },
  });
  return revocation.pendingCleanup > 0
    ? c.json({ ok: false, accessBlocked: true, revocationComplete: false, pendingCleanup: revocation.pendingCleanup }, 202)
    : c.json({ ok: true, accessBlocked: true, revocationComplete: true });
});

appsRouter.post("/:id/test", async (c) => {
  const app = await getAppById(c.env, c.req.param("id"));
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  try {
    validateUpstreamUrl(app.upstream_url, await getEffectiveAllowedUpstreamHosts(c.env));
  } catch (error) {
    if (error instanceof HttpError) throw new HttpError(409, "upstream_policy_blocked", "This upstream is no longer allowed by the current allowlist");
    throw error;
  }
  const result = await testMcpConnection(c.env, app);
  const saved = await saveTestResult(c.env, app, result);
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.test",
    status: result.status === "success" ? 200 : 502, durationMs: result.latencyMs,
    requestId: ctx(c).requestId,
    metadata: { protocol: result.protocol, toolCount: result.toolCount, result: result.status },
  });
  return c.json({ result, stale: !saved });
});

appsRouter.post("/:id/revoke", async (c) => {
  const app = await getAppById(c.env, c.req.param("id"));
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  const authEpoch = await incrementAuthEpoch(c.env, app.id);
  const revocation = await revokeAppGrants(c.env, app.id);
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.revoke", status: revocation.pendingCleanup > 0 ? 202 : 200,
    durationMs: Date.now() - ctx(c).startedAt, requestId: ctx(c).requestId,
    metadata: { revocationCleanupPending: revocation.pendingCleanup > 0 },
  });
  return revocation.pendingCleanup > 0
    ? c.json({ ok: false, accessBlocked: true, revocationComplete: false, pendingCleanup: revocation.pendingCleanup, authEpoch }, 202)
    : c.json({ ok: true, accessBlocked: true, revocationComplete: true, authEpoch });
});

export async function revokeAppGrants(env: Env, appId: string): Promise<{ attempted: number; providerRevoked: number; pendingCleanup: number }> {
  let rows: { results: Array<{ grant_id: string; subject_id: string }> };
  try {
    rows = await env.DB.prepare(
      "SELECT grant_id, subject_id FROM oauth_grants WHERE app_id = ?",
    ).bind(appId).all<{ grant_id: string; subject_id: string }>();
  } catch {
    return { attempted: 0, providerRevoked: 0, pendingCleanup: 1 };
  }
  let oauth: ReturnType<(Awaited<ReturnType<typeof createAuthorizationServer>>)["getOAuthApi"]>;
  try {
    oauth = (await createAuthorizationServer(env)).getOAuthApi(env);
  } catch {
    return { attempted: rows.results.length, providerRevoked: 0, pendingCleanup: Math.max(1, rows.results.length) };
  }
  let providerRevoked = 0;
  let pendingCleanup = 0;
  for (const row of rows.results) {
    try {
      await oauth.revokeGrant(row.grant_id, row.subject_id);
      providerRevoked++;
    } catch {
      pendingCleanup++;
      continue;
    }
    try {
      await env.DB.prepare("DELETE FROM oauth_grants WHERE grant_id = ? AND subject_id = ?")
        .bind(row.grant_id, row.subject_id).run();
    } catch {
      pendingCleanup++;
    }
  }
  return { attempted: rows.results.length, providerRevoked, pendingCleanup };
}

function isUniqueConstraint(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

appsRouter.onError((error, c) => {
  if (error instanceof z.ZodError) error = formatZodError(error);
  const message = safeErrorMessage(error);
  const status = error instanceof HttpError ? error.status : 500;
  const code = error instanceof HttpError ? error.code : "internal_error";
  if (status >= 500) console.error("admin_api_error", JSON.stringify({ code, status, requestId: ctx(c).requestId }));
  return c.json({ error: { code, message, requestId: ctx(c).requestId } }, status as 400);
});
