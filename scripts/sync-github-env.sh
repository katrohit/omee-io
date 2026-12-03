#!/usr/bin/env bash
# Pushes deployment credentials and config into a GitHub *environment*, so nothing lives in the repo.
#   secrets:   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, SESSION_SECRET (generated once), EMAIL_API_KEY (if set)
#   variables: D1_DATABASE_ID, ADMIN_EMAIL (if set)
# Values are read from the environment or the gitignored ./.dev.vars and are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="${GH_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
ENVIRONMENT="${GH_ENVIRONMENT:-Production}"
if [ -f .dev.vars ]; then set -a; . ./.dev.vars; set +a; fi
: "${CLOUDFLARE_API_TOKEN:?missing}"; : "${CLOUDFLARE_ACCOUNT_ID:?missing}"

gh api -X PUT "repos/$REPO/environments/$ENVIRONMENT" >/dev/null
put_secret() { printf '%s' "$2" | gh secret set "$1" --env "$ENVIRONMENT" --repo "$REPO" >/dev/null && echo "secret   $1 -> $ENVIRONMENT"; }

put_secret CLOUDFLARE_API_TOKEN "$CLOUDFLARE_API_TOKEN"
put_secret CLOUDFLARE_ACCOUNT_ID "$CLOUDFLARE_ACCOUNT_ID"

# Generate SESSION_SECRET only if the environment doesn't have one (rotating it signs everyone out).
if gh secret list --env "$ENVIRONMENT" --repo "$REPO" | awk '{print $1}' | grep -qx SESSION_SECRET; then
  echo "secret   SESSION_SECRET already set, keeping it"
else
  put_secret SESSION_SECRET "$(openssl rand -base64 32)"
fi
if [ -n "${EMAIL_API_KEY:-}" ]; then put_secret EMAIL_API_KEY "$EMAIL_API_KEY"; fi

if [ -n "${ADMIN_EMAIL:-}" ]; then
  gh variable set ADMIN_EMAIL --env "$ENVIRONMENT" --repo "$REPO" --body "$ADMIN_EMAIL" >/dev/null && echo "variable ADMIN_EMAIL -> $ENVIRONMENT"
fi

if [ -n "${D1_DATABASE_ID:-}" ]; then
  gh variable set D1_DATABASE_ID --env "$ENVIRONMENT" --repo "$REPO" --body "$D1_DATABASE_ID" >/dev/null && echo "variable D1_DATABASE_ID -> $ENVIRONMENT"
else
  echo "D1_DATABASE_ID not in env; run scripts/setup.sh first (it exports it), e.g.:  D1_DATABASE_ID=<uuid> $0"
fi
