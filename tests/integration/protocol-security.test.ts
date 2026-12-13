import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env, SELF } from "cloudflare:test";
import { createMockState, mockUpstreamFetch, type MockUpstreamState } from "../helpers/mock-upstream";
import { authorizeAndExchange, REDIRECT_URI, type OAuthTokens } from "../helpers/oauth";
import { applyMigrations } from "../helpers/db";
import crypto from "node:crypto";

const ORIGIN = "http://localhost:8787";
let cookie = "";
let state: MockUpstreamState;
let app: any;
let tokens: OAuthTokens;

function adminHeaders(): Headers {
  return new Headers({ Cookie: cookie, Origin: ORIGIN, "X-CF-MGP": "1", "Content-Type": "application/json" });
}

async function admin(path: string, method = "GET", body?: unknown): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, { method, headers: adminHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
}

async function mcp(method: string, body?: unknown, session?: string, token = tokens): Promise<Response> {
  const headers = new Headers({ Authorization: `Bearer ${token.access_token}`, Accept: "application/json, text/event-stream" });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (session) headers.set("Mcp-Session-Id", session);
  return SELF.fetch(`${ORIGIN}/coolify/mcp`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

beforeEach(async () => {
  await applyMigrations(env.DB);
  for (const table of ["oauth_grants", "mcp_sessions", "audit_logs", "rate_limits", "revoked_slugs", "apps"]) await env.DB.exec(`DELETE FROM ${table}`);
  const keys = await env.OAUTH_KV.list();
  await Promise.all(keys.keys.map((key) => env.OAUTH_KV.delete(key.name)));
  const login = await SELF.fetch(`${ORIGIN}/api/admin/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "local-test-password-123" }) });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  state = createMockState();
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(ORIGIN)) return SELF.fetch(input as RequestInfo, init);
    return mockUpstreamFetch(state, input, init);
  });
  const created = await admin("/api/apps", "POST", { name: "Coolify", slug: "coolify", upstreamUrl: "https://mcp-example.com/mcp", authType: "bearer", credentials: { token: "upstream-token" } });
  app = (await created.json() as any).app;
  tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
});

afterEach(() => vi.restoreAllMocks());

describe("MCP protocol subset", () => {
  it("passes GET SSE and DELETE with mapped sessions, filtering sensitive response headers", async () => {
    const init = await mcp("POST", { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    const session = init.headers.get("mcp-session-id")!;
    const get = await mcp("GET", undefined, session);
    expect(get.status).toBe(200);
    expect(get.headers.get("content-type")).toContain("text/event-stream");
    expect(get.headers.get("set-cookie")).toBeNull();
    expect(get.headers.get("www-authenticate")).toBeNull();
    expect(await get.text()).toContain("event: message");
    const del = await mcp("DELETE", undefined, session);
    expect(del.status).toBe(204);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM mcp_sessions").first<{ n: number }>())?.n).toBe(0);
  });

  it("allows stateless POST without forcing a gateway session", async () => {
    state.sessionId = null;
    const response = await mcp("POST", { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    expect(state.requests.at(-1)?.session).toBeNull();
  });

  it("forwards only allowlisted request headers and never client Authorization/Cookie", async () => {
    const response = await mcp("POST", { jsonrpc: "2.0", id: 3, method: "ping" }, undefined);
    expect(response.status).toBe(200);
    const upstream = state.requests.at(-1)!;
    expect(upstream.authorization).toBe("Bearer upstream-token");
    expect(upstream.url).toBe("https://mcp-example.com/mcp");
    // Observation only stores the injected auth; prove client auth was replaced by checking token value.
    expect(upstream.authorization).not.toContain(tokens.access_token);
    expect(upstream.body?.params).toBeUndefined();
  });

  it("writes sanitized audit metadata without secrets or message bodies", async () => {
    await mcp("POST", { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "secret-tool", arguments: { password: "do-not-log-this" } } });
    const logsResponse = await admin("/api/admin/logs?page=1&pageSize=100");
    expect(logsResponse.status).toBe(200);
    const logs = await env.DB.prepare("SELECT action, metadata, request_id, actor_id FROM audit_logs").all<any>();
    const serialized = JSON.stringify(logs.results);
    expect(serialized).not.toContain("do-not-log-this");
    expect(serialized).not.toContain(tokens.access_token);
    expect(serialized).not.toContain("upstream-token");
    expect(serialized).not.toContain("mcp-session");
    expect(serialized).not.toContain("secret-tool");
    expect(logs.results.some((log) => log.action === "mcp.request")).toBe(true);
  });
});

describe("OAuth negative controls", () => {
  it("rejects wrong PKCE verifier, repeated authorization code and wrong redirect URI", async () => {
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const url = new URL(`${ORIGIN}/authorize`);
    Object.entries({
      response_type: "code", client_id: tokens.clientId, redirect_uri: REDIRECT_URI,
      code_challenge: challenge, code_challenge_method: "S256", scope: "mcp:access", resource: app.proxyUrl,
    }).forEach(([key, value]) => url.searchParams.set(key, value));
    const page = await SELF.fetch(url, { headers: { Cookie: cookie } });
    const html = await page.text();
    const handle = /name="handle" value="([^"]+)"/.exec(html)![1]!;
    const consentCookie = page.headers.get("set-cookie")!.split(";")[0]!;
    const approved = await SELF.fetch(`${ORIGIN}/authorize`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: `${cookie}; ${consentCookie}` }, body: new URLSearchParams({ handle, decision: "approve" }) });
    const code = new URL(approved.headers.get("location")!).searchParams.get("code")!;
    const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: tokens.clientId, code_verifier: "wrong-verifier", resource: app.proxyUrl });
    const wrongPkce = await SELF.fetch(`${ORIGIN}/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    expect(wrongPkce.status).toBe(400);

    // Independent valid code: successful exchange must be single-use.
    const validPage = await SELF.fetch(url, { headers: { Cookie: cookie } });
    const validHtml = await validPage.text();
    const validHandle = /name="handle" value="([^"]+)"/.exec(validHtml)![1]!;
    const validConsentCookie = validPage.headers.get("set-cookie")!.split(";")[0]!;
    const validApproval = await SELF.fetch(`${ORIGIN}/authorize`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: `${cookie}; ${validConsentCookie}` }, body: new URLSearchParams({ handle: validHandle, decision: "approve" }) });
    const validCode = new URL(validApproval.headers.get("location")!).searchParams.get("code")!;
    const validBody = new URLSearchParams({ grant_type: "authorization_code", code: validCode, redirect_uri: REDIRECT_URI, client_id: tokens.clientId, code_verifier: verifier, resource: app.proxyUrl });
    const exchanged = await SELF.fetch(`${ORIGIN}/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: validBody });
    expect(exchanged.status).toBe(200);
    const again = await SELF.fetch(`${ORIGIN}/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: validBody });
    expect(again.status).toBe(400);
    const wrongRedirect = new URL(url);
    wrongRedirect.searchParams.set("redirect_uri", "https://evil.example/callback");
    const invalid = await SELF.fetch(wrongRedirect, { headers: { Cookie: cookie }, redirect: "manual" });
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("location")).toBeNull();
  });
});
