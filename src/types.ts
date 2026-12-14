export type AuthType = "none" | "bearer" | "headers";

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  ASSETS: Fetcher;
  PUBLIC_BASE_URL: string;
  ALLOWED_UPSTREAM_HOSTS: string;
  ADMIN_EMAILS?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  SETUP_TOKEN?: string;
  CREDENTIAL_MASTER_KEY: string;
  CREDENTIAL_KEY_VERSION?: string;
  CREDENTIAL_MASTER_KEYS?: string;
  ENABLE_DCR?: string;
  ENABLE_CIMD?: string;
  LOG_RETENTION_DAYS?: string;
  RATE_LIMIT_PER_MINUTE?: string;
  MCP_RATE_LIMIT_PER_MINUTE?: string;
  MAX_MCP_REQUEST_BYTES?: string;
  UPSTREAM_IDLE_TIMEOUT_SECONDS?: string;
  TEST_MODE?: string;
}

export interface AppRecord {
  id: string;
  slug: string;
  name: string;
  upstream_url: string;
  auth_type: AuthType;
  credentials_encrypted: string | null;
  credential_key_version: string;
  enabled: 0 | 1;
  auth_epoch: number;
  last_test_status: "success" | "error" | null;
  last_test_at: string | null;
  last_test_latency_ms: number | null;
  last_test_protocol: string | null;
  last_test_tool_count: number | null;
  last_test_error: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface AuthProps {
  appId: string;
  slug: string;
  subject: string;
  authEpoch: number;
}

export interface AdminIdentity {
  subject: string;
  email?: string;
  via: "access" | "password" | "test";
}

export interface AppPublic {
  id: string;
  name: string;
  slug: string;
  upstreamUrl: string;
  authType: AuthType;
  enabled: boolean;
  proxyUrl: string;
  authEpoch: number;
  hasCredentials: boolean;
  lastTest: {
    status: "success" | "error";
    at: string;
    latencyMs: number | null;
    protocol: string | null;
    toolCount: number | null;
    error: string | null;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; requestId?: string };
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export interface RequestContext {
  requestId: string;
  startedAt: number;
  actor?: AdminIdentity;
}
