#!/usr/bin/env bash
# Deploy omee to your own Cloudflare account, on a domain whose zone is already in that account:
#   export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
#   export EMAIL_API_KEY=...            # Resend key; without it nobody receives sign-in emails
#   scripts/deploy.sh example.com
# Safe to re-run. See docs/self-hosting.md. No secret is printed.
set -euo pipefail
cd "$(dirname "$0")/.."
DOMAIN="${1:-}"
[[ "$DOMAIN" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo "usage: scripts/deploy.sh yourdomain.com" >&2; exit 1; }
export ROOT_DOMAIN_ZONE="$DOMAIN"
for tool in node npm npx jq curl openssl; do
  command -v "$tool" >/dev/null || { echo "missing: $tool" >&2; exit 1; }
done
: "${CLOUDFLARE_API_TOKEN:?export CLOUDFLARE_API_TOKEN}" "${CLOUDFLARE_ACCOUNT_ID:?export CLOUDFLARE_ACCOUNT_ID}"
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

npm ci
scripts/setup.sh        # D1, R2, DNS, migrations, worker/wrangler.deploy.toml
npm run build:cli

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
umask 077

# Create SESSION_SECRET once: replacing it would sign everyone out.
if existing=$(cd worker && npx --no-install wrangler secret list --config wrangler.deploy.toml 2>&1); then :
elif grep -qE '10007|does not exist|not found' <<<"$existing"; then existing=""
else echo "could not list the Worker's secrets:" >&2; echo "$existing" >&2; exit 1
fi
session=""
grep -q '"SESSION_SECRET"' <<<"$existing" || session=$(openssl rand -base64 32)

SESSION="$session" jq -n '{SESSION_SECRET: env.SESSION, EMAIL_API_KEY: env.EMAIL_API_KEY,
    GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET}
  | with_entries(select(.value != null and .value != ""))' > "$tmp/secrets.json"

vars=()
[ -n "${ADMIN_EMAIL:-}" ] && vars+=(--var "ADMIN_EMAIL:$ADMIN_EMAIL")
[ -n "${ADMIN_LOGINS:-}" ] && vars+=(--var "ADMIN_LOGINS:$ADMIN_LOGINS")
(cd worker && npx --no-install wrangler deploy --config wrangler.deploy.toml --secrets-file "$tmp/secrets.json" ${vars[@]+"${vars[@]}"})

echo
echo "deployed: https://$DOMAIN  (a new certificate or DNS record can take a few minutes)"
