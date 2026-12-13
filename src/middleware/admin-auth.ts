import { createRemoteJWKSet, jwtVerify } from "jose";
import { hmacHex, safeEqual } from "../services/crypto";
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

async function createSessionToken(env: Env): Promise<string> {
  const secret = env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new HttpError(503, "admin_auth_not_configured", "ADMIN_SESSION_SECRET must contain at least 32 characters");
  }
  const payload = { sub: "admin", role: "admin", exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS };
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
  try {
    const payload = JSON.parse(atob(body)) as { sub?: string; role?: string; exp?: number };
    if (payload.role !== "admin" || payload.sub !== "admin" || !payload.exp || payload.exp < Date.now() / 1000) return null;
    return { subject: "password:admin", via: "password" };
  } catch {
    return null;
  }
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
  if (!env.ADMIN_PASSWORD && !(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD)) {
    throw new HttpError(503, "admin_auth_not_configured", "No administrator authentication is configured");
  }
  throw new HttpError(401, "admin_unauthorized", "Administrator authentication required");
}

export async function loginWithPassword(request: Request, env: Env, password: string): Promise<{ token: string; identity: AdminIdentity }> {
  if (!env.ADMIN_PASSWORD) throw new HttpError(401, "invalid_login", "Invalid credentials");
  const encoder = new TextEncoder();
  const supplied = encoder.encode(password);
  const expected = encoder.encode(env.ADMIN_PASSWORD);
  const valid = supplied.length === expected.length && safeEqual(password, env.ADMIN_PASSWORD);
  if (!valid) throw new HttpError(401, "invalid_login", "Invalid credentials");
  if (password.length > 1024) throw new HttpError(400, "invalid_login", "Invalid credentials");
  return { token: await createSessionToken(env), identity: { subject: "password:admin", via: "password" } };
}

export function enforceSameOrigin(request: Request, baseUrl: string): void {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return;
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite === "cross-site") {
    throw new HttpError(403, "csrf_rejected", "Cross-origin write rejected");
  }
  if (origin) {
    const expected = new URL(baseUrl).origin;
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
