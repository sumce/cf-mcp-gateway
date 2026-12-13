import {
  OAuthAuthorizationServer,
  OAuthError,
  OAuthResourceServer,
  type AuthRequest,
  type OAuthHelpers,
  type ValidatedAccessToken,
} from "@cloudflare/workers-oauth-provider";
import { getAppById, getAppBySlug, listActiveResources, listApps } from "./db";
import { canonicalBaseUrl } from "../middleware/ssrf";
import type { AuthProps, Env } from "../types";
import { HttpError } from "../types";

export const OAUTH_SCOPE = "mcp:access";
const DEFAULT_RESOURCE = "https://gateway.invalid/__no_active_mcp_resource";

export function issuerUrl(env: Env): string {
  return canonicalBaseUrl(env.PUBLIC_BASE_URL).origin;
}

export async function resourceList(env: Env): Promise<string[]> {
  const resources = (await listActiveResources(env, issuerUrl(env))).map((item) => item.resource);
  // The official provider requires a non-empty registry. This non-MCP sentinel can never be
  // authorized through a consent screen and is not a protected application resource.
  return resources.length > 0 ? resources : [DEFAULT_RESOURCE];
}

export async function createAuthorizationServer(env: Env): Promise<OAuthAuthorizationServer<Env>> {
  const resources = await resourceList(env);
  return new OAuthAuthorizationServer<Env>({
    issuer: issuerUrl(env),
    resources,
    defaultResource: resources[0],
    scopesSupported: [OAUTH_SCOPE],
    accessTokenTTL: 60 * 60,
    refreshTokenTTL: 30 * 24 * 60 * 60,
    refreshTokenIdleTTL: 30 * 24 * 60 * 60,
    clientRegistrationEndpoint: env.ENABLE_DCR === "false" ? undefined : "/register",
    clientRegistrationTTL: 90 * 24 * 60 * 60,
    disallowPublicClientRegistration: false,
    clientIdMetadataDocumentEnabled: env.ENABLE_CIMD !== "false",
    allowPrivateUseRedirectUris: true,
    tokenEndpoint: "/token",
    authorizeEndpoint: "/authorize",
    tokenExchangeCallback: async ({ grantType, resource, props, userId, grantId, env: callbackEnv }) => {
      if (grantType !== "refresh_token") return;
      if (!props || typeof props.appId !== "string" || typeof props.authEpoch !== "number") {
        throw new OAuthError("invalid_grant", { description: "Authorization grant is invalid", statusCode: 400 });
      }
      const app = await getAppById(callbackEnv, props.appId);
      const valid = app && app.enabled && !app.deleted_at && app.auth_epoch === props.authEpoch && resource === resourceForSlug(callbackEnv, app.slug);
      if (!valid) {
        try {
          await createAuthorizationServer(callbackEnv).then((server) => server.getOAuthApi(callbackEnv).revokeGrant(grantId, userId));
        } catch {
          // The provider also revokes invalid_grant responses where supported.
        }
        throw new OAuthError("invalid_grant", { description: "This application authorization is no longer active", statusCode: 400 });
      }
    },
    onError: ({ status, code }) => {
      if (status >= 500) console.error("oauth_provider_error", JSON.stringify({ status, code }));
    },
  });
}

export function oauthHelpers(env: Env): Promise<OAuthHelpers> {
  return createAuthorizationServer(env).then((server) => server.getOAuthApi(env));
}

export function resourceForSlug(env: Env, slug: string): string {
  return `${issuerUrl(env)}/${slug}/mcp`;
}

export function resourceMetadataUrl(requestUrl: URL, slug: string): string {
  const base = issuerUrlFromRequest(requestUrl);
  return `${base}/.well-known/oauth-protected-resource/${slug}/mcp`;
}

export function issuerUrlFromRequest(requestUrl: URL): string {
  // Discovery/challenge URLs must use canonical configuration, never an arbitrary Host header.
  // This helper is replaced by env-aware callers below; retained only for explicit tests.
  return requestUrl.origin;
}

