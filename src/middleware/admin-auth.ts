import { createRemoteJWKSet, jwtVerify } from "jose";
import { hmacHex, safeEqual } from "../services/crypto";
import { getAdminConfig } from "../services/installation";
import { hashAdminPassword, verifyAdminPassword, validateAdminPassword, ADMIN_PASSWORD_MAX_LENGTH } from "../services/password";
import type { AdminIdentity, Env } from "../types";
import { HttpError } from "../types";

const PROD_COOKIE_NAME = "__Host-cfmg_admin";
const DEV_COOKIE_NAME = "cfmg_admin";
const SESSION_TTL_SECONDS = 8 * 60 * 60;
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function parseCookies(header: string | null): Map<string, string> {
  const result = new Map<string, string>();
  if (!header) return result;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    try {
      result.set(part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim()));
    } catch {
      // Ignore malformed cookies.
    }
  }
  return result;
}

function isLocalOrigin(baseUrl: string): boolean {
  return ["localhost", "127.0.0.1", "::1"].includes(new URL(baseUrl).hostname);
}

export function sessionCookie(token: string, maxAge = SESSION_TTL_SECONDS, baseUrl = "https://invalid"): string {
  const local = isLocalOrigin(baseUrl);
  const name = local ? DEV_COOKIE_NAME : PROD_COOKIE_NAME;
  const secure = local ? "" : "; Secure";
  return `${name}=${encodeURIComponent(token)}; Path=/; HttpOnly${secure}; SameSite=Strict; Max-Age=${maxAge}`;
}

export function clearSessionCookie(baseUrl = "https://invalid"): string {
  const local = isLocalOrigin(baseUrl);
  const name = local ? DEV_COOKIE_NAME : PROD_COOKIE_NAME;
  const secure = local ? "" : "; Secure";
  return `${name}=; Path=/; HttpOnly${secure}; SameSite=Strict; Max-Age=0`;
}

async function createSessionToken(env: Env, subject = "admin"): Promise<string> {
  const secret = env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new HttpError(503, "admin_auth_not_configured", "ADMIN_SESSION_SECRET must contain at least 32 characters");
  }
  const config = await getAdminConfig(env);
  const payload = {
    sub: subject,
    role: "admin",
    ver: config ? (config.initialized === 1 ? config.session_version : 0) : undefined,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const body = btoa(JSON.stringify(payload)).replace(/=+$/, "");
  const signature = await hmacHex(secret, body);
  return `${body}.${signature}`;
}

async function verifySessionToken(env: Env, token: string): Promise<AdminIdentity | null> {
  const secret = env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra) return null;
  const expected = await hmacHex(secret, body);
  if (!safeEqual(signature, expected)) return null;
  let payload: { sub?: string; role?: string; ver?: number; exp?: number };
  try {
    payload = JSON.parse(atob(body)) as typeof payload;
  } catch {
    return null;
  }
  if (payload.role !== "admin" || typeof payload.sub !== "string" || !payload.exp || payload.exp < Date.now() / 1000) return null;

  // A database outage must not turn an invalid/unknown installation state into
  // a legacy session. getAdminConfig only returns null for a missing migration.
  const config = await getAdminConfig(env);
  if (config) {
    if (config.initialized === 0 && payload.ver === 0 && env.ADMIN_PASSWORD) {
      return { subject: "password:admin", via: "password" };
    }
    if (config.initialized !== 1 || payload.ver !== config.session_version) return null;
    return { subject: `password:${config.username || payload.sub}`, via: "password" };
  }
  return { subject: "password:admin", via: "password" };
}

async function verifyAccessJwt(request: Request, env: Env): Promise<AdminIdentity | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  let team: URL;
  try {
    team = new URL(env.ACCESS_TEAM_DOMAIN);
  } catch {
    throw new HttpError(503, "access_config_invalid", "ACCESS_TEAM_DOMAIN is invalid");
  }
  if (team.protocol !== "https:") throw new HttpError(503, "access_config_invalid", "ACCESS_TEAM_DOMAIN must use HTTPS");
  const issuer = team.origin;
  const jwksUrl = `${issuer}/cdn-cgi/access/certs`;
  let jwks = jwksCache.get(jwksUrl);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(jwksUrl), { cooldownDuration: 60_000 });
    jwksCache.set(jwksUrl, jwks);
  }
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ["RS256", "ES256"],
      clockTolerance: 30,
    });
    const identity = payload.identity && typeof payload.identity === "object" ? payload.identity as { email?: unknown } : undefined;
    const rawEmail = typeof payload.email === "string" ? payload.email : identity?.email;
    const email = typeof rawEmail === "string" ? rawEmail.toLowerCase() : undefined;
    const allowed = (env.ADMIN_EMAILS || "").split(/[\n,]/).map((v) => v.trim().toLowerCase()).filter(Boolean);
    if (allowed.length === 0 || !email || !allowed.includes(email)) {
      throw new HttpError(403, "admin_forbidden", "This identity is not an authorized administrator");
    }
    return { subject: `access:${payload.sub || email}`, email, via: "access" };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, "access_token_invalid", "Cloudflare Access authentication failed");
  }
}

