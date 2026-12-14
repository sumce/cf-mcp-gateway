import type { AppRecord, Env } from "../types";
import { decryptSecret, loadMasterKeys } from "./crypto";
import { upstreamHeaders } from "./proxy";

interface RpcResponse {
  jsonrpc?: unknown;
  id?: unknown;
  result?: unknown;
  error?: unknown;
}

const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_TEST_DURATION_MS = 60_000;
const MAX_TOOL_PAGES = 20;
const MAX_TOOLS = 10_000;

class TestFailure extends Error {}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function protocolVersion(result: Record<string, unknown> | null): string | null {
  const value = result?.protocolVersion;
  return typeof value === "string" ? value : null;
}

function boundedTextMessage(text: string): RpcResponse {
  try {
    const parsed = JSON.parse(text) as unknown;
    const message = record(parsed);
    if (!message) throw new TestFailure("response was not a JSON-RPC object");
    return message as RpcResponse;
  } catch (error) {
    if (error instanceof TestFailure) throw error;
    throw new TestFailure("response was not valid JSON-RPC");
  }
}

async function readBoundedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new TestFailure("response exceeded the size limit");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new TestFailure("response exceeded the size limit");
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
  return new TextDecoder().decode(bytes);
}

function matchingSseMessage(block: string, expectedId: number): RpcResponse | null {
  const data = block.split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n");
  if (!data || data === "[DONE]") return null;
  try {
    const message = record(JSON.parse(data));
    return message?.id === expectedId ? message as RpcResponse : null;
  } catch {
    return null;
  }
}

async function readSseMessage(response: Response, expectedId: number): Promise<RpcResponse> {
  if (!response.body) throw new TestFailure("SSE response had no body");
  const declared = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body.cancel().catch(() => undefined);
    throw new TestFailure("response exceeded the size limit");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new TestFailure("SSE response exceeded the size limit");
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const message = matchingSseMessage(block, expectedId);
        if (message) return message;
        boundary = buffer.indexOf("\n\n");
      }
      if (buffer.length > MAX_RESPONSE_BYTES) throw new TestFailure("SSE event exceeded the size limit");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  throw new TestFailure("SSE stream ended before the matching response arrived");
}

async function readRpcMessage(response: Response, expectedId: number): Promise<RpcResponse> {
  const contentType = response.headers.get("content-type")?.toLowerCase() || "";
  if (contentType.includes("text/event-stream")) return readSseMessage(response, expectedId);
  if (!contentType.includes("application/json")) {
    await response.body?.cancel().catch(() => undefined);
    throw new TestFailure("upstream returned an unsupported content type");
  }
  return boundedTextMessage(await readBoundedText(response));
}

function validateRpcResponse(message: RpcResponse, expectedId: number, stage: string): Record<string, unknown> {
  if (message.jsonrpc !== "2.0" || message.id !== expectedId) {
    throw new TestFailure(`${stage} response had an invalid JSON-RPC version or request ID`);
  }
  if (message.error !== undefined) throw new TestFailure(`${stage} returned a JSON-RPC error`);
  const result = record(message.result);
  if (!result) throw new TestFailure(`${stage} response had no result object`);
  return result;
}

function makeTimedController(deadline: number, stageLimitMs: number): { controller: AbortController; clear: () => void } {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new TestFailure("overall connection test timed out");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, Math.min(remaining, stageLimitMs)));
  return { controller, clear: () => clearTimeout(timer) };
}

function requestHeaders(app: AppRecord, credentials: { token?: string; headers?: Record<string, string> }, protocol?: string, sessionId?: string): Headers {
  const request = new Request(app.upstream_url, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(protocol ? { "MCP-Protocol-Version": protocol } : {}),
    },
  });
  return upstreamHeaders(request, app, credentials, sessionId);
}

