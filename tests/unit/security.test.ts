import { describe, expect, it } from "vitest";
import { validateUpstreamUrl, validateCustomHeaders, canonicalBaseUrl } from "../../src/middleware/ssrf";
import { parsePatchApp, slugSchema, RESERVED_SLUGS } from "../../src/services/validation";
import { encryptSecret, decryptSecret, loadMasterKeys, hmacHex } from "../../src/services/crypto";
import { hashAdminPassword, verifyAdminPassword } from "../../src/services/password";
import { getAdminConfig, getEffectiveAllowedUpstreamHosts, getInstallationStatus, normalizeAllowedHostList } from "../../src/services/installation";
import { prepareUpstreamBody } from "../../src/services/proxy";
import { enforceSameOrigin } from "../../src/middleware/admin-auth";
import type { Env } from "../../src/types";

const hosts = "coolify.example.com, mcp.example.com";

describe("admin write origin checks", () => {
  it("allows same-origin writes through an alternate hostname", () => {
    const request = new Request("https://worker-alias.example/api/admin/settings", {
      method: "PATCH",
      headers: { Origin: "https://worker-alias.example", "Sec-Fetch-Site": "same-origin" },
    });
    expect(() => enforceSameOrigin(request, "https://canonical.example")).not.toThrow();
  });

  it("continues to reject writes from a different origin", () => {
    const request = new Request("https://worker-alias.example/api/admin/settings", {
      method: "PATCH",
      headers: { Origin: "https://attacker.example", "Sec-Fetch-Site": "cross-site" },
    });
    expect(() => enforceSameOrigin(request, "https://canonical.example")).toThrow(/Cross-origin write rejected/);
  });
});

describe("upstream SSRF policy", () => {
  it("allows only explicitly listed HTTPS hostnames", () => {
    expect(validateUpstreamUrl("https://coolify.example.com/mcp", hosts).hostname).toBe("coolify.example.com");
    expect(() => validateUpstreamUrl("https://evil.example/mcp", hosts)).toThrow(/not in ALLOWED_UPSTREAM_HOSTS/);
    expect(() => validateUpstreamUrl("http://coolify.example.com/mcp", hosts)).toThrow(/HTTPS/);
  });

  it("rejects userinfo, IP literals, local hosts, non-443 ports and fragments", () => {
    const invalid = [
      "https://user:pass@coolify.example.com/mcp",
      "https://127.0.0.1/mcp",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/mcp",
      "https://localhost/mcp",
      "https://coolify.example.com:8443/mcp",
      "https://coolify.example.com/mcp#fragment",
    ];
    for (const url of invalid) expect(() => validateUpstreamUrl(url, hosts), url).toThrow();
  });

  it("rejects blocked request headers and CRLF values", () => {
    expect(() => validateCustomHeaders({ authorization: "Bearer client" })).toThrow(/cannot be configured/);
    expect(() => validateCustomHeaders({ cookie: "a=b" })).toThrow();
    expect(() => validateCustomHeaders({ "X-Test": "abc\r\nInjected: yes" })).toThrow();
    expect(validateCustomHeaders({ "X-API-Key": "secret" })["x-api-key"]).toBe("secret");
  });

  it("requires a canonical origin without path or query", () => {
    expect(canonicalBaseUrl("https://mcp.example.com").origin).toBe("https://mcp.example.com");
    expect(() => canonicalBaseUrl("https://mcp.example.com/mcp")).toThrow();
    expect(() => canonicalBaseUrl("http://mcp.example.com")).toThrow();
  });
});

describe("slug validation", () => {
  it("accepts valid slugs and rejects reserved names", () => {
    expect(slugSchema.parse("coolify-prod-2")).toBe("coolify-prod-2");
    for (const slug of ["admin", "api", "oauth", "authorize", "token", "health"]) expect(RESERVED_SLUGS.has(slug)).toBe(true);
    expect(() => slugSchema.parse("Coolify")).toThrow();
    expect(() => slugSchema.parse("-coolify")).toThrow();
    expect(() => slugSchema.parse("a".repeat(64))).toThrow();
  });
});

