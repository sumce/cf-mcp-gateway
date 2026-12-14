import { Hono } from "hono";
import { adminRouter } from "./routes/admin";
import { appsRouter } from "./routes/apps";
import { mcpRouter } from "./routes/mcp";
import { oauthUiRouter } from "./routes/oauth";
import { authenticateAdmin, enforceSameOrigin } from "./middleware/admin-auth";
import { adminBucket, enforceRateLimit } from "./middleware/rate-limit";
import { createAuthorizationServer, issuerUrl, OAUTH_SCOPE } from "./services/oauth";
import { getAppBySlug, listActiveResources, purgeOldLogs, recordAudit } from "./services/db";
import { canonicalBaseUrl } from "./middleware/ssrf";
import type { Env, RequestContext } from "./types";
import { HttpError } from "./types";
import { apiError, getClientIp, noStoreHeaders, requestId, safeErrorMessage } from "./services/http";

type AppContext = { Bindings: Env; Variables: { requestContext: RequestContext } };

const app = new Hono<AppContext>();

app.use("*", async (c, next) => {
  const id = c.req.header("x-request-id")?.slice(0, 80) || requestId();
  c.set("requestContext", { requestId: id, startedAt: Date.now() });
  c.header("X-Request-Id", id);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (c.req.path.startsWith("/api/") || c.req.path === "/authorize" || c.req.path.startsWith("/.well-known/") || c.req.path === "/token") {
    c.header("Cache-Control", "no-store, max-age=0");
  }
  await next();
});

app.get("/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first();
    return c.json({ status: "ok" }, 200, noStoreHeaders());
  } catch {
    return c.json({ status: "degraded" }, 503, noStoreHeaders());
  }
});

