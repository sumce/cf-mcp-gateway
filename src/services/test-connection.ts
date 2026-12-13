import type { AppRecord, Env } from "../types";
import { decryptSecret, loadMasterKeys } from "./crypto";
import { upstreamHeaders } from "./proxy";

interface RpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { message?: string; code?: number };
}

function protocolVersion(result: Record<string, unknown> | undefined): string | null {
  const value = result?.protocolVersion;
  return typeof value === "string" ? value : null;
}

async function readJsonResponse(response: Response): Promise<RpcResponse> {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("text/event-stream")) {
    if (!response.body) throw new Error("Upstream returned an empty SSE stream");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const deadline = Date.now() + 20_000;
    try {
      while (Date.now() < deadline) {
        const pending = reader.read();
        const timeout = new Promise<{ done: true }>((resolve) => setTimeout(() => resolve({ done: true }), Math.max(1, deadline - Date.now())));
        const chunk = await Promise.race([pending, timeout]);
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        for (const block of buffer.split(/\r?\n\r?\n/).slice(0, -1)) {
          const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
          if (!data || data === "[DONE]") continue;
          try {
            const message = JSON.parse(data) as RpcResponse;
            if (message.id !== undefined) return message;
          } catch { /* ignore comments/non-JSON SSE events */ }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    throw new Error("Upstream SSE handshake did not return a JSON-RPC response");
  }
  const text = await response.text();
  if (text.length > 2_000_000) throw new Error("Upstream handshake response is too large");
  try {
    return JSON.parse(text) as RpcResponse;
  } catch {
    throw new Error("Upstream did not return valid JSON-RPC");
  }
}

async function rpc(
  env: Env,
  app: AppRecord,
  credentials: { token?: string; headers?: Record<string, string> },
  method: string,
  id: number,
  params?: unknown,
  sessionId?: string,
  protocol?: string,
): Promise<{ message: RpcResponse; response: Response; sessionId: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(app.upstream_url, {
      method: "POST",
      headers: upstreamHeaders(
        new Request(app.upstream_url, {
          method: "POST",
          headers: {
            Accept: "application/json, text/event-stream",
            "Content-Type": "application/json",
            ...(protocol ? { "MCP-Protocol-Version": protocol } : {}),
          },
        }),
        app,
        credentials,
        sessionId,
      ),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }),
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) throw new Error("Upstream redirect rejected");
    if (response.status === 401 || response.status === 403) throw new Error(`Upstream credentials rejected (HTTP ${response.status})`);
    if (!response.ok) throw new Error(`Upstream returned HTTP ${response.status}`);
    if (response.status === 202 || response.status === 204) {
      await response.body?.cancel().catch(() => undefined);
      return { message: {}, response, sessionId: response.headers.get("mcp-session-id") };
    }
    const message = await readJsonResponse(response.clone());
    return { message, response, sessionId: response.headers.get("mcp-session-id") };
  } finally {
    clearTimeout(timer);
  }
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
  let credentials: { token?: string; headers?: Record<string, string> } = {};
  let sessionId: string | undefined;
  try {
    if (app.credentials_encrypted) {
      const keys = await loadMasterKeys(env);
      const decrypted = await decryptSecret(keys, app.id, "upstream-credentials", app.credentials_encrypted);
      credentials = JSON.parse(decrypted.plaintext) as typeof credentials;
    }
    const init = await rpc(env, app, credentials, "initialize", 1, {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "cf-mcp-gateway", version: "0.1.0" },
    });
    if (init.message.error) throw new Error(init.message.error.message || "MCP initialize failed");
    if (!init.message.result) throw new Error("MCP initialize returned no result");
    const protocol = protocolVersion(init.message.result) || null;
    sessionId = init.sessionId || undefined;

    const initialized = await fetch(app.upstream_url, {
      method: "POST",
      headers: upstreamHeaders(
        new Request(app.upstream_url, {
          method: "POST",
          headers: {
            Accept: "application/json, text/event-stream",
            "Content-Type": "application/json",
            ...(protocol ? { "MCP-Protocol-Version": protocol } : {}),
          },
        }),
        app,
        credentials,
        sessionId,
      ),
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      redirect: "manual",
    });
    await initialized.body?.cancel().catch(() => undefined);

    const list = await rpc(env, app, credentials, "tools/list", 2, {}, sessionId, protocol || undefined);
    if (list.message.error) throw new Error(list.message.error.message || "tools/list failed");
    const tools = list.message.result?.tools;
    if (!Array.isArray(tools)) throw new Error("tools/list returned no tools array");
    return {
      status: "success",
      latencyMs: Date.now() - started,
      protocol,
      toolCount: tools.length,
      error: null,
    };
  } catch (error) {
    const raw = error instanceof Error ? error.message : "Connection failed";
    const safe = raw.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 300);
    return {
      status: "error",
      latencyMs: Date.now() - started,
      protocol: null,
      toolCount: null,
      error: safe,
    };
  } finally {
    if (sessionId) {
      try {
        await fetch(app.upstream_url, {
          method: "DELETE",
          headers: upstreamHeaders(new Request(app.upstream_url, { method: "DELETE" }), app, credentials, sessionId),
          redirect: "manual",
        });
      } catch {
        // Best-effort test session cleanup.
      }
    }
  }
}

export async function saveTestResult(env: Env, appId: string, result: ConnectionTestResult): Promise<void> {
  await env.DB.prepare(
    `UPDATE apps SET last_test_status = ?, last_test_at = CURRENT_TIMESTAMP,
      last_test_latency_ms = ?, last_test_protocol = ?, last_test_tool_count = ?, last_test_error = ?,
      updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).bind(result.status, result.latencyMs, result.protocol, result.toolCount, result.error, appId).run();
}
