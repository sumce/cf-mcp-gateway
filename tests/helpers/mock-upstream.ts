export interface UpstreamObservation {
  method: string;
  url: string;
  authorization: string | null;
  customSecret: string | null;
  session: string | null;
  accept: string | null;
  protocol: string | null;
  body: any;
}

export interface MockUpstreamState {
  requests: UpstreamObservation[];
  mode: "json" | "sse" | "unauthorized" | "rate-limited" | "error" | "redirect" | "disconnect";
  sessionId: string | null;
  requireAuth: string | null;
}

export function createMockState(): MockUpstreamState {
  return { requests: [], mode: "json", sessionId: "upstream-session-1", requireAuth: "Bearer upstream-token" };
}

export async function mockUpstreamFetch(state: MockUpstreamState, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : new Request(input, init);
  const rawBody = request.method === "POST" ? await request.clone().text() : "";
  let body: any = null;
  try { body = rawBody ? JSON.parse(rawBody) : null; } catch { body = null; }
  state.requests.push({
    method: request.method,
    url: request.url,
    authorization: request.headers.get("authorization"),
    customSecret: request.headers.get("x-api-key"),
    session: request.headers.get("mcp-session-id"),
    accept: request.headers.get("accept"),
    protocol: request.headers.get("mcp-protocol-version"),
    body,
  });
  if (state.mode === "unauthorized") return new Response("denied", { status: 401, headers: { "WWW-Authenticate": "Bearer secret-upstream-challenge" } });
  if (state.mode === "rate-limited") return new Response("slow", { status: 429, headers: { "Retry-After": "17" } });
  if (state.mode === "error") return new Response("boom", { status: 500 });
  if (state.mode === "redirect") return new Response(null, { status: 302, headers: { Location: "https://169.254.169.254/latest/meta-data" } });
  if (state.requireAuth && request.headers.get("authorization") !== state.requireAuth && request.headers.get("x-api-key") !== state.requireAuth) {
    return new Response("unauthorized", { status: 401 });
  }
  if (request.method === "DELETE") return new Response(null, { status: 204 });
  if (request.method === "GET") {
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":90,\"result\":{\"ok\":true}}\n\n"));
        setTimeout(() => { controller.enqueue(new TextEncoder().encode(": keepalive\n\n")); controller.close(); }, 50);
      },
    }), { status: 200, headers: { "Content-Type": "text/event-stream", "Mcp-Session-Id": request.headers.get("mcp-session-id") || "", "Set-Cookie": "secret=upstream", "WWW-Authenticate": "Bearer upstream" } });
  }
  if (body?.method === "notifications/initialized") return new Response(null, { status: 202, headers: state.sessionId ? { "Mcp-Session-Id": state.sessionId } : {} });
  const sessionHeaders: Record<string, string> = state.sessionId ? { "Mcp-Session-Id": state.sessionId } : {};
  if (body?.method === "initialize") {
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } } }, { headers: { ...sessionHeaders, "Set-Cookie": "secret=upstream", "WWW-Authenticate": "Bearer upstream" } });
  }
  if (body?.method === "tools/list") {
    return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "ping", description: "test", inputSchema: { type: "object" } }] } }, { headers: sessionHeaders });
  }
  if (body?.method === "tools/call" || state.mode === "sse") {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body?.id ?? 2, result: { content: [{ type: "text", text: "first" }] } })}\n\n`));
        setTimeout(() => {
          controller.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body?.id ?? 2, result: { content: [{ type: "text", text: "second" }] } })}\n\n`));
          controller.close();
        }, 120);
      },
    });
    return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream", ...sessionHeaders } });
  }
  return Response.json({ jsonrpc: "2.0", id: body?.id ?? null, result: { ok: true, method: body?.method } }, { status: 200, headers: sessionHeaders });
}
