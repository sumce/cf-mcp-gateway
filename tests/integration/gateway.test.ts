import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env, SELF } from "cloudflare:test";
import { applyMigrations } from "../helpers/db";
import { createMockState, mockUpstreamFetch, type MockUpstreamState } from "../helpers/mock-upstream";

const PASSWORD = "local-test-password-123";
const ORIGIN = "http://localhost:8787";
let cookie = "";
let state: MockUpstreamState;
let appId = "";

function headers(extra?: HeadersInit): Headers {
  const result = new Headers(extra);
  if (cookie) result.set("Cookie", cookie);
  result.set("Origin", ORIGIN);
  result.set("X-CF-MGP", "1");
  return result;
}

async function admin(path: string, init?: RequestInit): Promise<Response> {
  return SELF.fetch(`${ORIGIN}${path}`, { ...init, headers: headers(init?.headers), redirect: "manual" });
}

async function createApp(overrides: Record<string, unknown> = {}): Promise<any> {
  const response = await admin("/api/apps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Mock Coolify",
      slug: "coolify",
      upstreamUrl: "https://mcp-example.com/mcp",
      authType: "bearer",
      credentials: { token: "upstream-token" },
      enabled: true,
      ...overrides,
    }),
  });
  if (response.status !== 201) throw new Error(`Create failed: ${response.status} ${await response.clone().text()}`);
  return (await response.json() as any).app;
}

beforeAll(async () => {
  await applyMigrations(env.DB);
});

beforeEach(async () => {
  for (const table of ["oauth_grants", "mcp_sessions", "audit_logs", "rate_limits", "revoked_slugs", "apps"]) {
    await env.DB.exec(`DELETE FROM ${table}`);
  }
  await env.OAUTH_KV.list().then(async (list) => {
    await Promise.all(list.keys.map((key) => env.OAUTH_KV.delete(key.name)));
  });
  const login = await admin("/api/admin/login", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  state = createMockState();
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => mockUpstreamFetch(state, input, init));
});

afterEach(() => vi.restoreAllMocks());

