import { HttpError } from "../types";

interface UpstreamPolicy {
  allowedHosts: Set<string>;
}

export function upstreamPolicy(value: string | undefined): UpstreamPolicy {
  const allowedHosts = new Set(
    (value || "")
      .split(/[\n,]/)
      .map((host) => host.trim().toLowerCase().replace(/\.$/, ""))
      .filter(Boolean),
  );
  return { allowedHosts };
}

function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  // URL parser normalizes IPv4 variants; these checks still reject standard and mapped forms.
  if (host.includes(":")) return true;
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^(?:0x[0-9a-f]+|\d+)$/i.test(host);
}

export function validateUpstreamUrl(raw: string, allowedHostsValue: string | undefined): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "invalid_upstream_url", "Upstream URL must be a valid absolute URL");
  }
  if (url.protocol !== "https:") {
    throw new HttpError(400, "upstream_https_required", "Upstream URL must use HTTPS");
  }
  if (url.username || url.password) {
    throw new HttpError(400, "upstream_userinfo_forbidden", "Upstream URL must not contain credentials");
  }
  if (url.hash) {
    throw new HttpError(400, "upstream_fragment_forbidden", "Upstream URL must not contain a fragment");
  }
  if (url.port && url.port !== "443") {
    throw new HttpError(400, "upstream_port_forbidden", "Only the default HTTPS port 443 is allowed");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || isIpLiteral(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new HttpError(400, "upstream_host_forbidden", "IP literals and local/internal hostnames are not allowed");
  }
  const { allowedHosts } = upstreamPolicy(allowedHostsValue);
  if (allowedHosts.size === 0) {
    throw new HttpError(400, "upstream_allowlist_required", "Configure ALLOWED_UPSTREAM_HOSTS before adding an upstream");
  }
  if (!allowedHosts.has(host)) {
    throw new HttpError(400, "upstream_host_not_allowed", "This upstream hostname is not in ALLOWED_UPSTREAM_HOSTS");
  }
  return url;
}

export function validateCustomHeaders(input: unknown): Record<string, string> {
  if (input === undefined || input === null || input === "") return {};
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "invalid_headers", "Custom headers must be an object");
  }
  const forbidden = new Set([
    "authorization", "cookie", "host", "content-length", "connection", "transfer-encoding",
    "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "upgrade",
    "forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip",
  ]);
  const result: Record<string, string> = {};
  for (const [rawName, value] of Object.entries(input)) {
    const name = rawName.toLowerCase();
    if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/.test(name) || name.length > 128) {
      throw new HttpError(400, "invalid_header_name", "Invalid custom header name");
    }
    if (forbidden.has(name) || name.startsWith("cf-") || name.startsWith("x-forwarded-")) {
      throw new HttpError(400, "forbidden_upstream_header", `Header ${rawName} cannot be configured`);
    }
    if (typeof value !== "string" || value.length === 0 || value.length > 8192 || /[\r\n\0]/.test(value)) {
      throw new HttpError(400, "invalid_header_value", `Invalid value for header ${rawName}`);
    }
    result[name] = value;
  }
  if (Object.keys(result).length > 20) {
    throw new HttpError(400, "too_many_headers", "At most 20 custom headers are allowed");
  }
  return result;
}

export function canonicalBaseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(500, "invalid_public_base_url", "PUBLIC_BASE_URL is invalid");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new HttpError(500, "invalid_public_base_url", "PUBLIC_BASE_URL must be HTTPS except for local development");
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new HttpError(500, "invalid_public_base_url", "PUBLIC_BASE_URL must be an origin without path, query or credentials");
  }
  return url;
}
