import type { AppPublic, AppRecord, Env } from "../types";
import { HttpError } from "../types";

export const APP_COLUMNS = `id, slug, name, upstream_url, auth_type, credentials_encrypted,
  credential_key_version, enabled, auth_epoch, last_test_status, last_test_at,
  last_test_latency_ms, last_test_protocol, last_test_tool_count, last_test_error,
  created_at, updated_at, deleted_at`;

export async function getAppById(env: Env, id: string, includeDeleted = false): Promise<AppRecord | null> {
  const deleted = includeDeleted ? "" : "AND deleted_at IS NULL";
  return env.DB.prepare(`SELECT ${APP_COLUMNS} FROM apps WHERE id = ? ${deleted}`).bind(id).first<AppRecord>();
}

export async function getAppBySlug(env: Env, slug: string, activeOnly = false): Promise<AppRecord | null> {
  const state = activeOnly ? "AND deleted_at IS NULL AND enabled = 1" : "AND deleted_at IS NULL";
  return env.DB.prepare(`SELECT ${APP_COLUMNS} FROM apps WHERE slug = ? ${state}`).bind(slug).first<AppRecord>();
}

export async function listApps(env: Env, includeDisabled = true): Promise<AppRecord[]> {
  const enabled = includeDisabled ? "" : "AND enabled = 1";
  const result = await env.DB.prepare(
    `SELECT ${APP_COLUMNS} FROM apps WHERE deleted_at IS NULL ${enabled} ORDER BY updated_at DESC, created_at DESC`,
  ).all<AppRecord>();
  return result.results;
}

export async function searchAppsPage(
  env: Env,
  options: { page: number; pageSize: number; query?: string; status?: string; sort?: string },
): Promise<{ apps: AppRecord[]; total: number }> {
  const conditions = ["deleted_at IS NULL"];
  const bindings: Array<string | number> = [];
  if (options.query) {
    conditions.push("(name LIKE ? OR slug LIKE ?)");
    const term = `%${options.query}%`;
    bindings.push(term, term);
  }
  if (options.status === "enabled") conditions.push("enabled = 1");
  if (options.status === "disabled") conditions.push("enabled = 0");
  if (options.status === "untested") conditions.push("last_test_status IS NULL");
  if (options.status === "success") conditions.push("last_test_status = 'success'");
  if (options.status === "error") conditions.push("last_test_status = 'error'");
  const where = `WHERE ${conditions.join(" AND ")}`;
  const orderBy = options.sort === "name"
    ? "name COLLATE NOCASE ASC, created_at DESC"
    : options.sort === "status"
      ? "CASE WHEN last_test_status = 'error' THEN 0 WHEN last_test_status IS NULL THEN 1 ELSE 2 END ASC, updated_at DESC"
      : options.sort === "created"
        ? "created_at DESC"
        : "updated_at DESC, created_at DESC";
  const offset = (options.page - 1) * options.pageSize;
  const [rows, count] = await Promise.all([
    env.DB.prepare(`SELECT ${APP_COLUMNS} FROM apps ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .bind(...bindings, options.pageSize, offset).all<AppRecord>(),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM apps ${where}`)
      .bind(...bindings).first<{ total: number }>(),
  ]);
  return { apps: rows.results, total: count?.total ?? 0 };
}

export async function listActiveResources(env: Env, baseUrl: string): Promise<Array<{ slug: string; resource: string; name: string }>> {
  const apps = await listApps(env, false);
  return apps.map((app) => ({ slug: app.slug, name: app.name, resource: appResource(baseUrl, app.slug) }));
}

export function appResource(baseUrl: string, slug: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${slug}/mcp`;
}

export function toPublicApp(app: AppRecord, baseUrl: string): AppPublic {
  return {
    id: app.id,
    name: app.name,
    slug: app.slug,
    upstreamUrl: app.upstream_url,
    authType: app.auth_type,
    enabled: app.enabled === 1,
    proxyUrl: appResource(baseUrl, app.slug),
    authEpoch: app.auth_epoch,
    hasCredentials: !!app.credentials_encrypted,
    lastTest: app.last_test_status && app.last_test_at
      ? {
          status: app.last_test_status,
          at: app.last_test_at,
          latencyMs: app.last_test_latency_ms,
          protocol: app.last_test_protocol,
          toolCount: app.last_test_tool_count,
          error: app.last_test_error,
        }
      : null,
    createdAt: app.created_at,
    updatedAt: app.updated_at,
  };
}

export async function incrementAuthEpoch(env: Env, appId: string): Promise<number> {
  const row = await env.DB.prepare(
    `UPDATE apps SET auth_epoch = auth_epoch + 1, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND deleted_at IS NULL RETURNING auth_epoch`,
  ).bind(appId).first<{ auth_epoch: number }>();
  await env.DB.prepare("DELETE FROM mcp_sessions WHERE app_id = ?").bind(appId).run();
  return row?.auth_epoch ?? 0;
}

export async function recordAudit(
  env: Env,
  input: {
    appId?: string | null;
    actorId?: string | null;
    action: string;
    status?: number | null;
    durationMs?: number | null;
    requestId: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_logs (id, app_id, actor_id, action, status, duration_ms, request_id, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      input.appId ?? null,
      input.actorId ?? null,
      input.action,
      input.status ?? null,
      input.durationMs ?? null,
      input.requestId,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ).run();
  } catch {
    // Audit failure must not leak into a protocol response. The Worker log remains available.
    console.error("audit_write_failed", JSON.stringify({ action: input.action, requestId: input.requestId }));
  }
}

export async function assertSlugAvailable(env: Env, slug: string): Promise<void> {
  const tombstone = await env.DB.prepare("SELECT slug FROM revoked_slugs WHERE slug = ?").bind(slug).first();
  if (tombstone) throw new HttpError(409, "slug_retired", "This slug was retired after deletion and cannot be reused");
  const existing = await env.DB.prepare("SELECT id, deleted_at FROM apps WHERE slug = ?").bind(slug).first<{ id: string; deleted_at: string | null }>();
  if (existing) {
    throw new HttpError(409, existing.deleted_at ? "slug_retired" : "slug_conflict", "This slug is already in use");
  }
}

export async function purgeOldLogs(env: Env): Promise<void> {
  const days = Math.min(365, Math.max(1, Number(env.LOG_RETENTION_DAYS || 30)));
  await env.DB.prepare("DELETE FROM audit_logs WHERE created_at < datetime('now', ?)").bind(`-${days} days`).run();
}
