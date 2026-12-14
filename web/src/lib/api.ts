export interface AppItem {
  id: string;
  name: string;
  slug: string;
  upstreamUrl: string;
  authType: "none" | "bearer" | "headers";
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
  metadata: Record<string, unknown> | null;
}

export interface GrantItem {
  id: string;
  appId: string;
  appName: string;
  slug: string | null;
  subject: string;
  clientId: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  appEnabled: boolean;
}

export interface InstallationStatus {
  initialized: boolean;
  setupRequired: boolean;
  setupAvailable: boolean;
  mode: "ready" | "setup" | "legacy" | "unavailable";
}

export interface InstallationCheck {
  id: string;
  status: "ok" | "warning" | "error";
  message: string;
}

export class ApiClientError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  headers.set("X-CF-MGP", "1");
  const response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) {
    if (response.status === 401 && !path.includes("/login")) {
      window.dispatchEvent(new CustomEvent("cfmg:unauthorized"));
    }
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiClientError(response.status, error?.code || "request_failed", error?.message || `Request failed (${response.status})`);
  }
  return data as T;
}

export const api = {
  status: () => request<{ status: InstallationStatus; checks: InstallationCheck[] }>("/api/admin/status"),
  session: () => request<{ identity: { subject: string; email?: string; via: string } }>("/api/admin/session"),
  login: (password: string) => request<{ identity: unknown }>("/api/admin/login", { method: "POST", body: JSON.stringify({ password }) }),
  setup: (body: unknown) => request<{ identity: unknown; status: InstallationStatus }>("/api/admin/setup", { method: "POST", body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>("/api/admin/logout", { method: "POST" }),
  changePassword: (body: { currentPassword: string; password: string; confirmPassword: string }) => request<{ ok: boolean }>("/api/admin/password", { method: "POST", body: JSON.stringify(body) }),
  dashboard: () => request<{ stats: { apps: number; enabledApps: number; calls24h: number; errors24h: number; activeGrants: number } }>("/api/dashboard"),
  apps: () => request<{ apps: AppItem[] }>("/api/apps"),
  app: (id: string) => request<{ app: AppItem }>(`/api/apps/${id}`),
  createApp: (body: unknown) => request<{ app: AppItem }>("/api/apps", { method: "POST", body: JSON.stringify(body) }),
  updateApp: (id: string, body: unknown) => request<{ app: AppItem }>(`/api/apps/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteApp: (id: string) => request<{ ok: boolean }>(`/api/apps/${id}`, { method: "DELETE" }),
  testApp: (id: string) => request<{ result: AppItem["lastTest"] }>(`/api/apps/${id}/test`, { method: "POST" }),
  revokeApp: (id: string) => request<{ ok: boolean; authEpoch: number }>(`/api/apps/${id}/revoke`, { method: "POST" }),
  logs: (page: number, appId?: string) => request<{ logs: LogItem[]; pagination: { page: number; pageSize: number; total: number } }>(`/api/admin/logs?page=${page}&pageSize=25${appId ? `&appId=${encodeURIComponent(appId)}` : ""}`),
  grants: () => request<{ grants: GrantItem[] }>("/api/admin/grants"),
  revokeGrant: (id: string) => request<{ ok: boolean }>(`/api/admin/grants/${encodeURIComponent(id)}/revoke`, { method: "POST" }),
  settings: () => request<{ settings: Record<string, unknown> }>("/api/admin/settings"),
  updateSettings: (body: unknown) => request<{ ok: boolean }>("/api/admin/settings", { method: "PATCH", body: JSON.stringify(body) }),
};
