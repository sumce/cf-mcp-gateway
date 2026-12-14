import { z } from "zod";
import { validateCustomHeaders, validateUpstreamUrl } from "../middleware/ssrf";
import type { AuthType } from "../types";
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
  if (raw === undefined) return { provided: false };
  if (authType === "none") {
    throw new HttpError(400, "credentials_forbidden", "Credentials cannot be supplied when authentication is disabled");
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "invalid_credentials", "credentials must be an object");
  }
  const record = raw as Record<string, unknown>;
  if (authType === "bearer") {
    if (Object.keys(record).some((key) => key !== "token") || typeof record.token !== "string" || record.token.length === 0) {
      throw new HttpError(400, "invalid_credentials", "Bearer credentials must contain a non-empty token");
    }
    if (typeof record.token !== "string" || record.token.length > 8192 || /[\r\n\0]/.test(record.token)) {
      throw new HttpError(400, "invalid_credentials", "Bearer token must be a non-empty string without line breaks");
    }
    return { value: { token: record.token }, provided: true };
  }
  if (authType === "headers") {
    const hasNestedHeaders = Object.prototype.hasOwnProperty.call(record, "headers");
    if (hasNestedHeaders && Object.keys(record).some((key) => key !== "headers")) {
      throw new HttpError(400, "invalid_credentials", "Use either a headers object or direct header fields");
    }
    const rawHeaders = hasNestedHeaders ? record.headers : record;
    if (!rawHeaders || typeof rawHeaders !== "object" || Array.isArray(rawHeaders)) {
      throw new HttpError(400, "invalid_credentials", "Custom headers must be an object");
    }
    const headers = validateCustomHeaders(rawHeaders as Record<string, unknown>);
    if (Object.keys(headers).length === 0) {
      throw new HttpError(400, "invalid_credentials", "At least one custom header is required");
    }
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

export function parsePatchApp(body: Record<string, unknown>, allowedHosts: string, currentAuthType: AuthType): {
  name?: string;
  upstreamUrl?: string;
  authType?: "none" | "bearer" | "headers";
  enabled?: boolean;
  credentials?: { token?: string; headers?: Record<string, string> };
  credentialsProvided: boolean;
  clearCredentials: boolean;
} {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "invalid_request", "Request body must be a JSON object");
  }
  if (body.clearCredentials !== undefined && typeof body.clearCredentials !== "boolean") {
    throw new HttpError(400, "invalid_request", "clearCredentials must be boolean");
  }
  if (body.clearCredentials === true && body.credentials !== undefined) {
    throw new HttpError(400, "invalid_request", "Provide replacement credentials or clear credentials, not both");
  }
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
    const parsed = credentialInput(result.authType ?? currentAuthType, body.credentials);
    result.credentialsProvided = parsed.provided;
    result.credentials = parsed.value;
  }
  return result;
}

export function formatZodError(error: z.ZodError): HttpError {
  const issue = error.issues[0];
  const path = issue?.path.join(".") || "request";
  return new HttpError(400, "validation_error", `${path}: ${issue?.message || "Invalid value"}`);
}
