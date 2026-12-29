#!/usr/bin/env bash
# Renders worker/wrangler.deploy.toml from wrangler.toml for deployment:
#   - injects the D1 database id (config, not code: GitHub environment variable D1_DATABASE_ID)
#   - injects the optional GTM container id into [vars] (GitHub environment variable GTM_CONTAINER_ID)
#   - adds the Worker routes (kept out of wrangler.toml because `wrangler dev` rewrites the
#     Host header to the first route's host, which breaks host-based routing locally)
set -euo pipefail
cd "$(dirname "$0")/../worker"
: "${D1_DATABASE_ID:?D1_DATABASE_ID is not set (GitHub environment variable, or run scripts/setup.sh)}"
[[ "$D1_DATABASE_ID" =~ ^[0-9a-f-]{36}$ ]] || { echo "D1_DATABASE_ID does not look like a UUID" >&2; exit 1; }
ZONE="${ROOT_DOMAIN_ZONE:-omee.io}"
[[ "$ZONE" =~ ^[a-z0-9.-]+$ ]] || { echo "bad ROOT_DOMAIN_ZONE" >&2; exit 1; }
# Optional Google Tag Manager container id (GitHub environment variable GTM_CONTAINER_ID). Unset = no analytics. Never committed.
GTM_LINE=""
if [ -n "${GTM_CONTAINER_ID:-}" ]; then
  [[ "$GTM_CONTAINER_ID" =~ ^GTM-[A-Z0-9]{4,12}$ ]] || { echo "GTM_CONTAINER_ID is not a valid GTM-XXXXXXX container id" >&2; exit 1; }
  GTM_LINE="GTM_CONTAINER_ID = \"$GTM_CONTAINER_ID\""
fi
# Self-hosting: point [vars] at your domain. omee.io keeps wrangler.toml as it is.
VARS=()
if [ "$ZONE" != "omee.io" ]; then
  FROM="${EMAIL_FROM:-omee <login@$ZONE>}"
  [[ "$FROM" =~ ^[A-Za-z0-9\ ._@+\<\>-]+$ ]] || { echo "EMAIL_FROM has unsupported characters" >&2; exit 1; }
  VARS=(-e "s/^ROOT_DOMAIN = .*/ROOT_DOMAIN = \"$ZONE\"/" -e "s/^EMAIL_FROM = .*/EMAIL_FROM = \"$FROM\"/" -e 's/^ORIGIN_PASSTHROUGH = .*/ORIGIN_PASSTHROUGH = ""/')
fi
{
  # top-level keys must come before any [table], so the routes are prepended
  printf 'routes = [\n  { pattern = "%s/*", zone_name = "%s" },\n  { pattern = "*.%s/*", zone_name = "%s" },\n]\n\n' "$ZONE" "$ZONE" "$ZONE" "$ZONE"
  # the [vars] table is the first table in wrangler.toml, so the id is added right after its header
  sed -e "s/00000000-0000-0000-0000-000000000000/${D1_DATABASE_ID}/" ${VARS[@]+"${VARS[@]}"} ${GTM_LINE:+-e "/^\[vars\]\$/a ${GTM_LINE}"} wrangler.toml
} > wrangler.deploy.toml
echo "rendered worker/wrangler.deploy.toml"
