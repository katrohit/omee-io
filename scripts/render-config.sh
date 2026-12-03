#!/usr/bin/env bash
# Renders worker/wrangler.deploy.toml from wrangler.toml for deployment:
#   - injects the D1 database id (config, not code: GitHub environment variable D1_DATABASE_ID)
#   - adds the Worker routes (kept out of wrangler.toml because `wrangler dev` rewrites the
#     Host header to the first route's host, which breaks host-based routing locally)
set -euo pipefail
cd "$(dirname "$0")/../worker"
: "${D1_DATABASE_ID:?D1_DATABASE_ID is not set (GitHub environment variable, or run scripts/setup.sh)}"
[[ "$D1_DATABASE_ID" =~ ^[0-9a-f-]{36}$ ]] || { echo "D1_DATABASE_ID does not look like a UUID" >&2; exit 1; }
ZONE="${ROOT_DOMAIN_ZONE:-omee.io}"
[[ "$ZONE" =~ ^[a-z0-9.-]+$ ]] || { echo "bad ROOT_DOMAIN_ZONE" >&2; exit 1; }
{
  # top-level keys must come before any [table], so the routes are prepended
  printf 'routes = [\n  { pattern = "%s/*", zone_name = "%s" },\n  { pattern = "*.%s/*", zone_name = "%s" },\n]\n\n' "$ZONE" "$ZONE" "$ZONE" "$ZONE"
  sed "s/00000000-0000-0000-0000-000000000000/${D1_DATABASE_ID}/" wrangler.toml
} > wrangler.deploy.toml
echo "rendered worker/wrangler.deploy.toml"
