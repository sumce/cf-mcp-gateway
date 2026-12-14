import { Hono } from "hono";
import type { Context } from "hono";
import { assertSlugAvailable, getAppById, incrementAuthEpoch, recordAudit, toPublicApp } from "../services/db";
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
  const { listApps } = await import("../services/db");
  const apps = await listApps(c.env);
  const base = new URL(c.env.PUBLIC_BASE_URL).origin;
  return c.json({ apps: apps.map((app) => toPublicApp(app, base)) });
});

appsRouter.post("/", async (c) => {
  const requestContext = ctx(c);
  const appId = crypto.randomUUID();
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON");
  }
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
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON");
  }
  let input;
  try {
    input = parsePatchApp(body, await getEffectiveAllowedUpstreamHosts(c.env));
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
  if (input.upstreamUrl !== undefined && input.upstreamUrl !== app.upstream_url) epoch = true;
  if (nextAuthType !== "none" && !encrypted) {
    throw new HttpError(400, "credentials_required", "Provide credentials for this authentication type");
  }
  const nextEnabled = input.enabled ?? app.enabled === 1;
  if (input.enabled !== undefined && input.enabled !== (app.enabled === 1)) epoch = true;

  await c.env.DB.prepare(
    `UPDATE apps SET name = ?, upstream_url = ?, auth_type = ?, credentials_encrypted = ?,
      enabled = ?, auth_epoch = auth_epoch + ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).bind(
    input.name ?? app.name,
    input.upstreamUrl ?? app.upstream_url,
    nextAuthType,
    encrypted,
    nextEnabled ? 1 : 0,
    epoch ? 1 : 0,
    app.id,
  ).run();
  if (epoch) {
    await c.env.DB.prepare("DELETE FROM mcp_sessions WHERE app_id = ?").bind(app.id).run();
    await revokeAppGrants(c.env, app.id);
  }
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.update", status: 200,
    durationMs: Date.now() - ctx(c).startedAt, requestId: ctx(c).requestId,
    metadata: { authEpochChanged: epoch, enabled: nextEnabled },
  });
  const updated = await getAppById(c.env, app.id);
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
  await revokeAppGrants(c.env, app.id);
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.delete", status: 200,
    durationMs: Date.now() - ctx(c).startedAt, requestId: ctx(c).requestId, metadata: { slug: app.slug },
  });
  return c.json({ ok: true });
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
  await saveTestResult(c.env, app.id, result);
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.test",
    status: result.status === "success" ? 200 : 502, durationMs: result.latencyMs,
    requestId: ctx(c).requestId,
    metadata: { protocol: result.protocol, toolCount: result.toolCount, result: result.status },
  });
  return c.json({ result });
});

appsRouter.post("/:id/revoke", async (c) => {
  const app = await getAppById(c.env, c.req.param("id"));
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  await incrementAuthEpoch(c.env, app.id);
  await revokeAppGrants(c.env, app.id);
  await recordAudit(c.env, {
    appId: app.id, actorId: ctx(c).actor?.subject, action: "app.revoke", status: 200,
    durationMs: Date.now() - ctx(c).startedAt, requestId: ctx(c).requestId,
  });
  return c.json({ ok: true, authEpoch: app.auth_epoch + 1 });
});

export async function revokeAppGrants(env: Env, appId: string): Promise<number> {
  const rows = await env.DB.prepare(
    "SELECT grant_id, subject_id FROM oauth_grants WHERE app_id = ?",
  ).bind(appId).all<{ grant_id: string; subject_id: string }>();
  const oauth = (await createAuthorizationServer(env)).getOAuthApi(env);
  let revoked = 0;
  for (const row of rows.results) {
    await oauth.revokeGrant(row.grant_id, row.subject_id).catch(() => undefined);
    revoked++;
  }
  await env.DB.prepare("DELETE FROM oauth_grants WHERE app_id = ?").bind(appId).run();
  return revoked;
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
