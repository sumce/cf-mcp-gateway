export type AuthType = "none" | "bearer" | "headers";
export type TestStatus = "success" | "error";

export interface ConnectionTest {
  status: TestStatus;
  at?: string;
  latencyMs: number | null;
  protocol: string | null;
  toolCount: number | null;
  error: string | null;
}

export interface AppItem {
  id: string;
  name: string;
  slug: string;
  upstreamUrl: string;
  authType: AuthType;
  enabled: boolean;
  proxyUrl: string;
  authEpoch?: number;
  hasCredentials: boolean;
  lastTest: ConnectionTest | null;
  createdAt: string;
  updatedAt: string;
}

export interface DashboardStats {
  apps: number;
  enabledApps: number;
  calls24h: number;
  errors24h: number;
  activeGrants: number;
}

export interface Identity {
  subject: string;
  email?: string;
  via: "access" | "password" | "test" | string;
}

export interface GrantItem {
  id: string;
  appId: string | null;
  appName: string;
  slug: string | null;
  subject: string;
  clientId: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  appEnabled: boolean;
}

export interface LogMetadata {
  protocol?: unknown;
  toolCount?: unknown;
  result?: unknown;
  slug?: unknown;
  authType?: unknown;
  enabled?: unknown;
  authEpochChanged?: unknown;
  [key: string]: unknown;
}

export interface LogItem {
  id: string;
  appId: string | null;
  appName: string | null;
  slug: string | null;
  actorId: string | null;
  action: string;
  status: number | null;
  durationMs: number | null;
  requestId: string;
  createdAt: string;
  metadata: LogMetadata | null;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
}

export interface GatewaySettings {
  publicBaseUrl: string;
  allowedUpstreamHosts: string[];
  adminEmails?: string[];
  accessConfigured: boolean;
  passwordLoginConfigured: boolean;
  dcrEnabled: boolean;
  cimdEnabled: boolean;
  credentialKeyVersion: string;
  credentialMasterKeyConfigured: boolean;
  logRetentionDays: number;
  protocol: string;
  scope: string;
}

export interface AppInput {
  name: string;
  slug?: string;
  upstreamUrl: string;
  authType: AuthType;
  enabled: boolean;
  credentials?: { token?: string; headers?: Record<string, string> };
  clearCredentials?: boolean;
}

interface ErrorBody {
  error?: { code?: string; message?: string; requestId?: string };
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

type UnauthorizedDetail = { path: string };

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("X-CF-MGP", "1");
  headers.set("Accept", "application/json");
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiClientError(0, "network_error", "无法连接管理 API，请检查网络或 Worker 是否可用。");
  }

  const contentType = response.headers.get("content-type") ?? "";
  let data: unknown = null;
  if (response.status !== 204) {
    try {
      data = contentType.includes("application/json") ? await response.json() : await response.text();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const body = data as ErrorBody | null;
    const error = body && typeof body === "object" ? body.error : undefined;
    if (response.status === 401 && !path.includes("/login") && !path.includes("/session")) {
      window.dispatchEvent(new CustomEvent<UnauthorizedDetail>("cfmg:unauthorized", { detail: { path } }));
    }
    throw new ApiClientError(
      response.status,
      error?.code ?? `http_${response.status}`,
      error?.message || `请求失败（HTTP ${response.status}）`,
      error?.requestId,
    );
  }

  return data as T;
}

const appPath = (id: string, action?: "test" | "revoke") =>
  `/api/apps/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;

export const api = {
  session: () => request<{ identity: Identity }>("/api/admin/session"),
  login: (password: string) =>
    request<{ identity: Identity }>("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ ok: true }>("/api/admin/logout", { method: "POST" }),

  dashboard: () => request<{ stats: DashboardStats }>("/api/dashboard"),

  apps: () => request<{ apps: AppItem[] }>("/api/apps"),
  app: (id: string) => request<{ app: AppItem }>(appPath(id)),
  createApp: (input: AppInput) =>
    request<{ app: AppItem }>("/api/apps", { method: "POST", body: JSON.stringify(input) }),
  updateApp: (id: string, input: Partial<AppInput>) =>
    request<{ app: AppItem }>(appPath(id), { method: "PATCH", body: JSON.stringify(input) }),
  deleteApp: (id: string) => request<{ ok: true }>(appPath(id), { method: "DELETE" }),
  testApp: (id: string) => request<{ result: ConnectionTest }>(appPath(id, "test"), { method: "POST" }),
  revokeApp: (id: string) =>
    request<{ ok: true; authEpoch: number }>(appPath(id, "revoke"), { method: "POST" }),

  grants: () => request<{ grants: GrantItem[] }>("/api/admin/grants"),
  revokeGrant: (id: string) =>
    request<{ ok: true }>(`/api/admin/grants/${encodeURIComponent(id)}/revoke`, { method: "POST" }),

  logs: (page: number, appId?: string, pageSize = 25) => {
    const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (appId) query.set("appId", appId);
    return request<{ logs: LogItem[]; pagination: Pagination }>(`/api/admin/logs?${query}`);
  },

  settings: () => request<{ settings: GatewaySettings }>("/api/admin/settings"),
};

export function errorMessage(error: unknown, fallback = "操作失败，请稍后重试。"): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
