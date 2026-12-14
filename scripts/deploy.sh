#!/usr/bin/env bash
set -euo pipefail

# Required:
#   PUBLIC_BASE_URL=https://mcp.example.com
#   ALLOWED_UPSTREAM_HOSTS=coolify.example.com,homeassistant.example.com
#   D1_ID=<real D1 UUID>
#   KV_ID=<real KV namespace ID>
#   SECRETS_FILE=/secure/path/secrets.env
#     CREDENTIAL_MASTER_KEY=<base64 32 bytes>
#     ADMIN_SESSION_SECRET=<48+ random bytes hex>
#     SETUP_TOKEN=<high-entropy one-time setup token> (optional; requires ENABLE_SETUP_TOKEN=true at build time)
#     ADMIN_PASSWORD=<strong password> (or configure Cloudflare Access instead)
#
# Optional: ADMIN_EMAILS, ACCESS_TEAM_DOMAIN, ACCESS_AUD.
# The script never prints secret values.

: "${PUBLIC_BASE_URL:?Set PUBLIC_BASE_URL to the canonical HTTPS origin}"
: "${ALLOWED_UPSTREAM_HOSTS:?Set ALLOWED_UPSTREAM_HOSTS}"
: "${D1_ID:?Create D1 and set D1_ID}"
: "${KV_ID:?Create KV and set KV_ID}"
: "${SECRETS_FILE:?Set SECRETS_FILE to a trusted local secrets file}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export PUBLIC_BASE_URL ALLOWED_UPSTREAM_HOSTS ADMIN_EMAILS="${ADMIN_EMAILS:-}" \
  ACCESS_TEAM_DOMAIN="${ACCESS_TEAM_DOMAIN:-}" ACCESS_AUD="${ACCESS_AUD:-}"

if ! [[ "$D1_ID" =~ ^[0-9a-f-]{32,36}$ ]]; then echo "D1_ID does not look like a UUID" >&2; exit 1; fi
if ! [[ "$KV_ID" =~ ^[0-9a-f]{32,64}$ ]]; then echo "KV_ID is invalid" >&2; exit 1; fi
export D1_ID KV_ID

npx cf d1 migrations apply "$D1_ID" --remote
pnpm build
npx cf deploy --secrets-file "$SECRETS_FILE"

echo "Deployed. Verify: curl -fsS ${PUBLIC_BASE_URL}/health"
echo "Then configure the custom domain and Cloudflare Access policies described in README.md."
