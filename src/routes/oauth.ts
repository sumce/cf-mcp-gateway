import { Hono } from "hono";
import {
  AuthorizationError,
  CimdFetchError,
  authorizationErrorRedirect,
  type AuthRequest,
  type ConsentDescription,
} from "@cloudflare/workers-oauth-provider";
import { authenticateAdmin, loginWithPassword, safeNextPath, sessionCookie } from "../middleware/admin-auth";
import { assertAuthorizationResource, createAuthorizationServer, OAUTH_SCOPE } from "../services/oauth";
import { recordAudit } from "../services/db";
import type { AdminIdentity, Env } from "../types";
import { HttpError } from "../types";

type OAuthContext = { Bindings: Env };

export const oauthUiRouter = new Hono<OAuthContext>();

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
}

function page(title: string, body: string, status = 200, headers?: Headers): Response {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
  <style>:root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui,sans-serif;background:#0b0f14;color:#e7edf3}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px}main{width:min(520px,100%);background:#121923;border:1px solid #243141;border-radius:20px;padding:32px;box-shadow:0 24px 80px #0006}h1{font-size:24px;margin:0 0 12px}p{color:#a9b7c6;line-height:1.6}label{display:block;margin:18px 0 8px;font-size:13px;color:#c8d4df}input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid #33445a;background:#0b1119;color:#fff}button{cursor:pointer;border:0;border-radius:10px;padding:12px 18px;font-weight:650;margin:16px 8px 0 0}button.primary{background:#34d399;color:#06281c}button.secondary{background:#253243;color:#dce6ef}.notice{border-left:3px solid #f59e0b;padding:10px 14px;background:#f59e0b12;color:#f3d6a0}.meta{font-family:ui-monospace,monospace;overflow-wrap:anywhere;color:#8fd7ff}.error{border-left-color:#fb7185;background:#fb718512;color:#fecdd3}a{color:#6ee7b7}</style></head><body><main>${body}</main></body></html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Referrer-Policy": "no-referrer",
      ...Object.fromEntries(headers?.entries() || []),
    },
  });
}

function loginPage(next: string, error?: string): Response {
  return page("Administrator sign in", `
    <h1>Administrator sign in</h1>
    <p>Sign in to approve MCP client access. This is separate from the MCP token issued to the client.</p>
    ${error ? `<p class="notice error">${escapeHtml(error)}</p>` : ""}
    <form method="post" action="/authorize">
      <input type="hidden" name="next" value="${escapeHtml(next)}">
      <label for="password">Administrator password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
      <button class="primary" type="submit">Sign in and continue</button>
    </form>`);
}

function consentPage(details: ConsentDescription, handle: string, appName: string, scope: string): Response {
  const clientName = escapeHtml(details.clientName);
  const domain = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : "This client registered itself; its name and identity are not independently verified.";
  return page("Authorize MCP access", `
    <h1>Allow ${clientName}?</h1>
    <p>${domain}</p>
    <p>Target MCP server: <strong>${escapeHtml(appName)}</strong><br>
    Callback host: <span class="meta">${escapeHtml(details.redirectHost)}</span></p>
    ${details.redirectIsLoopback ? '<p class="notice">This sends access to an app on your computer. Continue only if you just started this sign-in.</p>' : ""}
    <div class="notice"><strong>${escapeHtml(scope)}</strong> allows the client to use this app's configured upstream credentials. It is <strong>not a read-only scope</strong>; upstream permissions depend on the credential you configured.</div>
    <form method="post" action="/authorize">
      <input type="hidden" name="handle" value="${escapeHtml(handle)}">
      <input type="hidden" name="scope" value="${escapeHtml(OAUTH_SCOPE)}">
      <button class="primary" name="decision" value="approve" type="submit">Allow access</button>
      <button class="secondary" name="decision" value="deny" type="submit">Deny</button>
    </form>`);
}

function oauthError(error: unknown): Response {
  if (error instanceof AuthorizationError && error.redirectTo) {
    return Response.redirect(error.redirectTo, 302);
  }
  if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
    const message = error instanceof AuthorizationError ? error.description : "The client metadata document could not be verified";
    return page("Authorization failed", `<h1>Authorization failed</h1><p class="notice error">${escapeHtml(message)}</p><p>Close this window and start connecting again from your MCP client.</p>`, 400);
  }
  if (error instanceof HttpError) {
    return page("Authorization unavailable", `<h1>Authorization unavailable</h1><p class="notice error">${escapeHtml(error.message)}</p>`, error.status);
  }
  console.error("oauth_authorize_error", JSON.stringify({ type: error instanceof Error ? error.name : "unknown" }));
  return page("Authorization failed", "<h1>Authorization failed</h1><p>An unexpected server error occurred. Try again later.</p>", 500);
}

async function identityFor(request: Request, env: Env): Promise<AdminIdentity | null> {
  try {
    return await authenticateAdmin(request, env);
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 503)) return null;
    throw error;
  }
}

