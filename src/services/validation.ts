import { z } from "zod";
import { validateCustomHeaders, validateUpstreamUrl } from "../middleware/ssrf";
import { HttpError } from "../types";

export const RESERVED_SLUGS = new Set([
  "admin", "api", "oauth", "authorize", "token", "register", "health", "login", "logout",
  "callback", "well-known", ".well-known", "mcp", "sse", "messages", "static", "assets",
  "dashboard", "logs", "settings", "auth", "logout", "favicon.ico", "robots.txt",
]);

export const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "Use 1-63 lowercase letters, numbers or hyphens");
export const nameSchema = z.string().trim().min(1).max(80);
export const authTypeSchema = z.enum(["none", "bearer", "headers"]);

const urlSchema = z.string().trim().min(12).max(2048);

export interface ValidatedAppInput {
  name: string;
  slug?: string;
  upstreamUrl: string;
  authType: "none" | "bearer" | "headers";
  enabled: boolean;
  credentials?: { token?: string; headers?: Record<string, string> };
  credentialsProvided: boolean;
  clearCredentials: boolean;
}

function credentialInput(authType: "none" | "bearer" | "headers", raw: unknown): {
  value?: { token?: string; headers?: Record<string, string> };
  provided: boolean;
} {
  if (raw === undefined || raw === null || raw === "") return { provided: false };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "invalid_credentials", "credentials must be an object");
  }
  const record = raw as Record<string, unknown>;
  if (authType === "bearer") {
    if (record.token === undefined || record.token === "") return { provided: false };
    if (typeof record.token !== "string" || record.token.length > 8192 || /[\r\n\0]/.test(record.token)) {
      throw new HttpError(400, "invalid_credentials", "Bearer token must be a non-empty string without line breaks");
    }
    return { value: { token: record.token }, provided: true };
  }
  if (authType === "headers") {
    const headers = validateCustomHeaders(record.headers ?? record);
    if (Object.keys(headers).length === 0) return { provided: false };
    return { value: { headers }, provided: true };
  }
  return { provided: false };
}

export function parseCreateApp(body: Record<string, unknown>, allowedHosts: string): ValidatedAppInput {
  const name = nameSchema.parse(body.name);
  const slug = slugSchema.parse(body.slug);
  if (RESERVED_SLUGS.has(slug)) throw new HttpError(400, "slug_reserved", "This slug is reserved by the gateway");
  const upstreamUrl = urlSchema.parse(body.upstreamUrl);
  validateUpstreamUrl(upstreamUrl, allowedHosts);
  const authType = authTypeSchema.parse(body.authType ?? "none");
  const enabled = body.enabled === undefined ? true : z.boolean().parse(body.enabled);
  const credentials = credentialInput(authType, body.credentials);
  if (authType !== "none" && !credentials.provided) {
    throw new HttpError(400, "credentials_required", "Credentials are required for this authentication type");
  }
  return {
    name, slug, upstreamUrl, authType, enabled,
    credentials: credentials.value,
    credentialsProvided: credentials.provided,
    clearCredentials: body.clearCredentials === true,
  };
}

export function parsePatchApp(body: Record<string, unknown>, allowedHosts: string): {
  name?: string;
  upstreamUrl?: string;
  authType?: "none" | "bearer" | "headers";
  enabled?: boolean;
  credentials?: { token?: string; headers?: Record<string, string> };
  credentialsProvided: boolean;
  clearCredentials: boolean;
} {
  const result: ReturnType<typeof parsePatchApp> = {
    credentialsProvided: false,
    clearCredentials: body.clearCredentials === true,
  };
  if (body.name !== undefined) result.name = nameSchema.parse(body.name);
  if (body.upstreamUrl !== undefined) {
    result.upstreamUrl = urlSchema.parse(body.upstreamUrl);
    validateUpstreamUrl(result.upstreamUrl, allowedHosts);
  }
  if (body.authType !== undefined) result.authType = authTypeSchema.parse(body.authType);
  if (body.enabled !== undefined) result.enabled = z.boolean().parse(body.enabled);
  if (body.credentials !== undefined) {
    const parsed = credentialInput(result.authType ?? "bearer", body.credentials);
    result.credentialsProvided = parsed.provided;
    result.credentials = parsed.value;
  }
  if (body.clearCredentials !== undefined && typeof body.clearCredentials !== "boolean") {
    throw new HttpError(400, "invalid_request", "clearCredentials must be boolean");
  }
  return result;
}

export function formatZodError(error: z.ZodError): HttpError {
  const issue = error.issues[0];
  const path = issue?.path.join(".") || "request";
  return new HttpError(400, "validation_error", `${path}: ${issue?.message || "Invalid value"}`);
}
