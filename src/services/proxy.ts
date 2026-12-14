import { decryptSecret, encryptSecret, loadMasterKeys } from "./crypto";
import { getAppById } from "./db";
import type { AppRecord, AuthProps, Env } from "../types";
import { HttpError } from "../types";

const ALLOWED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "mcp-protocol-version",
  "last-event-id",
  "accept-encoding",
] as const;

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length",
]);

const STRIPPED_RESPONSE_HEADERS = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade", "content-length",
  "set-cookie", "set-cookie2", "www-authenticate", "server", "x-powered-by", "mcp-session-id",
]);

export interface DecodedCredentials {
  token?: string;
  headers?: Record<string, string>;
}

export async function decodeAppCredentials(env: Env, app: AppRecord): Promise<DecodedCredentials> {
  if (!app.credentials_encrypted || app.auth_type === "none") return {};
  const keys = await loadMasterKeys(env);
  const decrypted = await decryptSecret(keys, app.id, "upstream-credentials", app.credentials_encrypted);
  if (decrypted.needsReencryption) {
    const migrated = await encryptSecret(keys, app.id, "upstream-credentials", decrypted.plaintext);
    await env.DB.prepare("UPDATE apps SET credentials_encrypted = ?, credential_key_version = ? WHERE id = ?")
      .bind(migrated, keys.currentVersion, app.id).run();
  }
  return JSON.parse(decrypted.plaintext) as DecodedCredentials;
}

export function upstreamHeaders(request: Request, app: AppRecord, credentials: DecodedCredentials, upstreamSession?: string): Headers {
  const headers = new Headers();
  for (const name of ALLOWED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Workers sets its own HTTP framing and compression details.
  headers.delete("accept-encoding");
  headers.set("accept", request.headers.get("accept") || "application/json, text/event-stream");
  if (upstreamSession) headers.set("mcp-session-id", upstreamSession);

  if (app.auth_type === "bearer") {
    if (!credentials.token) throw new HttpError(502, "upstream_credentials_missing", "Upstream bearer credential is unavailable");
    headers.set("authorization", `Bearer ${credentials.token}`);
  } else if (app.auth_type === "headers") {
    for (const [name, value] of Object.entries(credentials.headers || {})) headers.set(name, value);
  }
  return headers;
}

export async function prepareUpstreamBody(request: Request, maxBytes = 4_194_304): Promise<ArrayBuffer | undefined> {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const body = request.body;
  if (!body) return undefined;
  const configuredLimit = Number.isFinite(maxBytes) ? Math.trunc(maxBytes) : 4_194_304;
  const limit = Math.min(16_777_216, Math.max(1, configuredLimit));
  const declaredHeader = request.headers.get("content-length");
  if (declaredHeader && /^\d+$/.test(declaredHeader) && Number(declaredHeader) > limit) {
    await body.cancel().catch(() => undefined);
    throw new HttpError(413, "request_too_large", "MCP JSON-RPC request body is too large");
  }

  // Enforce the cap as chunks arrive so an unknown Content-Length cannot cause
  // the Worker to allocate an unbounded ArrayBuffer first.
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new HttpError(413, "request_too_large", "MCP JSON-RPC request body is too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

export async function fetchUpstream(
  request: Request,
  app: AppRecord,
  credentials: DecodedCredentials,
  body: ArrayBuffer | undefined,
  upstreamSession?: string,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort("upstream_connect_timeout"), 30_000);
  const abort = () => controller.abort("client_disconnected");
  request.signal.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetch(app.upstream_url, {
      method: request.method,
      headers: upstreamHeaders(request, app, credentials, upstreamSession),
      body: body && body.byteLength > 0 ? body : undefined,
      redirect: "manual",
      signal: controller.signal,
    });
    return response;
  } catch (error) {
    if (request.signal.aborted) throw new HttpError(499, "client_closed_request", "Client disconnected");
    if (controller.signal.aborted) throw new HttpError(504, "upstream_timeout", "Upstream connection timed out");
    console.error("upstream_fetch_failed", JSON.stringify({ appId: app.id, status: "network_error" }));
    throw new HttpError(502, "upstream_unreachable", "Could not connect to the upstream MCP server");
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abort);
  }
}

export function responseHeaders(upstream: Response): Headers {
  const headers = new Headers();
  upstream.headers.forEach((value, rawName) => {
    const name = rawName.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(name) || HOP_BY_HOP.has(name)) return;
    // Preserve MCP content negotiation, protocol and resumability headers; do not allow ambient caching.
    headers.set(name, value);
  });
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}