describe("admin security and CRUD", () => {
  it("commits only one concurrent setup and its matching settings", async () => {
    const setup = (username: string, siteName: string) => admin("/api/admin/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        currentPassword: PASSWORD,
        username,
        password: PASSWORD,
        confirmPassword: PASSWORD,
        allowedUpstreamHosts: ["mcp-example.com"],
        siteName,
      }),
    });
    const results = await Promise.all([setup("winner-a", "Gateway A"), setup("winner-b", "Gateway B")]);
    expect(results.map((response) => response.status).sort()).toEqual([201, 409]);
    const winner = await env.DB.prepare("SELECT username FROM admin_config WHERE id = 1").first<{ username: string }>();
    const setting = await env.DB.prepare("SELECT value FROM system_settings WHERE key = 'site_name'").first<{ value: string }>();
    expect(setting?.value).toBe(winner?.username === "winner-a" ? "Gateway A" : "Gateway B");
    cookie = (results.find((response) => response.status === 201)!.headers.get("set-cookie") || "").split(";")[0]!;
  });

  it("rejects unauthenticated management API and cross-origin writes", async () => {
    cookie = "";
    expect((await admin("/api/apps")).status).toBe(401);
    cookie = "invalid";
    expect((await admin("/api/apps")).status).toBe(401);
    cookie = (await (await admin("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) })).headers.get("set-cookie")!.split(";")[0])!;
    const cross = await SELF.fetch(`${ORIGIN}/api/apps`, { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" });
    expect(cross.status).toBe(403);
  });

  it("creates, edits, disables and deletes without returning secrets", async () => {
    const app = await createApp();
    appId = app.id;
    expect(app.proxyUrl).toBe(`${ORIGIN}/coolify/mcp`);
    expect(JSON.stringify(app)).not.toContain("upstream-token");
    expect(JSON.stringify(app)).not.toContain("credentials_encrypted");
    const raw = await env.DB.prepare("SELECT credentials_encrypted FROM apps WHERE id = ?").bind(app.id).first<{ credentials_encrypted: string }>();
    expect(raw?.credentials_encrypted).toContain("gcm-v1.v1.");
    expect(raw?.credentials_encrypted).not.toContain("upstream-token");

    const patched = await admin(`/api/apps/${app.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Coolify 2", enabled: false }) });
    expect(patched.status).toBe(200);
    expect((await patched.json() as any).app.enabled).toBe(false);
    const duplicate = await admin("/api/apps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Dup", slug: "coolify", upstreamUrl: "https://mcp-example.com/mcp", authType: "none" }) });
    expect(duplicate.status).toBe(409);

    const removed = await admin(`/api/apps/${app.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    const recreated = await admin("/api/apps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Reused", slug: "coolify", upstreamUrl: "https://mcp-example.com/mcp", authType: "none" }) });
    expect(recreated.status).toBe(409);
  });

  it("rejects disallowed upstream URLs and malformed credentials", async () => {
    const badHost = await admin("/api/apps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "SSRF", slug: "ssrf", upstreamUrl: "https://169.254.169.254/mcp", authType: "none" }) });
    expect(badHost.status).toBe(400);
    const missing = await admin("/api/apps", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "No token", slug: "notoken", upstreamUrl: "https://mcp-example.com/mcp", authType: "bearer" }) });
    expect(missing.status).toBe(400);
  });

  it("validates the final auth configuration on partial updates", async () => {
    const app = await createApp({ authType: "headers", credentials: { headers: { "X-API-Key": "old-secret" } } });
    const switched = await admin(`/api/apps/${app.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ authType: "bearer" }),
    });
    expect(switched.status).toBe(400);

    const replaced = await admin(`/api/apps/${app.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credentials: { headers: { "X-API-Key": "new-secret" } } }),
    });
    expect(replaced.status).toBe(200);
    expect((await replaced.json() as any).app.authType).toBe("headers");

    for (const body of ["null", "[]"]) {
      const malformed = await admin(`/api/apps/${app.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body,
      });
      expect(malformed.status).toBe(400);
    }
  });

  it("tests initialize and tools/list without calling a tool", async () => {
    const app = await createApp();
    const response = await admin(`/api/apps/${app.id}/test`, { method: "POST" });
    if (response.status !== 200) throw new Error(`Test failed: ${response.status} ${await response.clone().text()}`);
    const result = (await response.json() as any).result;
    expect(result.status).toBe("success");
    expect(result.toolCount).toBe(1);
    expect(result.protocol).toBe("2025-11-25");
    expect(state.requests.map((r) => r.body?.method)).toContain("initialize");
    expect(state.requests.map((r) => r.body?.method)).toContain("tools/list");
    expect(state.requests.some((r) => r.body?.method === "tools/call")).toBe(false);
  });

  it("rejects mismatched JSON-RPC IDs and never stores upstream error text", async () => {
    const app = await createApp();
    state.mode = "wrong-id";
    const response = await admin(`/api/apps/${app.id}/test`, { method: "POST" });
    expect(response.status).toBe(200);
    const result = (await response.json() as any).result;
    expect(result.status).toBe("error");
    expect(result.error).toContain("request ID");
    expect(result.error).not.toContain("upstream-token");

    state.mode = "sensitive-error";
    const sensitive = await admin(`/api/apps/${app.id}/test`, { method: "POST" });
    const error = (await sensitive.json() as any).result.error as string;
    expect(error).not.toContain("upstream-token");
    expect(error).not.toContain("X-API-Key");
  });

  it("bounds SSE handshake parsing, paginates tools and skips unsupported capabilities", async () => {
    const app = await createApp();
    state.mode = "sse";
    const sse = await admin(`/api/apps/${app.id}/test`, { method: "POST" });
    expect((await sse.json() as any).result).toMatchObject({ status: "success", toolCount: 1 });

    state.requests = [];
    state.mode = "paginated";
    const pages = await admin(`/api/apps/${app.id}/test`, { method: "POST" });
    expect((await pages.json() as any).result).toMatchObject({ status: "success", toolCount: 2 });
    expect(state.requests.filter((request) => request.body?.method === "tools/list")).toHaveLength(2);

    state.requests = [];
    state.mode = "no-tools";
    const unsupported = await admin(`/api/apps/${app.id}/test`, { method: "POST" });
    expect((await unsupported.json() as any).result).toMatchObject({ status: "success", toolCount: null });
    expect(state.requests.some((request) => request.body?.method === "tools/list")).toBe(false);
  });
});
