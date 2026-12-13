import { HttpError } from "../types";

export function requestId(): string {
  return crypto.randomUUID();
}

export function noStoreHeaders(): Record<string, string> {
  return {
    "Cache-Control": "no-store, max-age=0",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(noStoreHeaders());
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  new Headers(headers).forEach((value, key) => responseHeaders.set(key, value));
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

export function apiError(
  status: number,
  code: string,
  message: string,
  id?: string,
  headers?: Record<string, string>,
): Response {
  return json({ error: { code, message, ...(id ? { requestId: id } : {}) } }, status, headers);
}

export function safeErrorMessage(error: unknown): string {
  if (error instanceof HttpError) return error.message;
  if (error instanceof Error) {
    const message = error.message;
    if (/fetch failed|network|ECONN|ENOTFOUND|timed out|timeout/i.test(message)) {
      return "Upstream connection failed or timed out";
    }
    if (/decrypt|master key|cipher/i.test(message)) return "Stored credentials cannot be decrypted";
    if (/D1|database|SQL/i.test(message)) return "Database operation failed";
  }
  return "Internal server error";
}

export function truncate(value: string, max = 500): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export function parseJsonBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "invalid_body", "Request body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

export function getClientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}