function withoutBodyEncoding(headers: Headers): Headers {
  headers.delete("content-encoding");
  headers.delete("content-length");
  return headers;
}

export async function mapUpstreamError(response: Response): Promise<HttpError | null> {
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    return new HttpError(502, "upstream_redirect_rejected", "Upstream redirects are not allowed");
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    return new HttpError(502, "upstream_auth_rejected", `Upstream rejected its configured credentials (HTTP ${response.status})`);
  }
  return null;
}

export function upstreamErrorResponse(upstream: Response): Response {
  const headers = withoutBodyEncoding(responseHeaders(upstream));
  headers.set("Content-Type", "application/json; charset=utf-8");
  const retryAfter = upstream.headers.get("retry-after");
  if (retryAfter && /^\d{1,10}$/.test(retryAfter)) headers.set("Retry-After", retryAfter);
  return new Response(JSON.stringify({
    error: {
      code: upstream.status === 429 ? "upstream_rate_limited" : "upstream_error",
      message: upstream.status === 429 ? "Upstream MCP server rate limited the request" : `Upstream MCP server returned HTTP ${upstream.status}`,
    },
  }), { status: upstream.status, headers });
}

export function isInitializeRequest(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { method?: unknown }).method === "initialize";
}

export function isJsonRpcMessage(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { jsonrpc?: unknown }).jsonrpc === "2.0";
}

export function gatewaySessionId(): string {
  return crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
}

export async function storeSession(
  env: Env,
  input: { gatewayId: string; app: AppRecord; auth: AuthProps; clientId: string; upstreamId: string },
): Promise<void> {
  const keys = await loadMasterKeys(env);
  const encrypted = await encryptSecret(keys, input.app.id, "mcp-session", input.upstreamId);
  const ttl = 6 * 60 * 60;
  await env.DB.prepare(
    `INSERT INTO mcp_sessions (id, app_id, subject_id, client_id, auth_epoch, upstream_session_encrypted, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    input.gatewayId,
    input.app.id,
    input.auth.subject,
    input.clientId,
    input.app.auth_epoch,
    encrypted,
    Math.floor(Date.now() / 1000) + ttl,
  ).run();
}

export async function resolveSession(
  env: Env,
  gatewayId: string,
  app: AppRecord,
  auth: AuthProps,
  clientId: string,
): Promise<{ id: string; upstreamId: string } | null> {
  if (!/^[a-f0-9]{64}$/.test(gatewayId)) return null;
  const row = await env.DB.prepare(
    `SELECT id, subject_id, client_id, auth_epoch, upstream_session_encrypted, expires_at
     FROM mcp_sessions WHERE id = ? AND app_id = ?`,
  ).bind(gatewayId, app.id).first<{
    id: string; subject_id: string; client_id: string; auth_epoch: number;
    upstream_session_encrypted: string; expires_at: number;
  }>();
  if (!row || row.expires_at <= Math.floor(Date.now() / 1000)) {
    if (row) await env.DB.prepare("DELETE FROM mcp_sessions WHERE id = ?").bind(row.id).run();
    return null;
  }
  if (row.subject_id !== auth.subject || row.client_id !== clientId || row.auth_epoch !== app.auth_epoch) {
    throw new HttpError(403, "session_forbidden", "MCP session does not belong to this authorization");
  }
  const keys = await loadMasterKeys(env);
  const decrypted = await decryptSecret(keys, app.id, "mcp-session", row.upstream_session_encrypted);
  return { id: row.id, upstreamId: decrypted.plaintext };
}

export async function deleteSession(env: Env, gatewayId: string, appId: string): Promise<void> {
  await env.DB.prepare("DELETE FROM mcp_sessions WHERE id = ? AND app_id = ?").bind(gatewayId, appId).run();
}

export async function touchSession(env: Env, sessionId: string): Promise<void> {
  const expires = Math.floor(Date.now() / 1000) + 6 * 60 * 60;
  await env.DB.prepare("UPDATE mcp_sessions SET expires_at = ? WHERE id = ?").bind(expires, sessionId).run();
}

export async function getFreshApp(env: Env, appId: string): Promise<AppRecord> {
  const app = await getAppById(env, appId);
  if (!app || app.deleted_at || !app.enabled) throw new HttpError(404, "app_unavailable", "MCP application is disabled or deleted");
  return app;
}