export async function authenticateAdmin(request: Request, env: Env): Promise<AdminIdentity> {
  const access = await verifyAccessJwt(request, env);
  if (access) return access;
  const cookies = parseCookies(request.headers.get("Cookie"));
  const cookie = cookies.get(PROD_COOKIE_NAME) || cookies.get(DEV_COOKIE_NAME);
  if (cookie) {
    const session = await verifySessionToken(env, cookie);
    if (session) return session;
  }
  const config = await getAdminConfig(env);
  if (config?.initialized === 0 && !env.ADMIN_PASSWORD && !(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD)) {
    throw new HttpError(503, "admin_setup_required", "Complete administrator setup before signing in");
  }
  if (!env.ADMIN_PASSWORD && !(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD)) {
    throw new HttpError(503, "admin_auth_not_configured", "No administrator authentication is configured");
  }
  throw new HttpError(401, "admin_unauthorized", "Administrator authentication required");
}

export async function loginWithPassword(request: Request, env: Env, password: string): Promise<{ token: string; identity: AdminIdentity }> {
  if (password.length > ADMIN_PASSWORD_MAX_LENGTH) throw new HttpError(401, "invalid_login", "Invalid credentials");
  const config = await getAdminConfig(env);
  if (config?.initialized === 1) {
    const valid = !!config.password_hash && await verifyAdminPassword(password, config.password_hash);
    if (!valid) throw new HttpError(401, "invalid_login", "Invalid credentials");
    const subject = config.username || "admin";
    return { token: await createSessionToken(env, subject), identity: { subject: `password:${subject}`, via: "password" } };
  }
  if (!env.ADMIN_PASSWORD || password.length > 1024 || !safeEqual(password, env.ADMIN_PASSWORD)) {
    throw new HttpError(401, "invalid_login", "Invalid credentials");
  }
  return { token: await createSessionToken(env), identity: { subject: "password:admin", via: "password" } };
}

export async function changeAdminPassword(env: Env, currentPassword: string, nextPassword: string): Promise<string> {
  const config = await getAdminConfig(env);
  if (!config || config.initialized !== 1 || !config.password_hash || !config.username) {
    throw new HttpError(409, "admin_setup_required", "Complete administrator setup before changing the password");
  }
  if (!(await verifyAdminPassword(currentPassword, config.password_hash))) {
    throw new HttpError(401, "invalid_current_password", "Current password is incorrect");
  }
  try {
    validateAdminPassword(nextPassword);
  } catch {
    throw new HttpError(400, "invalid_password", "New password must be between 12 and 1024 characters");
  }
  if (safeEqual(currentPassword, nextPassword)) {
    throw new HttpError(400, "password_unchanged", "New password must be different from the current password");
  }
  const passwordHash = await hashAdminPassword(nextPassword);
  const result = await env.DB.prepare(
    `UPDATE admin_config SET password_hash = ?, session_version = session_version + 1,
      updated_at = CURRENT_TIMESTAMP WHERE id = 1 AND initialized = 1 AND session_version = ?`,
  ).bind(passwordHash, config.session_version).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new HttpError(409, "admin_state_changed", "Administrator credentials changed; retry");
  return config.username;
}

export function enforceSameOrigin(request: Request, _baseUrl: string): void {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite === "cross-site") {
    throw new HttpError(403, "csrf_rejected", "Cross-origin write rejected");
  }
  if (origin) {
    // The dashboard may be reached through a custom hostname or a workers.dev
    // alias. Same-origin policy is defined by the host receiving this request,
    // not the separately configured OAuth issuer/public resource URL.
    const expected = new URL(request.url).origin;
    if (origin.replace(/\/+$/, "") !== expected) throw new HttpError(403, "csrf_rejected", "Cross-origin write rejected");
    return;
  }
  // Non-browser clients without Origin may use an explicit same-origin marker with a session cookie.
  if (fetchSite === "same-origin" || request.headers.get("X-CF-MGP") === "1") return;
  if (request.headers.get("Cf-Access-Jwt-Assertion")) return;
  throw new HttpError(403, "origin_required", "Write requests require the canonical Origin header");
}

export function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/admin";
  return raw;
}