app.get("/.well-known/oauth-protected-resource/:slug/mcp", async (c) => {
  const slug = c.req.param("slug");
  const record = await getAppBySlug(c.env, slug, true);
  if (!record) throw new HttpError(404, "resource_not_found", "Protected resource not found");
  const origin = issuerUrl(c.env);
  return c.json({
    resource: `${origin}/${slug}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [OAUTH_SCOPE],
    resource_name: record.name,
  }, 200, noStoreHeaders());
});

app.get("/.well-known/oauth-protected-resource/mcp", async (c) => {
  throw new HttpError(404, "resource_not_found", "Each MCP app has its own resource metadata document");
});

// OAuth protocol endpoints are owned by the official provider. /authorize UI is routed first.
app.use("/token", async (c, next) => {
  if (!["POST", "OPTIONS"].includes(c.req.method)) throw new HttpError(405, "method_not_allowed", "Method not allowed");
  await enforceRateLimit(c.env, `oauth-token:${getClientIp(c.req.raw)}`, 120);
  await next();
});
app.use("/register", async (c, next) => {
  await enforceRateLimit(c.env, `oauth-register:${getClientIp(c.req.raw)}`, 30);
  await next();
});

app.route("/", oauthUiRouter);

app.all("/token", async (c) => {
  if (c.req.method === "POST") {
    const cloned = c.req.raw.clone();
    const form = await cloned.formData().catch(() => null);
    const revocationToken = form?.get("token");
    const isRevocation = form instanceof FormData && !form.get("grant_type") && typeof revocationToken === "string";
    const grantId = isRevocation ? String(revocationToken).split(":")[1] : null;
    const subject = isRevocation ? String(revocationToken).split(":").slice(0, -2).join(":") : null;
    const response = await (await createAuthorizationServer(c.env)).fetch(c.req.raw, c.env, workerExecutionContext(c));
    if (response.ok && grantId && subject) {
      await c.env.DB.prepare("DELETE FROM oauth_grants WHERE grant_id = ? AND subject_id = ?")
        .bind(grantId, subject.replace(/:/g, "_")).run().catch(() => undefined);
    }
    return response;
  }
  const server = await createAuthorizationServer(c.env);
  return server.fetch(c.req.raw, c.env, workerExecutionContext(c));
});
app.all("/register", async (c) => {
  const server = await createAuthorizationServer(c.env);
  return server.fetch(c.req.raw, c.env, workerExecutionContext(c));
});
app.get("/.well-known/oauth-authorization-server", async (c) => {
  const server = await createAuthorizationServer(c.env);
  const response = await server.fetch(c.req.raw, c.env, workerExecutionContext(c));
  if ((await listActiveResources(c.env, issuerUrl(c.env))).length === 0) {
    const body = await response.json() as Record<string, unknown>;
    body.protected_resources = [];
    return c.json(body, response.status as 200, Object.fromEntries(response.headers.entries()));
  }
  return response;
});

// Login is rate-limited by IP and does not require an existing session.
app.post("/api/admin/login", async (c, next) => {
  await enforceRateLimit(c.env, `login:${getClientIp(c.req.raw)}`, 10);
  await next();
});
app.post("/api/admin/setup", async (c, next) => {
  await enforceRateLimit(c.env, `setup:${getClientIp(c.req.raw)}`, 5);
  await next();
});

app.use("/api/admin/*", async (c, next) => {
  if (c.req.path === "/api/admin/login" || c.req.path === "/api/admin/status" || c.req.path === "/api/admin/setup") return next();
  const identity = await authenticateAdmin(c.req.raw, c.env);
  c.get("requestContext").actor = identity;
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) enforceSameOrigin(c.req.raw, issuerUrl(c.env));
  await enforceRateLimit(c.env, adminBucket(getClientIp(c.req.raw), identity.subject));
  await next();
});

app.use("/api/apps/*", async (c, next) => {
  const identity = await authenticateAdmin(c.req.raw, c.env);
  c.get("requestContext").actor = identity;
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) enforceSameOrigin(c.req.raw, issuerUrl(c.env));
  await enforceRateLimit(c.env, adminBucket(getClientIp(c.req.raw), identity.subject));
  await next();
});
app.use("/api/apps", async (c, next) => {
  const identity = await authenticateAdmin(c.req.raw, c.env);
  c.get("requestContext").actor = identity;
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) enforceSameOrigin(c.req.raw, issuerUrl(c.env));
  await enforceRateLimit(c.env, adminBucket(getClientIp(c.req.raw), identity.subject));
  await next();
});

app.route("/api/apps", appsRouter);
app.route("/api/admin", adminRouter);

app.get("/api/dashboard", async (c) => {
  const identity = await authenticateAdmin(c.req.raw, c.env);
  c.get("requestContext").actor = identity;
  const [apps, calls, errors, grants] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS enabled FROM apps WHERE deleted_at IS NULL").first<{ total: number; enabled: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE action = 'mcp.request' AND created_at >= datetime('now', '-24 hours')").first<{ total: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE action = 'mcp.request' AND status >= 400 AND created_at >= datetime('now', '-24 hours')").first<{ total: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) AS total FROM oauth_grants").first<{ total: number }>(),
  ]);
  return c.json({
    stats: {
      apps: apps?.total ?? 0,
      enabledApps: apps?.enabled ?? 0,
      calls24h: calls?.total ?? 0,
      errors24h: errors?.total ?? 0,
      activeGrants: grants?.total ?? 0,
    },
  });
});

app.route("/", mcpRouter);

app.get("/admin", (c) => c.redirect("/admin/", 302));
app.get("/admin/*", async (c) => {
  if (!c.env.ASSETS) throw new HttpError(503, "assets_unavailable", "Admin assets are unavailable");
  return c.env.ASSETS.fetch(c.req.raw);
});
app.get("/", (c) => c.redirect("/admin/", 302));

app.notFound((c) => {
  if (c.req.path.startsWith("/api/") || c.req.path.endsWith("/mcp")) {
    return apiError(404, "not_found", "Not found", c.get("requestContext").requestId);
  }
  if (c.req.path.startsWith("/admin/") && c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  return apiError(404, "not_found", "Not found", c.get("requestContext").requestId);
});

app.onError((error, c) => {
  if (error instanceof HttpError) {
    if (error.status >= 500) console.error("request_error", JSON.stringify({ code: error.code, requestId: c.get("requestContext")?.requestId }));
    if (c.req.path.startsWith("/api/")) {
      return apiError(error.status, error.code, error.message, c.get("requestContext")?.requestId, error.headers);
    }
    return apiError(error.status, error.code, error.message, undefined, error.headers);
  }
  const message = safeErrorMessage(error);
  console.error("unhandled_error", JSON.stringify({ message: error instanceof Error ? error.name : "unknown", requestId: c.get("requestContext")?.requestId }));
  if (c.req.path.startsWith("/api/")) {
    return apiError(500, "internal_error", message, c.get("requestContext")?.requestId);
  }
  return apiError(500, "internal_error", message);
});

function workerExecutionContext(c: { executionCtx: unknown }): ExecutionContext {
  return c.executionCtx as ExecutionContext;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext & { mapVirtualHost?: unknown; tracing?: unknown; abort?: unknown }): Promise<Response> {
    canonicalBaseUrl(env.PUBLIC_BASE_URL);
    return app.fetch(request, env, ctx);
  },
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      await purgeOldLogs(env);
      await env.DB.prepare("DELETE FROM mcp_sessions WHERE expires_at < ?").bind(Math.floor(Date.now() / 1000)).run();
      const oauth = (await createAuthorizationServer(env)).getOAuthApi(env);
      await oauth.purgeExpiredData().catch(() => undefined);
      await recordAudit(env, { action: "maintenance.cleanup", requestId: requestId() });
    })());
  },
};
