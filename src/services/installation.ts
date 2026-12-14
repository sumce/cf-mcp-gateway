import { safeEqual } from "../services/crypto";
import type { Env } from "../types";
import { HttpError } from "../types";

export interface AdminConfigRecord {
  id: number;
  initialized: 0 | 1;
  username: string | null;
  password_hash: string | null;
  session_version: number;
  setup_completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export type InstallationMode = "ready" | "setup" | "legacy" | "unavailable";

export interface InstallationStatus {
  initialized: boolean;
  setupRequired: boolean;
  setupAvailable: boolean;
  mode: InstallationMode;
}

function isMissingTable(error: unknown, table: string): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return new RegExp(`no such table:\\s*(?:main\\.)?["']?${table}["']?\\b`, "i").test(message);
}

function controlPlaneReadError(): HttpError {
  return new HttpError(503, "control_plane_unavailable", "The control-plane database is unavailable; retry after D1 recovers");
}

export async function getAdminConfig(env: Env): Promise<AdminConfigRecord | null> {
  let config: AdminConfigRecord | null;
  try {
    config = await env.DB.prepare(
      "SELECT id, initialized, username, password_hash, session_version, setup_completed_at, created_at, updated_at FROM admin_config WHERE id = 1",
    ).first<AdminConfigRecord>();
  } catch (error) {
    // 0002 is intentionally independent from 0001.  During a rolling upgrade
    // the old environment still has to serve existing ADMIN_PASSWORD users.
    if (isMissingTable(error, "admin_config")) return null;
    throw controlPlaneReadError();
  }
  if (!config) throw controlPlaneReadError();
  return config;
}

export async function getSystemSetting(env: Env, key: string): Promise<string | null> {
  try {
    const row = await env.DB.prepare("SELECT value FROM system_settings WHERE key = ?").bind(key).first<{ value: string }>();
    return row?.value ?? null;
  } catch (error) {
    if (isMissingTable(error, "system_settings")) {
      // A legacy database has neither table, but a migrated installation with
      // a missing settings table is inconsistent and must not use defaults.
      const config = await getAdminConfig(env);
      if (config?.initialized === 1) throw controlPlaneReadError();
      return null;
    }
    throw controlPlaneReadError();
  }
}

export function splitHostList(value: string | undefined): string[] {
  return (value || "")
    .split(/[\n,]/)
    .map((host) => host.trim().toLowerCase().replace(/\.$/, ""))
    .filter(Boolean);
}

function isIpLiteral(hostname: string): boolean {
  return hostname.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || /^(?:0x[0-9a-f]+|\d+)$/i.test(hostname);
}

export function normalizeAllowedHostList(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? splitHostList(input)
      : input === undefined || input === null
        ? []
        : null;
  if (!raw) throw new HttpError(400, "invalid_allowlist", "Allowed upstream hosts must be a list or comma-separated string");
  const hosts: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new HttpError(400, "invalid_allowlist", "Each allowed upstream host must be a string");
    const host = item.trim().toLowerCase().replace(/\.$/, "");
    if (!host || host.length > 253 || host.includes("*") || host.includes("/") || host.includes("@") || host.includes(":")) {
      throw new HttpError(400, "invalid_allowlist", "Allowed upstream hosts must be exact public DNS hostnames");
    }
    if (isIpLiteral(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
      throw new HttpError(400, "invalid_allowlist", "Private, local and IP-literal hosts cannot be allowlisted");
    }
    const labels = host.split(".");
    if (labels.length < 2 || labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
      throw new HttpError(400, "invalid_allowlist", `Invalid upstream hostname: ${item}`);
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length > 200) throw new HttpError(400, "invalid_allowlist", "At most 200 upstream hosts can be allowlisted");
  return hosts;
}

export async function getEffectiveAllowedUpstreamHosts(env: Env): Promise<string> {
  const stored = await getSystemSetting(env, "allowed_upstream_hosts");
  if (stored !== null) {
    try {
      const parsed = JSON.parse(stored) as unknown;
      if (Array.isArray(parsed)) return normalizeAllowedHostList(parsed).join(",");
    } catch {
      // A malformed persisted value must fail closed rather than falling back
      // to a broader deployment environment variable.
      return "";
    }
    return "";
  }
  // Setup commits this setting together with the administrator record. Once
  // initialized, a missing row is a control-plane inconsistency, not a signal
  // to fall back to a potentially broader deployment allowlist.
  const config = await getAdminConfig(env);
  if (config?.initialized === 1) throw controlPlaneReadError();
  return splitHostList(env.ALLOWED_UPSTREAM_HOSTS).join(",");
}

export function setupTokenMatches(env: Env, supplied: string | undefined): boolean {
  const configured = env.SETUP_TOKEN;
  if (!configured || !supplied || supplied.length > 4096) return false;
  return safeEqual(supplied, configured);
}

export async function getInstallationStatus(env: Env): Promise<InstallationStatus> {
  const config = await getAdminConfig(env);
  if (config?.initialized === 1) {
    return { initialized: true, setupRequired: false, setupAvailable: false, mode: "ready" };
  }
  const legacyAuth = !!env.ADMIN_PASSWORD || !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
  if (!config) {
    return {
      initialized: legacyAuth,
      setupRequired: false,
      setupAvailable: false,
      mode: legacyAuth ? "legacy" : "unavailable",
    };
  }
  return {
    initialized: false,
    setupRequired: true,
    setupAvailable: !!env.SETUP_TOKEN || !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) || !!env.ADMIN_PASSWORD,
    mode: env.ADMIN_PASSWORD ? "legacy" : "setup",
  };
}
