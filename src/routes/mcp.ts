import type { Context } from "hono";
import { Hono } from "hono";
import { getAppBySlug, recordAudit } from "../services/db";
import {
  deleteSession,
  fetchUpstream,
  getFreshApp,
  isJsonRpcMessage,
  mapUpstreamError,
  prepareUpstreamBody,
  resolveSession,
  responseHeaders,
  upstreamErrorResponse,
  storeSession,
  touchSession,
  decodeAppCredentials,
} from "../services/proxy";
import { oauthResourceServer } from "../services/oauth";
import { enforceRateLimit } from "../middleware/rate-limit";
import type { AuthProps, Env } from "../types";
import { HttpError } from "../types";
import { getEffectiveAllowedUpstreamHosts } from "../services/installation";
import { validateUpstreamUrl } from "../middleware/ssrf";

type McpContext = {
  Bindings: Env;
  Variables: { requestId: string; startedAt: number };
};

interface RpcEnvelope {
  jsonrpc?: unknown;
  method?: unknown;
  id?: unknown;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

async function readSingleRpcMessage(body: ArrayBuffer): Promise<RpcEnvelope | null> {
  if (body.byteLength === 0 || body.byteLength > 4_000_000) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as unknown;
    if (Array.isArray(parsed)) {
      // JSON-RPC batches are not needed for MCP initialization/session tracking; forward unchanged,
      // but do not attempt to identify a single initialize response in a batch.
      return null;
    }
    if (!isJsonRpcMessage(parsed)) return null;
    const rpc = parsed as RpcEnvelope;
    if (typeof rpc.method !== "string") return null;
    if (rpc.id !== undefined && rpc.id !== null && typeof rpc.id !== "string" && typeof rpc.id !== "number") return null;
    return rpc;
  } catch {
    return null;
  }
}