describe("credential encryption", () => {
  it("uses random IVs and binds ciphertext to app and purpose", async () => {
    const env = {
      CREDENTIAL_MASTER_KEY: btoa("0123456789abcdef0123456789abcdef"),
      CREDENTIAL_KEY_VERSION: "v1",
    };
    const keys = await loadMasterKeys(env);
    const one = await encryptSecret(keys, "app-1", "upstream-credentials", "token");
    const two = await encryptSecret(keys, "app-1", "upstream-credentials", "token");
    expect(one).not.toBe(two);
    expect(one).not.toContain("token");
    const decrypted = await decryptSecret(keys, "app-1", "upstream-credentials", one);
    expect(decrypted.plaintext).toBe("token");
    await expect(decryptSecret(keys, "app-2", "upstream-credentials", one)).rejects.toThrow();
    await expect(decryptSecret(keys, "app-1", "mcp-session", one)).rejects.toThrow();
  });

  it("supports old-key decryption and marks ciphertext for migration", async () => {
    const oldEnv = { CREDENTIAL_MASTER_KEY: btoa("0123456789abcdef0123456789abcdef"), CREDENTIAL_KEY_VERSION: "v1" };
    const oldKeys = await loadMasterKeys(oldEnv);
    const ciphertext = await encryptSecret(oldKeys, "app", "upstream-credentials", "secret");
    const newEnv = {
      CREDENTIAL_MASTER_KEY: btoa("abcdef0123456789abcdef0123456789"),
      CREDENTIAL_KEY_VERSION: "v2",
      CREDENTIAL_MASTER_KEYS: JSON.stringify({ v1: oldEnv.CREDENTIAL_MASTER_KEY }),
    };
    const newKeys = await loadMasterKeys(newEnv);
    const result = await decryptSecret(newKeys, "app", "upstream-credentials", ciphertext.replace("gcm-v1.v1", "gcm-v1.v1"));
    expect(result.needsReencryption).toBe(true);
    expect(result.plaintext).toBe("secret");
  });

  it("produces stable HMAC signatures", async () => {
    await expect(hmacHex("secret", "value")).resolves.toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("administrator setup controls", () => {
  it("hashes passwords with a random salt and verifies only the correct password", async () => {
    const one = await hashAdminPassword("a-secure-admin-password");
    const two = await hashAdminPassword("a-secure-admin-password");
    expect(one).not.toBe(two);
    await expect(verifyAdminPassword("a-secure-admin-password", one)).resolves.toBe(true);
    await expect(verifyAdminPassword("wrong-admin-password", one)).resolves.toBe(false);
  });

  it("accepts exact public hostnames and rejects wildcard or private entries", () => {
    expect(normalizeAllowedHostList(["MCP.Example.com", "api.example.com"])).toEqual(["mcp.example.com", "api.example.com"]);
    expect(() => normalizeAllowedHostList(["*.example.com"])).toThrow();
    expect(() => normalizeAllowedHostList(["127.0.0.1"])).toThrow();
  });

  it("treats only a missing migration table as legacy installation state", async () => {
    const env = {
      ADMIN_PASSWORD: "legacy-password",
      DB: {
        prepare: (sql: string) => ({
          first: async () => {
            if (sql.includes("admin_config")) throw new Error("D1_ERROR: no such table: admin_config: SQLITE_ERROR");
            return null;
          },
        }),
      },
    } as unknown as Env;
    await expect(getAdminConfig(env)).resolves.toBeNull();
    await expect(getInstallationStatus(env)).resolves.toMatchObject({ mode: "legacy", initialized: true });
  });

  it("fails closed when installation or allowlist reads fail", async () => {
    const env = {
      ADMIN_PASSWORD: "legacy-password",
      ALLOWED_UPSTREAM_HOSTS: "safe.example.com",
      DB: {
        prepare: () => ({ first: async () => { throw new Error("D1 temporarily unavailable"); } }),
      },
    } as unknown as Env;
    await expect(getAdminConfig(env)).rejects.toMatchObject({ status: 503, code: "control_plane_unavailable" });
    await expect(getEffectiveAllowedUpstreamHosts(env)).rejects.toMatchObject({ status: 503, code: "control_plane_unavailable" });
  });

  it("does not fall back to the deployment allowlist when initialized settings are missing", async () => {
    for (const missingSettingsTable of [false, true]) {
      const env = {
        ALLOWED_UPSTREAM_HOSTS: "broader.example.com",
        DB: {
          prepare: (sql: string) => {
            const first = async () => {
              if (sql.includes("system_settings")) {
                if (missingSettingsTable) throw new Error("D1_ERROR: no such table: system_settings: SQLITE_ERROR");
                return null;
              }
              if (sql.includes("admin_config")) return { id: 1, initialized: 1 };
              return null;
            };
            return { first, bind: () => ({ first }) };
          },
        },
      } as unknown as Env;
      await expect(getEffectiveAllowedUpstreamHosts(env)).rejects.toMatchObject({ status: 503, code: "control_plane_unavailable" });
    }
  });

  it("does not treat a missing singleton configuration row as a legacy install", async () => {
    const env = { DB: { prepare: () => ({ first: async () => null }) } } as unknown as Env;
    await expect(getAdminConfig(env)).rejects.toMatchObject({ status: 503, code: "control_plane_unavailable" });
  });
});

describe("partial application updates", () => {
  it("interprets replacement credentials using the current auth type", () => {
    const patch = parsePatchApp({ credentials: { headers: { "X-API-Key": "replacement" } } }, hosts, "headers");
    expect(patch.credentialsProvided).toBe(true);
    expect(patch.credentials?.headers).toEqual({ "x-api-key": "replacement" });
  });

  it("rejects null, arrays, empty credentials and conflicting clear requests", () => {
    expect(() => parsePatchApp(null as unknown as Record<string, unknown>, hosts, "bearer")).toThrow();
    expect(() => parsePatchApp([] as unknown as Record<string, unknown>, hosts, "bearer")).toThrow();
    expect(() => parsePatchApp({ credentials: {} }, hosts, "bearer")).toThrow();
    expect(() => parsePatchApp({ clearCredentials: true, credentials: { token: "new" } }, hosts, "bearer")).toThrow();
  });
});

describe("bounded MCP request buffering", () => {
  it("rejects unknown-length request streams as soon as they exceed the configured limit", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(3)); },
      cancel() { cancelled = true; },
    });
    const request = { method: "POST", headers: new Headers(), body } as unknown as Request;
    await expect(prepareUpstreamBody(request, 5)).rejects.toMatchObject({ status: 413, code: "request_too_large" });
    expect(cancelled).toBe(true);
  });

  it("buffers a body at the exact configured limit", async () => {
    const request = { method: "POST", headers: new Headers(), body: new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.close(); },
    }) } as unknown as Request;
    const result = await prepareUpstreamBody(request, 3);
    expect([...new Uint8Array(result!)]).toEqual([1, 2, 3]);
  });
});