async function targetApp(env: Env, authRequest: AuthRequest) {
  const target = await assertAuthorizationResource(env, authRequest);
  const app = await env.DB.prepare("SELECT name, slug, id, auth_epoch FROM apps WHERE id = ? AND enabled = 1 AND deleted_at IS NULL")
    .bind(target.appId).first<{ name: string; slug: string; id: string; auth_epoch: number }>();
  if (!app) throw new HttpError(400, "resource_unavailable", "This MCP application is unavailable");
  return app;
}

oauthUiRouter.get("/authorize", async (c) => {
  try {
    const oauth = (await createAuthorizationServer(c.env)).getOAuthApi(c.env);
    const authRequest = await oauth.parseAuthRequest(c.req.raw);
    const app = await targetApp(c.env, authRequest);
    const identity = await identityFor(c.req.raw, c.env);
    if (!identity) {
      const current = new URL(c.req.raw.url);
      const next = `${current.pathname}${current.search}`;
      if (c.env.ACCESS_TEAM_DOMAIN && c.env.ACCESS_AUD && !c.env.ADMIN_PASSWORD) {
        return page("Access sign-in required", `
          <h1>Cloudflare Access sign-in required</h1>
          <p>Open this authorization URL through the Cloudflare Access-protected <strong>/authorize</strong> route. Access must return a valid administrator JWT before consent can be granted.</p>
          <p class="meta">${escapeHtml(current.origin)}${escapeHtml(current.pathname)}</p>
          <p>If Access already authenticated you, verify that the JWT assertion header is forwarded and your administrator email is in ADMIN_EMAILS.</p>`, 401);
      }
      return loginPage(next);
    }
    const details = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    const response = consentPage(details, consent.handle, app.name, OAUTH_SCOPE);
    consent.headers.forEach((value, key) => response.headers.set(key, value));
    return response;
  } catch (error) {
    return oauthError(error);
  }
});

oauthUiRouter.post("/authorize", async (c) => {
  try {
    const identity = await identityFor(c.req.raw, c.env);
    const form = await c.req.formData();
    if (!identity) {
      const rawNext = String(form.get("next") || "/authorize");
      const next = rawNext.startsWith("/authorize?") ? rawNext : safeNextPath(rawNext);
      const password = String(form.get("password") || "");
      const result = await loginWithPassword(c.req.raw, c.env, password);
      const response = Response.redirect(new URL(next, new URL(c.env.PUBLIC_BASE_URL)).toString(), 303);
      response.headers.set("Set-Cookie", sessionCookie(result.token, 8 * 60 * 60, c.env.PUBLIC_BASE_URL));
      return response;
    }
    const oauth = (await createAuthorizationServer(c.env)).getOAuthApi(c.env);
    const handle = String(form.get("handle") || "");
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(c.req.raw, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const approved = await oauth.approveConsent(c.req.raw, handle, { scope: [OAUTH_SCOPE] });
    const authRequest = approved.request;
    const app = await targetApp(c.env, authRequest);
    const { redirectTo } = await oauth.completeAuthorization({
      request: authRequest,
      userId: identity.subject.replace(/:/g, "_"),
      metadata: { appId: app.id, appName: app.name, slug: app.slug },
      scope: [OAUTH_SCOPE],
      props: { appId: app.id, slug: app.slug, subject: identity.subject, authEpoch: app.auth_epoch },
    });
    const grantId = extractGrantIdFromRedirect(redirectTo);
    if (!grantId) throw new Error("OAuth grant ID missing from authorization response");
    const subjectId = identity.subject.replace(/:/g, "_");
    try {
      await c.env.DB.prepare(
        `INSERT INTO oauth_grants (grant_id, app_id, subject_id, client_id, scopes)
         VALUES (?, ?, ?, ?, ?) ON CONFLICT(grant_id) DO UPDATE SET last_used_at = CURRENT_TIMESTAMP`,
      ).bind(grantId, app.id, subjectId, authRequest.clientId, OAUTH_SCOPE).run();
    } catch (error) {
      await oauth.revokeGrant(grantId, subjectId).catch(() => undefined);
      throw error;
    }
    await recordAudit(c.env, {
      appId: app.id, actorId: identity.subject, action: "oauth.consent", status: 302,
      requestId: crypto.randomUUID(), metadata: { clientId: authRequest.clientId },
    });
    const headers = new Headers(approved.headers);
    headers.set("Location", redirectTo);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return oauthError(error);
  }
});

function extractGrantIdFromRedirect(redirectTo: string): string | null {
  try {
    const code = new URL(redirectTo).searchParams.get("code") || "";
    const parts = code.split(":");
    return parts.length === 3 && parts[1] ? parts[1] : null;
  } catch {
    return null;
  }
}

export { authorizationErrorRedirect };