async function rpc(
  app: AppRecord,
  credentials: { token?: string; headers?: Record<string, string> },
  method: string,
  id: number,
  params: Record<string, unknown>,
  sessionId: string | undefined,
  protocol: string | undefined,
  deadline: number,
): Promise<{ result: Record<string, unknown>; sessionId: string | null }> {
  const timed = makeTimedController(deadline, 20_000);
  try {
    const response = await fetch(app.upstream_url, {
      method: "POST",
      headers: requestHeaders(app, credentials, protocol, sessionId),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      redirect: "manual",
      signal: timed.controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      throw new TestFailure("upstream redirects are not allowed");
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => undefined);
      throw new TestFailure(`upstream rejected configured credentials (HTTP ${response.status})`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new TestFailure(`upstream returned HTTP ${response.status}`);
    }
    const message = await readRpcMessage(response, id);
    const result = validateRpcResponse(message, id, method);
    return { result, sessionId: response.headers.get("mcp-session-id") };
  } catch (error) {
    if (error instanceof TestFailure) throw error;
    if (timed.controller.signal.aborted) throw new TestFailure(`${method} request timed out`);
    throw new TestFailure(`${method} request failed; verify upstream reachability and credentials`);
  } finally {
    timed.clear();
  }
}

async function notifyInitialized(
  app: AppRecord,
  credentials: { token?: string; headers?: Record<string, string> },
  sessionId: string | undefined,
  protocol: string | undefined,
  deadline: number,
): Promise<void> {
  const timed = makeTimedController(deadline, 10_000);
  try {
    const response = await fetch(app.upstream_url, {
      method: "POST",
      headers: requestHeaders(app, credentials, protocol, sessionId),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      redirect: "manual",
      signal: timed.controller.signal,
    });
    await response.body?.cancel().catch(() => undefined);
    if (response.status >= 300 && response.status < 400) throw new TestFailure("initialized notification was redirected");
    if (!response.ok) throw new TestFailure(`initialized notification returned HTTP ${response.status}`);
  } catch (error) {
    if (error instanceof TestFailure) throw error;
    if (timed.controller.signal.aborted) throw new TestFailure("initialized notification timed out");
    throw new TestFailure("initialized notification failed");
  } finally {
    timed.clear();
  }
}

async function listTools(
  app: AppRecord,
  credentials: { token?: string; headers?: Record<string, string> },
  sessionId: string | undefined,
  protocol: string | undefined,
  deadline: number,
): Promise<number> {
  let cursor: string | undefined;
  let count = 0;
  const seen = new Set<string>();
  for (let page = 0; page < MAX_TOOL_PAGES; page++) {
    const params = cursor ? { cursor } : {};
    const response = await rpc(app, credentials, "tools/list", 2 + page, params, sessionId, protocol, deadline);
    const tools = response.result.tools;
    if (!Array.isArray(tools)) throw new TestFailure("tools/list response had no tools array");
    count += tools.length;
    if (count > MAX_TOOLS) throw new TestFailure("tool list exceeded the test limit");
    const next = response.result.nextCursor;
    if (next === undefined || next === null || next === "") return count;
    if (typeof next !== "string" || next.length > 2048 || seen.has(next)) {
      throw new TestFailure("tools/list returned an invalid pagination cursor");
    }
    seen.add(next);
    cursor = next;
  }
  throw new TestFailure("tools/list exceeded the pagination limit");
}

export interface ConnectionTestResult {
  status: "success" | "error";
  latencyMs: number;
  protocol: string | null;
  toolCount: number | null;
  error: string | null;
}

export async function testMcpConnection(env: Env, app: AppRecord): Promise<ConnectionTestResult> {
  const started = Date.now();
  const deadline = started + MAX_TEST_DURATION_MS;
  let credentials: { token?: string; headers?: Record<string, string> } = {};
  let sessionId: string | undefined;
  let stage = "credentials";
  let protocol: string | null = null;
  try {
    if (app.credentials_encrypted) {
      try {
        const keys = await loadMasterKeys(env);
        const decrypted = await decryptSecret(keys, app.id, "upstream-credentials", app.credentials_encrypted);
        credentials = JSON.parse(decrypted.plaintext) as typeof credentials;
      } catch {
        throw new TestFailure("stored upstream credentials are unavailable");
      }
    }

    stage = "initialize";
    const init = await rpc(app, credentials, "initialize", 1, {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "cf-mcp-gateway", version: "0.1.0" },
    }, undefined, undefined, deadline);
    protocol = protocolVersion(init.result);
    if (!protocol) throw new TestFailure("initialize result did not negotiate a protocol version");
    sessionId = init.sessionId || undefined;

    stage = "initialized notification";
    await notifyInitialized(app, credentials, sessionId, protocol, deadline);

    const capabilities = record(init.result.capabilities);
    let toolCount: number | null = null;
    if (capabilities && Object.prototype.hasOwnProperty.call(capabilities, "tools")) {
      stage = "tools/list";
      toolCount = await listTools(app, credentials, sessionId, protocol, deadline);
    }

    return { status: "success", latencyMs: Date.now() - started, protocol, toolCount, error: null };
  } catch (error) {
    const detail = error instanceof TestFailure
      ? error.message
      : Date.now() >= deadline
        ? "overall test timed out"
        : "request failed; verify upstream reachability and configured credentials";
    return {
      status: "error",
      latencyMs: Date.now() - started,
      protocol,
      toolCount: null,
      error: `${stage}: ${detail}`.slice(0, 240),
    };
  } finally {
    if (sessionId) {
      let timed: ReturnType<typeof makeTimedController> | undefined;
      try {
        timed = makeTimedController(Date.now() + 5_000, 4_000);
        const response = await fetch(app.upstream_url, {
          method: "DELETE",
          headers: upstreamHeaders(new Request(app.upstream_url, { method: "DELETE" }), app, credentials, sessionId),
          redirect: "manual",
          signal: timed.controller.signal,
        });
        await response.body?.cancel().catch(() => undefined);
      } catch {
        // Cleanup is best-effort, but it always has a bounded deadline.
      } finally {
        timed?.clear();
      }
    }
  }
}

export async function saveTestResult(env: Env, app: AppRecord, result: ConnectionTestResult): Promise<boolean> {
  const saved = await env.DB.prepare(
    `UPDATE apps SET last_test_status = ?, last_test_at = CURRENT_TIMESTAMP,
      last_test_latency_ms = ?, last_test_protocol = ?, last_test_tool_count = ?, last_test_error = ?,
      updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND deleted_at IS NULL AND upstream_url = ? AND auth_type = ?
       AND enabled = ? AND auth_epoch = ? AND credentials_encrypted IS ?`,
  ).bind(
    result.status, result.latencyMs, result.protocol, result.toolCount, result.error,
    app.id, app.upstream_url, app.auth_type, app.enabled, app.auth_epoch, app.credentials_encrypted,
  ).run();
  return (saved.meta?.changes ?? 0) === 1;
}
