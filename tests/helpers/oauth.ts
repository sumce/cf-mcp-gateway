import crypto from "node:crypto";

export const TEST_ORIGIN = "http://localhost:8787";
export const REDIRECT_URI = "http://127.0.0.1:8765/callback";

export interface OAuthTokens {
  access_token: string;
  refresh_token: string;
  clientId: string;
  grantId: string;
}

export async function authorizeAndExchange(
  fetchFn: typeof fetch,
  options: { cookie: string; resource: string; clientName?: string; origin?: string },
): Promise<OAuthTokens> {
  const origin = options.origin || TEST_ORIGIN;
  const registration = await fetchFn(`${origin}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: options.clientName || "Vitest MCP Client",
      redirect_uris: [REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  expectStatus(registration, 201);
  const client = await registration.json() as { client_id: string };
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(12).toString("hex");
  const url = new URL(`${origin}/authorize`);
  Object.entries({
    response_type: "code", client_id: client.client_id, redirect_uri: REDIRECT_URI, state,
    code_challenge: challenge, code_challenge_method: "S256", scope: "mcp:access", resource: options.resource,
  }).forEach(([key, value]) => url.searchParams.set(key, value));

  const consentPage = await fetchFn(url, { headers: { Cookie: options.cookie }, redirect: "manual" });
  expectStatus(consentPage, 200);
  const html = await consentPage.text();
  const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1];
  if (!handle) throw new Error(`No consent handle: ${html.slice(0, 300)}`);
  const consentCookie = consentPage.headers.get("set-cookie")?.split(";")[0] || "";
  const approval = await fetchFn(`${origin}/authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: `${options.cookie}; ${consentCookie}` },
    body: new URLSearchParams({ handle, decision: "approve", scope: "mcp:access" }),
    redirect: "manual",
  });
  expectStatus(approval, 302);
  const location = approval.headers.get("location");
  if (!location) throw new Error("Missing redirect location");
  const code = new URL(location).searchParams.get("code");
  if (!code) throw new Error("Missing authorization code");
  const grantId = code.split(":")[1]!;
  const tokenResponse = await fetchFn(`${origin}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI,
      client_id: client.client_id, code_verifier: verifier, resource: options.resource,
    }),
  });
  expectStatus(tokenResponse, 200);
  const tokens = await tokenResponse.json() as { access_token: string; refresh_token: string };
  return { ...tokens, clientId: client.client_id, grantId };
}

export async function refreshToken(fetchFn: typeof fetch, tokens: OAuthTokens, resource: string): Promise<Response> {
  return fetchFn(`${TEST_ORIGIN}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token", refresh_token: tokens.refresh_token,
      client_id: tokens.clientId, resource,
    }),
  });
}

function expectStatus(response: Response, expected: number): void {
  if (response.status !== expected) {
    throw new Error(`Expected ${expected}, got ${response.status}: ${response.url}`);
  }
}
