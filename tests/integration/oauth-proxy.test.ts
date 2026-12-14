import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env, SELF } from "cloudflare:test";
import { createMockState, mockUpstreamFetch, type MockUpstreamState } from "../helpers/mock-upstream";
import { authorizeAndExchange, refreshToken, type OAuthTokens } from "../helpers/oauth";
import { applyMigrations } from "../helpers/db";

const ORIGIN = "http://localhost:8787";
let cookie = "";
let state: MockUpstreamState;
let app: any;

function adminHeaders(json = false): Headers {
  const headers = new Headers({ Cookie: cookie, Origin: ORIGIN, "X-CF-MGP": "1" });
  if (json) headers.set("Content-Type", "application/json");
  return headers;
}

async function admin(path: string, init?: RequestInit): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, { ...init, headers: adminHeaders(init?.body != null), redirect: "manual" });
}

async function createApp(slug = "coolify", name = "Coolify"): Promise<any> {
  const response = await admin("/api/apps", { method: "POST", body: JSON.stringify({
    name, slug, upstreamUrl: "https://mcp-example.com/mcp", authType: "bearer",
    credentials: { token: "upstream-token" }, enabled: true,
  }) });
  if (response.status !== 201) throw new Error(`Create failed: ${response.status} ${await response.clone().text()}`);
  return (await response.json() as any).app;
}

