#!/usr/bin/env bash
# Pushes deployment credentials and config into a GitHub *environment*, so nothing lives in the repo.
#   secrets:   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, SESSION_SECRET (generated once), EMAIL_API_KEY (if set),
#              GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (if both set)
#   variables: D1_DATABASE_ID, ADMIN_EMAIL, ADMIN_LOGINS, GTM_CONTAINER_ID (if set)
# Values are read from the environment or the gitignored ./.dev.vars and worker/.dev.vars (root wins) and are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="${GH_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
ENVIRONMENT="${GH_ENVIRONMENT:-Production}"
# worker/.dev.vars first so the root file wins on conflict. Neither file is ever echoed.
for f in worker/.dev.vars .dev.vars; do
  if [ -f "$f" ]; then set -a; . "./$f"; set +a; fi
done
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
if [ -n "${GOOGLE_CLIENT_ID:-}" ] && [ -n "${GOOGLE_CLIENT_SECRET:-}" ]; then
  put_secret GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID"
  put_secret GOOGLE_CLIENT_SECRET "$GOOGLE_CLIENT_SECRET"
fi

for name in ROOT_DOMAIN_ZONE EMAIL_FROM; do
  if [ -n "${!name:-}" ]; then
    gh variable set "$name" --env "$ENVIRONMENT" --repo "$REPO" --body "${!name}" >/dev/null && echo "variable $name -> $ENVIRONMENT"
  fi
done
if [ -n "${ADMIN_EMAIL:-}" ]; then
  gh variable set ADMIN_EMAIL --env "$ENVIRONMENT" --repo "$REPO" --body "$ADMIN_EMAIL" >/dev/null && echo "variable ADMIN_EMAIL -> $ENVIRONMENT"
fi
if [ -n "${ADMIN_LOGINS:-}" ]; then
  gh variable set ADMIN_LOGINS --env "$ENVIRONMENT" --repo "$REPO" --body "$ADMIN_LOGINS" >/dev/null && echo "variable ADMIN_LOGINS -> $ENVIRONMENT"
fi
if [ -n "${GTM_CONTAINER_ID:-}" ]; then
  gh variable set GTM_CONTAINER_ID --env "$ENVIRONMENT" --repo "$REPO" --body "$GTM_CONTAINER_ID" >/dev/null && echo "variable GTM_CONTAINER_ID -> $ENVIRONMENT"
fi

if [ -n "${D1_DATABASE_ID:-}" ]; then
  gh variable set D1_DATABASE_ID --env "$ENVIRONMENT" --repo "$REPO" --body "$D1_DATABASE_ID" >/dev/null && echo "variable D1_DATABASE_ID -> $ENVIRONMENT"
else
  echo "D1_DATABASE_ID not in env; run scripts/setup.sh first (it exports it), e.g.:  D1_DATABASE_ID=<uuid> $0"
fi