async function responseContainsInitializeResult(response: Response, requestId: string | number): Promise<boolean> {
  if (response.status !== 200 || !response.body) return false;
  const contentType = response.headers.get("content-type")?.toLowerCase() || "";
  if (!contentType.includes("application/json") && !contentType.includes("text/event-stream")) return false;
  const clone = response.clone();
  const reader = clone.body!.getReader();
  const decoder = new TextDecoder();
  const timer = setTimeout(() => { void reader.cancel().catch(() => undefined); }, 5_000);
  let buffer = "";
  let size = 0;
  const maxBytes = 1_048_576;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return false;
      size += value.byteLength;
      if (size > maxBytes) return false;
      buffer += decoder.decode(value, { stream: true });
      if (contentType.includes("application/json")) {
        try {
          const message = JSON.parse(buffer) as RpcEnvelope;
          return message?.jsonrpc === "2.0" && message.id === requestId && message.error === undefined
            && !!message.result && typeof message.result === "object" && !Array.isArray(message.result);
        } catch {
          if (buffer.length > maxBytes) return false;
        }
        continue;
      }
      buffer = buffer.replace(/\r\n/g, "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = block.split("\n").filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, "")).join("\n");
        if (data && data !== "[DONE]") {
          try {
            const message = JSON.parse(data) as RpcEnvelope;
            if (message?.jsonrpc === "2.0" && message.id === requestId) {
              return message.error === undefined && !!message.result
                && typeof message.result === "object" && !Array.isArray(message.result);
            }
          } catch { /* Ignore non-JSON events and await the matching response. */ }
        }
        boundary = buffer.indexOf("\n\n");
      }
      if (buffer.length > maxBytes) return false;
    }
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function proxyMcp(
  request: Request,
  env: Env,
  executionCtx: ExecutionContext & { props: AuthProps; auth: { clientId?: string; scope: string[] } },
  slug: string,
): Promise<Response> {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();
  const app = await getAppBySlug(env, slug, true);
  if (!app) throw new HttpError(404, "app_not_found", "MCP application not found");
  const fresh = await getFreshApp(env, app.id);
  try {
    validateUpstreamUrl(fresh.upstream_url, await getEffectiveAllowedUpstreamHosts(env));
  } catch (error) {
    if (error instanceof HttpError) throw new HttpError(503, "upstream_policy_blocked", "This upstream is blocked by the current allowlist");
    throw error;
  }
  const auth = executionCtx.props;
  if (!auth || auth.appId !== fresh.id || auth.authEpoch !== fresh.auth_epoch || auth.slug !== slug) {
    throw new HttpError(401, "authorization_stale", "Authorization does not match the current application epoch");
  }
  if (!executionCtx.auth.scope.includes("mcp:access")) {
    throw new HttpError(403, "insufficient_scope", "mcp:access scope is required");
  }
  if (!["POST", "GET", "DELETE"].includes(request.method)) {
    throw new HttpError(405, "method_not_allowed", "MCP supports POST, GET and DELETE for applicable protocol versions", {
      Allow: "POST, GET, DELETE, OPTIONS",
    });
  }

  const clientId = executionCtx.auth.clientId || "unknown";
  await enforceRateLimit(
    env,
    `mcp:${fresh.id}:${auth.subject}:${clientId}`,
    Number(env.MCP_RATE_LIMIT_PER_MINUTE || 600),
  );
  const gatewaySession = request.headers.get("mcp-session-id");
  let upstreamSession: string | undefined;
  let sessionRowId: string | undefined;
  if (gatewaySession) {
    const session = await resolveSession(env, gatewaySession, fresh, auth, clientId);
    if (!session) {
      return new Response(JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32001, message: "MCP session expired or unknown; re-initialize" },
        id: null,
      }), {
        status: 404,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    upstreamSession = session.upstreamId;
    sessionRowId = session.id;
  }

  const body = await prepareUpstreamBody(request, Number(env.MAX_MCP_REQUEST_BYTES || 4_194_304));
  const rpc = request.method === "POST" ? await readSingleRpcMessage(body ?? new ArrayBuffer(0)) : null;
  if (!gatewaySession && request.method === "DELETE") {
    throw new HttpError(400, "mcp_session_required", "Mcp-Session-Id is required to delete a session");
  }
  // Stateless Streamable HTTP servers may accept requests without a session.
  // The upstream remains authoritative; the gateway only maps sessions it issues.

  const credentials = await decodeAppCredentials(env, fresh);
  let upstream: Response;
  try {
    upstream = await fetchUpstream(request, fresh, credentials, body, upstreamSession);
  } catch (error) {
    await auditMcp(env, fresh.id, auth.subject, request, 502, Date.now() - startedAt, requestId);
    throw error;
  }
  const authError = await mapUpstreamError(upstream);
  if (authError) {
    await auditMcp(env, fresh.id, auth.subject, request, authError.status, Date.now() - startedAt, requestId);
    throw authError;
  }

  if (upstream.status === 404 && gatewaySession && sessionRowId) {
    await deleteSession(env, gatewaySession, fresh.id);
  }
  if (upstream.status === 429 || upstream.status >= 500) {
    await auditMcp(env, fresh.id, auth.subject, request, upstream.status, Date.now() - startedAt, requestId);
    return upstreamErrorResponse(upstream);
  }

  const headers = responseHeaders(upstream);
  const upstreamSessionId = upstream.headers.get("mcp-session-id");
  let newGatewaySession: string | undefined;
  const initializeSucceeded = !gatewaySession && request.method === "POST" && rpc?.method === "initialize"
    && (typeof rpc.id === "string" || typeof rpc.id === "number")
    && await responseContainsInitializeResult(upstream, rpc.id);
  if (upstreamSessionId && initializeSucceeded) {
    newGatewaySession = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
    await storeSession(env, {
      gatewayId: newGatewaySession,
      app: fresh,
      auth,
      clientId,
      upstreamId: upstreamSessionId,
    });
    headers.set("Mcp-Session-Id", newGatewaySession);
  } else if (gatewaySession && sessionRowId && upstream.ok && request.method !== "DELETE") {
    await touchSession(env, sessionRowId);
    headers.set("Mcp-Session-Id", gatewaySession);
  } else if (gatewaySession && !upstreamSessionId && request.method === "DELETE" && sessionRowId) {
    if (upstream.ok) await deleteSession(env, gatewaySession, fresh.id);
  }

  // SSE bytes are streamed without buffering; audit contains only method/status/timing.
  if (upstream.body && request.method !== "DELETE") {
    // Audit response headers/status synchronously. Stream bytes are never inspected for audit.
    await auditMcp(env, fresh.id, auth.subject, request, upstream.status, Date.now() - startedAt, requestId);
    const tracked = withIdleTimeout(upstream.body, Number(env.UPSTREAM_IDLE_TIMEOUT_SECONDS || 120) * 1000, request.signal);
    return new Response(tracked, { status: upstream.status, statusText: upstream.statusText, headers });
  }
  if (request.method === "DELETE" && gatewaySession && upstream.ok) await deleteSession(env, gatewaySession, fresh.id);
  await auditMcp(env, fresh.id, auth.subject, request, upstream.status, Date.now() - startedAt, requestId);
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}

