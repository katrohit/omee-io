#!/usr/bin/env bash
# One-time (idempotent) Cloudflare setup for omee:
#   D1 database `omee`, R2 bucket `omee-sites`, remote migrations, wildcard DNS, local dev vars.
# Credentials come from the environment, or from the gitignored ./.dev.vars. Nothing secret is printed.
#   scripts/setup.sh              # everything
#   scripts/setup.sh --local-only # just worker/.dev.vars
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT_DOMAIN="${ROOT_DOMAIN_ZONE:-omee.io}"

# ---- local dev vars (worker/.dev.vars is gitignored) -------------------------------------
if [ ! -f worker/.dev.vars ]; then
  umask 077
  {
    echo "ROOT_DOMAIN=localhost:8787"
    echo "SESSION_SECRET=$(openssl rand -base64 32)"
  } > worker/.dev.vars
  echo "wrote worker/.dev.vars (local ROOT_DOMAIN + a random SESSION_SECRET)"
else
  echo "worker/.dev.vars already exists, leaving it alone"
fi
[ "${1:-}" = "--local-only" ] && exit 0

# ---- credentials -------------------------------------------------------------------------
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] && [ -f .dev.vars ]; then
  set -a; . ./.dev.vars; set +a
fi
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN (or put it in ./.dev.vars)}"
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID (or put it in ./.dev.vars)}"
export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
API="https://api.cloudflare.com/client/v4"
cf() { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "content-type: application/json" "$@"; }
wr() { (cd worker && npx --no-install wrangler "$@"); }

# ---- D1 ----------------------------------------------------------------------------------
d1_id() { cf "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database?name=omee" | jq -r '.result[]? | select(.name=="omee") | .uuid' | head -1; }
D1_DATABASE_ID="$(d1_id)"
if [ -z "$D1_DATABASE_ID" ]; then
  echo "creating D1 database omee"
  cf -X POST "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/d1/database" --data '{"name":"omee"}' | jq -e '.success' >/dev/null
  D1_DATABASE_ID="$(d1_id)"
fi
echo "D1 database omee: $D1_DATABASE_ID"
export D1_DATABASE_ID

# ---- R2 ----------------------------------------------------------------------------------
R2_OK=1
r2=$(cf "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets")
if [ "$(echo "$r2" | jq -r '.success')" != "true" ]; then
  R2_OK=0
  echo "R2 is NOT available: $(echo "$r2" | jq -r '.errors[0].message')"
  echo "  -> enable R2 once in the Cloudflare dashboard (R2 Object Storage), then re-run this script."
elif [ "$(echo "$r2" | jq -r '[.result.buckets[]? | select(.name=="omee-sites")] | length')" = "0" ]; then
  echo "creating R2 bucket omee-sites"
  cf -X POST "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets" --data '{"name":"omee-sites"}' | jq -e '.success' >/dev/null
else
  echo "R2 bucket omee-sites exists"
fi

# ---- remote migrations -------------------------------------------------------------------
scripts/render-config.sh
wr d1 migrations apply omee --remote --config wrangler.deploy.toml

# ---- root DNS (the zone/* route needs a proxied record; an existing one is left alone) ----
zone_id=$(cf "$API/zones?name=$ROOT_DOMAIN" | jq -r '.result[0].id // empty')
if [ -n "$zone_id" ]; then
  apex=$(cf "$API/zones/$zone_id/dns_records?name=$ROOT_DOMAIN&per_page=100" | jq -r '[.result[] | select(.type=="A" or .type=="AAAA" or .type=="CNAME")] | length')
  if [ "$apex" = "0" ]; then
    echo "adding proxied record $ROOT_DOMAIN"
    cf -X POST "$API/zones/$zone_id/dns_records" \
      --data "{\"type\":\"AAAA\",\"name\":\"$ROOT_DOMAIN\",\"content\":\"100::\",\"proxied\":true,\"comment\":\"omee: Worker routes intercept this\"}" | jq -e '.success' >/dev/null
  fi
fi

# ---- wildcard DNS (proxied; the address is a placeholder, the Worker route intercepts) ----
zone=$(cf "$API/zones?name=$ROOT_DOMAIN" | jq -r '.result[0].id // empty')
if [ -z "$zone" ]; then echo "zone $ROOT_DOMAIN not found in this account" >&2; exit 1; fi
have=$(cf "$API/zones/$zone/dns_records?name=*.$ROOT_DOMAIN&per_page=5" | jq -r '.result | length')
if [ "$have" = "0" ]; then
  echo "adding proxied wildcard record *.$ROOT_DOMAIN"
  cf -X POST "$API/zones/$zone/dns_records" \
    --data "{\"type\":\"AAAA\",\"name\":\"*\",\"content\":\"100::\",\"proxied\":true,\"comment\":\"omee: Worker routes intercept this\"}" | jq -e '.success' >/dev/null
else
  echo "wildcard record *.$ROOT_DOMAIN exists"
fi

echo
echo "next: scripts/sync-github-env.sh   # pushes credentials + D1_DATABASE_ID to the GitHub environment"
[ "$R2_OK" = "1" ] || exit 2
