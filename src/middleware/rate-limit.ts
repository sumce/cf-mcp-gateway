import { HttpError } from "../types";

/** D1-backed fixed window. Adequate for a single administrator; use Durable Objects for strict global limits. */
export async function enforceRateLimit(
  env: { DB: D1Database; RATE_LIMIT_PER_MINUTE?: string },
  bucket: string,
  limit = Number(env.RATE_LIMIT_PER_MINUTE || 120),
): Promise<void> {
  const max = Number.isFinite(limit) ? Math.min(10_000, Math.max(1, limit)) : 120;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % 60);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, window_started, count) VALUES (?, ?, 1)
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN rate_limits.window_started = excluded.window_started THEN rate_limits.count + 1 ELSE 1 END,
       window_started = excluded.window_started
     RETURNING count`,
  ).bind(bucket, windowStart).first<{ count: number }>();
  if ((row?.count ?? 1) > max) {
    throw new HttpError(429, "rate_limited", "Too many requests; retry later", { "Retry-After": "60" });
  }
  if (Math.random() < 0.01) {
    await env.DB.prepare("DELETE FROM rate_limits WHERE window_started < ?").bind(windowStart - 3600).run();
  }
}

export function adminBucket(ip: string, identity?: string): string {
  return `admin:${identity || ip}`;
}
