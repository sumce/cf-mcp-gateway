import { describe, expect, it } from "vitest";
import { validateUpstreamUrl, validateCustomHeaders, canonicalBaseUrl } from "../../src/middleware/ssrf";
import { slugSchema, RESERVED_SLUGS } from "../../src/services/validation";
import { encryptSecret, decryptSecret, loadMasterKeys, hmacHex } from "../../src/services/crypto";
import { hashAdminPassword, verifyAdminPassword } from "../../src/services/password";
import { normalizeAllowedHostList } from "../../src/services/installation";

const hosts = "coolify.example.com, mcp.example.com";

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
});