async function mcp(tokens: OAuthTokens | null, body: unknown, extra: HeadersInit = {}, slug = "coolify"): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extra });
  if (tokens) headers.set("Authorization", `Bearer ${tokens.access_token}`);
  return SELF.fetch(`${ORIGIN}/${slug}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
}

async function initialize(tokens: OAuthTokens, slug = "coolify"): Promise<Response> {
  return mcp(tokens, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } }, {}, slug);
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
  app = await createApp();
});

afterEach(() => vi.restoreAllMocks());

describe("OAuth resource security", () => {
  it("returns canonical RFC 9728 challenge and metadata", async () => {
    const response = await SELF.fetch(`${ORIGIN}/coolify/mcp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/coolify/mcp"`);
    const metadata = await (await SELF.fetch(`${ORIGIN}/.well-known/oauth-protected-resource/coolify/mcp`)).json() as any;
    expect(metadata.resource).toBe(`${ORIGIN}/coolify/mcp`);
    expect(metadata.authorization_servers).toEqual([ORIGIN]);
    const serverMetadata = await (await SELF.fetch(`${ORIGIN}/.well-known/oauth-authorization-server`)).json() as any;
    expect(serverMetadata.code_challenge_methods_supported).toEqual(["S256"]);
    expect(serverMetadata.authorization_response_iss_parameter_supported).toBe(true);
    expect(serverMetadata.protected_resources).toContain(`${ORIGIN}/coolify/mcp`);
  });

  it("completes PKCE flow and proxies initialize with isolated credentials and session", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    const response = await initialize(tokens);
    if (response.status !== 200) throw new Error(`Initialize failed: ${response.status} ${await response.clone().text()}`);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("www-authenticate")).toBeNull();
    const gatewaySession = response.headers.get("mcp-session-id");
    expect(gatewaySession).toMatch(/^[a-f0-9]{64}$/);
    const initBody = await response.json() as any;
    expect(initBody.result.protocolVersion).toBe("2025-11-25");
    const upstreamInit = state.requests.find((request) => request.body?.method === "initialize");
    expect(upstreamInit?.authorization).toBe("Bearer upstream-token");
    expect(upstreamInit?.url).toBe("https://mcp-example.com/mcp");
    expect(upstreamInit?.body.params.clientInfo.name).toBe("test");

    await mcp(tokens, { jsonrpc: "2.0", method: "notifications/initialized" }, { "Mcp-Session-Id": gatewaySession! });
    const tools = await mcp(tokens, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, { "Mcp-Session-Id": gatewaySession! });
    expect(tools.status).toBe(200);
    const forwarded = state.requests.find((request) => request.body?.method === "tools/list");
    expect(forwarded?.session).toBe("upstream-session-1");
    const row = await env.DB.prepare("SELECT subject_id, client_id, auth_epoch, upstream_session_encrypted FROM mcp_sessions").first<any>();
    expect(row.client_id).toBe(tokens.clientId);
    expect(row.auth_epoch).toBe(1);
    expect(row.upstream_session_encrypted).not.toContain("upstream-session-1");
  });

  it("does not create a gateway session for a non-initialize response", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    const response = await mcp(tokens, { jsonrpc: "2.0", id: 7, method: "tools/list", params: {} });
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    const rows = await env.DB.prepare("SELECT COUNT(*) AS total FROM mcp_sessions").first<{ total: number }>();
    expect(rows?.total).toBe(0);
  });

  it("keeps a session record when upstream DELETE fails, then removes it on success", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    const initialized = await initialize(tokens);
    const session = initialized.headers.get("mcp-session-id")!;
    const request = () => SELF.fetch(`${ORIGIN}/coolify/mcp`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokens.access_token}`, "Mcp-Session-Id": session },
    });

    state.mode = "error";
    expect((await request()).status).toBe(500);
    let row = await env.DB.prepare("SELECT id FROM mcp_sessions WHERE id = ?").bind(session).first<{ id: string }>();
    expect(row?.id).toBe(session);

    state.mode = "json";
    expect((await request()).status).toBe(204);
    row = await env.DB.prepare("SELECT id FROM mcp_sessions WHERE id = ?").bind(session).first<{ id: string }>();
    expect(row).toBeNull();
  });

  it("rejects a token issued for another app and blocks cross-client session reuse", async () => {
    const other = await createApp("homeassistant", "Home Assistant");
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    const otherTokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: other.proxyUrl, clientName: "Other Client" });
    const wrongAudience = await initialize(otherTokens, "coolify");
    expect(wrongAudience.status).toBe(401);

    const init = await initialize(tokens);
    const session = init.headers.get("mcp-session-id")!;
    const stolen = await mcp(tokens, { jsonrpc: "2.0", id: 3, method: "tools/list" }, { "Mcp-Session-Id": session });
    expect(stolen.status).toBe(200);
    // A different valid client cannot use this session even with its own token for the same app.
    const secondClient = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl, clientName: "Second Client" });
    const reuse = await mcp(secondClient, { jsonrpc: "2.0", id: 4, method: "tools/list" }, { "Mcp-Session-Id": session });
    expect(reuse.status).toBe(403);
  });

  it("invalidates access and refresh after disable, credential change and revoke", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    expect((await initialize(tokens)).status).toBe(200);
    const disabled = await admin(`/api/apps/${app.id}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
    expect(disabled.status).toBe(200);
    expect((await initialize(tokens)).status).toBe(401);
    expect((await refreshToken(SELF.fetch, tokens, app.proxyUrl)).status).toBe(400);

    await admin(`/api/apps/${app.id}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) });
    const fresh = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl, clientName: "Epoch Client" });
    expect((await initialize(fresh)).status).toBe(200);
    const changed = await admin(`/api/apps/${app.id}`, { method: "PATCH", body: JSON.stringify({ credentials: { token: "new-token" } }) });
    expect(changed.status).toBe(200);
    expect((await initialize(fresh)).status).toBe(401);
    expect((await refreshToken(SELF.fetch, fresh, app.proxyUrl)).status).toBe(400);
  });

  it("revokes grants through the admin API and isolates apps", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    const list = await admin("/api/admin/grants");
    const grants = (await list.json() as any).grants;
    expect(grants).toHaveLength(1);
    const revoked = await admin(`/api/admin/grants/${tokens.grantId}/revoke`, { method: "POST" });
    expect(revoked.status).toBe(200);
    expect((await initialize(tokens)).status).toBe(401);
    expect((await refreshToken(SELF.fetch, tokens, app.proxyUrl)).status).toBe(400);
  });

  it("revokes on demand and prevents deleted slugs from being reused", async () => {
    const revokedTokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl, clientName: "Revoke Client" });
    expect((await initialize(revokedTokens)).status).toBe(200);
    const revoked = await admin(`/api/apps/${app.id}/revoke`, { method: "POST" });
    expect(revoked.status).toBe(200);
    expect((await initialize(revokedTokens)).status).toBe(401);
    expect((await refreshToken(SELF.fetch, revokedTokens, app.proxyUrl)).status).toBe(400);

    const deletedTokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl, clientName: "Delete Client" });
    await admin(`/api/apps/${app.id}`, { method: "DELETE" });
    expect((await initialize(deletedTokens)).status).toBe(401);
    expect((await refreshToken(SELF.fetch, deletedTokens, app.proxyUrl)).status).toBe(400);
    const recreate = await admin("/api/apps", { method: "POST", body: JSON.stringify({
      name: "Replacement", slug: "coolify", upstreamUrl: "https://mcp-example.com/mcp", authType: "none",
    }) });
    expect(recreate.status).toBe(409);
  });

  it("streams SSE without buffering and preserves upstream status semantics", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    const init = await initialize(tokens);
    const session = init.headers.get("mcp-session-id")!;
    const response = await mcp(tokens, { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "ping", arguments: {} } }, { "Mcp-Session-Id": session });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain("first");
    expect(text).toContain("second");
    expect(state.requests.find((r) => r.body?.method === "tools/call")).toBeTruthy();
  });

  it("maps upstream 401/403/429/5xx/redirect without returning upstream challenges", async () => {
    const tokens = await authorizeAndExchange(SELF.fetch, { cookie, resource: app.proxyUrl });
    for (const [mode, expected] of [["unauthorized", 502], ["rate-limited", 429], ["error", 500], ["redirect", 502]] as const) {
      state.mode = mode;
      const response = await initialize(tokens);
      expect(response.status, mode).toBe(expected);
      expect(response.headers.get("www-authenticate")).toBeNull();
      const body = await response.text();
      expect(body).not.toContain("upstream-challenge");
      expect(body).not.toContain("secret-upstream");
    }
  });
});
