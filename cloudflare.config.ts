import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
  worker: {
    name: mode === "production" ? "cf-mcp-gateway" : "cf-mcp-gateway-dev",
    compatibilityDate: "2026-11-20",
    compatibilityFlags: ["global_fetch_strictly_public"],
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: [
        "/api/*",
        "/health",
        "/authorize",
        "/token",
        "/register",
        "/.well-known/*",
        "/*/mcp",
      ],
    },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })],
    observability: {
      enabled: true,
      headSamplingRate: 1,
      redactQueryString: true,
    },
    env: {
      DB: bindings.d1({ id: process.env.D1_ID || undefined, name: "cf-mcp-gateway" }),
      OAUTH_KV: bindings.kv({ id: process.env.KV_ID || undefined }),
      ASSETS: bindings.assets(),
      PUBLIC_BASE_URL: bindings.text(process.env.PUBLIC_BASE_URL || "https://mcp.example.com"),
      ALLOWED_UPSTREAM_HOSTS: bindings.text(process.env.ALLOWED_UPSTREAM_HOSTS || ""),
      ADMIN_EMAILS: bindings.text(process.env.ADMIN_EMAILS || ""),
      ACCESS_TEAM_DOMAIN: bindings.text(process.env.ACCESS_TEAM_DOMAIN || ""),
      ACCESS_AUD: bindings.text(process.env.ACCESS_AUD || ""),
      CREDENTIAL_MASTER_KEY: bindings.secret(),
      ...(process.env.ENABLE_ADMIN_PASSWORD === "false" ? {} : {
        ADMIN_SESSION_SECRET: bindings.secret(),
        ADMIN_PASSWORD: bindings.secret(),
      }),
      ...(process.env.ENABLE_SETUP_TOKEN === "true" ? { SETUP_TOKEN: bindings.secret() } : {}),
      ENABLE_DCR: bindings.text("true"),
      ENABLE_CIMD: bindings.text("true"),
      CREDENTIAL_KEY_VERSION: bindings.text("v1"),
      LOG_RETENTION_DAYS: bindings.text("30"),
      RATE_LIMIT_PER_MINUTE: bindings.text("120"),
      MCP_RATE_LIMIT_PER_MINUTE: bindings.text("600"),
      MAX_MCP_REQUEST_BYTES: bindings.text("4194304"),
      UPSTREAM_IDLE_TIMEOUT_SECONDS: bindings.text("120"),
    },
  },
}));