function withIdleTimeout(
  body: ReadableStream<Uint8Array>,
  idleMs: number,
  clientSignal: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let clientAbort = false;
  const clear = () => { if (timer) clearTimeout(timer); };
  const onClientAbort = () => {
    clientAbort = true;
    clear();
    void reader.cancel("client_disconnected").catch(() => undefined);
  };
  clientSignal.addEventListener("abort", onClientAbort, { once: true });
  const timeout = Number.isFinite(idleMs) ? Math.min(3_600_000, Math.max(5_000, idleMs)) : 120_000;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      clear();
      const idle = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("upstream_idle_timeout")), timeout);
      });
      try {
        const result = await Promise.race([reader.read(), idle]);
        clear();
        if (result.done) {
          controller.close();
          return;
        }
        controller.enqueue(result.value);
      } catch {
        clear();
        await reader.cancel().catch(() => undefined);
        // Do not expose upstream error details. A terminated stream is a protocol-level failure.
        controller.error(new Error(clientAbort ? "client_disconnected" : "upstream_stream_timeout"));
      }
    },
    async cancel(reason) {
      clear();
      clientSignal.removeEventListener("abort", onClientAbort);
      await reader.cancel(reason).catch(() => undefined);
    },
  });
}

async function auditMcp(
  env: Env,
  appId: string,
  subject: string,
  request: Request,
  status: number,
  durationMs: number,
  requestId: string,
  method?: string,
): Promise<void> {
  await recordAudit(env, {
    appId, actorId: subject, action: "mcp.request", status, durationMs, requestId,
    metadata: { method: method || request.method },
  });
}

export const mcpRouter = new Hono<McpContext>();

mcpRouter.all("/:slug/mcp", async (c) => {
  const slug = c.req.param("slug");
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) throw new HttpError(404, "not_found", "Not found");
  const server = oauthResourceServer(c.env, slug, {
    fetch: (request, env, ctx) => proxyMcp(request, env, ctx, slug),
  });
  return server.fetch(c.req.raw, c.env, c.executionCtx as ExecutionContext);
});

mcpRouter.onError((error, c) => {
  const status = error instanceof HttpError ? error.status : 500;
  const code = error instanceof HttpError ? error.code : "proxy_error";
  const message = error instanceof HttpError ? error.message : "MCP proxy error";
  if (status >= 500) console.error("mcp_proxy_error", JSON.stringify({ code, status }));
  return c.json({ error: { code, message } }, status as 400, error instanceof HttpError ? error.headers : undefined);
});

// Keep the type import used for Hono context compatibility.
export type McpHandlerContext = Context<McpContext>;