export async function validateGatewayToken(
  env: Env,
  resource: string,
  token: string,
): Promise<ValidatedAccessToken<AuthProps> | null> {
  const prefix = `${issuerUrl(env)}/`;
  if (!resource.startsWith(prefix) || !resource.endsWith("/mcp")) return null;
  const slug = resource.slice(prefix.length, -"/mcp".length);
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return null;
  const current = await getAppBySlugForAuthorization(env, slug, true);
  if (!current || current.deleted_at || !current.enabled || resource !== resourceForSlug(env, slug)) return null;

  const server = await createAuthorizationServer(env);
  const decoded = await server.validateToken<AuthProps>(resource, token, env);
  if (!decoded) return null;
  const props = decoded.props;
  if (!props || typeof props.appId !== "string" || typeof props.authEpoch !== "number") return null;
  const app = await getAppById(env, props.appId);
  if (!app || app.deleted_at || !app.enabled || app.auth_epoch !== props.authEpoch || app.id !== current.id) return null;
  if (resource !== resourceForSlug(env, app.slug)) return null;
  if (!decoded.scope.includes(OAUTH_SCOPE)) return null;
  return decoded;
}

export async function assertAuthorizationResource(env: Env, request: AuthRequest): Promise<{ appId: string; slug: string }> {
  if (!request.resource) {
    throw new HttpError(400, "resource_required", "An app resource parameter is required");
  }
  const expectedPrefix = `${issuerUrl(env)}/`;
  if (!request.resource.startsWith(expectedPrefix) || !request.resource.endsWith("/mcp")) {
    throw new HttpError(400, "invalid_resource", "Only registered MCP app resources can be authorized");
  }
  const slug = request.resource.slice(expectedPrefix.length, -"/mcp".length).replace(/\/$/, "");
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) {
    throw new HttpError(400, "invalid_resource", "Invalid application resource");
  }
  const app = await getAppBySlugForAuthorization(env, slug);
  if (!app || request.resource !== resourceForSlug(env, slug)) {
    throw new HttpError(400, "resource_unavailable", "This MCP application is disabled or does not exist");
  }
  return { appId: app.id, slug: app.slug };
}

async function getAppBySlugForAuthorization(env: Env, slug: string, includeDisabled = false) {
  if (includeDisabled) return getAppBySlug(env, slug, false);
  const apps = await listApps(env, false);
  return apps.find((app) => app.slug === slug) ?? null;
}

export function mcpChallenge(env: Env, slug: string, error?: { code: string; description: string; scope?: boolean }): HeadersInit {
  const metadata = `${issuerUrl(env)}/.well-known/oauth-protected-resource/${slug}/mcp`;
  const fields = [`Bearer`, `resource_metadata="${metadata}"`, `scope="${OAUTH_SCOPE}"`];
  if (error) {
    fields.push(`error="${error.code}"`, `error_description="${error.description.replace(/["\\]/g, "")}"`);
  }
  return { "WWW-Authenticate": fields.join(", ") };
}

export function oauthResourceServer(
  env: Env,
  slug: string,
  handler: { fetch: (request: Request, env: Env, ctx: ExecutionContext & { props: AuthProps; auth: { clientId?: string; scope: string[] } }) => Promise<Response> | Response },
): OAuthResourceServer<Env, AuthProps> {
  return new OAuthResourceServer<Env, AuthProps>({
    resourceMetadata: {
      resource: resourceForSlug(env, slug),
      authorization_servers: [issuerUrl(env)],
      bearer_methods_supported: ["header"],
    },
    requiredScopes: [OAUTH_SCOPE],
    validateToken: () => (resource, token) => validateGatewayToken(env, resource, token),
    handler,
  });
}

export function tokenRevocationRequired(error: unknown): boolean {
  return error instanceof OAuthError && (error.code === "invalid_grant" || error.code === "invalid_token");
}
