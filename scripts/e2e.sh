#!/usr/bin/env bash
# End to end against a local `wrangler dev`: CLI login, publish examples/rsvp, restrict to one email,
# sign in via the magic link (curl cookie jar), submit an RSVP, see it live over a websocket,
# and confirm an un-invited email cannot get in.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-8787}"
TMP="$(mktemp -d)"
export OMEE_HOME="$TMP/omee-home"
export OMEE_API="http://api.localhost:$PORT"
JAR="$TMP/jar"; : > "$JAR"
LOG="$TMP/wrangler.log"
WPID=""
# wrangler spawns workerd as a grandchild, so run it in its own session and kill the whole group;
# killing only the direct child leaves orphaned workerd processes burning CPU.
cleanup() {
  # the real group id is written from inside the new session ($! can be a forked-away parent)
  local g; g="$(cat "$TMP/pgid" 2>/dev/null || true)"
  if [ -n "$g" ]; then
    kill -TERM -- "-$g" 2>/dev/null || true; sleep 1; kill -KILL -- "-$g" 2>/dev/null || true
  fi
  [ -n "$WPID" ] && kill -KILL "$WPID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

pass() { printf '  ok   %s\n' "$1"; }
die()  { printf '  FAIL %s\n' "$1" >&2; echo "--- wrangler log tail:" >&2; tail -20 "$LOG" >&2 || true; exit 1; }
# curl that resolves *.localhost to loopback regardless of the resolver
c() { curl -sS --connect-to "::127.0.0.1:$PORT" "$@"; }

echo "building cli"; npm run -s build:cli >/dev/null
OMEE="node $ROOT/cli/dist/index.js"

echo "starting wrangler dev on :$PORT"
setsid bash -c '
  echo $$ > "$1/pgid"
  cd worker
  # Local D1/R2/DO state lives in $TMP, so the run is hermetic. Secrets are generated per run.
  npx --no-install wrangler d1 migrations apply omee --local --persist-to "$1/state" >/dev/null 2>&1
  exec npx --no-install wrangler dev --local --port "$2" --persist-to "$1/state" \
    --var "ROOT_DOMAIN:localhost:$2" --var "SESSION_SECRET:$(openssl rand -base64 32)"
' _ "$TMP" "$PORT" > "$LOG" 2>&1 &
WPID=$!
for i in $(seq 1 90); do
  c -o /dev/null "http://localhost:$PORT/" 2>/dev/null && break
  kill -0 "$WPID" 2>/dev/null || die "wrangler exited early"
  sleep 1
done
c -o /dev/null "http://localhost:$PORT/" || die "wrangler did not become ready"
pass "worker is up"

OWNER="owner-$RANDOM@example.com"; GUEST="guest-$RANDOM@example.com"; STRANGER="stranger-$RANDOM@example.com"

# 1. CLI login. Local dev returns the code in the JSON so no mail is needed.
CODE=$(c -X POST "$OMEE_API/v1/auth/request-code" -H 'content-type: application/json' -d "{\"email\":\"$OWNER\"}" | jq -r .code)
[[ "$CODE" =~ ^[0-9]{6}$ ]] || die "no dev code returned"
$OMEE login "$OWNER" --code "$CODE" | tail -1 | grep -q "email=$OWNER" || die "login"
[ "$(stat -c %a "$OMEE_HOME/credentials")" = "600" ] || die "credentials are not chmod 600"
$OMEE whoami | tail -1 | grep -q "email=$OWNER" || die "whoami"
pass "cli login (credentials chmod 600)"

# 2. Publish the example
cp -r examples/rsvp "$TMP/rsvp"
OUT=$($OMEE publish "$TMP/rsvp")
URL=$(echo "$OUT" | sed -n 's/^url=//p'); SLUG=$(echo "$URL" | sed -E 's#https?://([^.]+)\..*#\1#')
[ -n "$SLUG" ] || die "publish gave no url: $OUT"
SITE="http://$SLUG.localhost:$PORT"
[ "$(c -o /dev/null -w '%{http_code}' "$SITE/")" = "200" ] || die "site not served"
c "$SITE/" | grep -q "<title>RSVP</title>" || die "wrong page content"
$OMEE publish "$TMP/rsvp" | grep -q "no changes" || die "republish should be a no-op"
[ -f "$TMP/rsvp/.omee/state.json" ] || die "state.json not written"
pass "published $SLUG and republish is a no-op"

# 3. Restrict to one invited email
$OMEE access set "$SLUG" --mode restricted --emails "$GUEST" | tail -1 | grep -q "mode=restricted emails=1" || die "access set"
CODE_STATUS=$(c -o "$TMP/anon.body" -w '%{http_code}' "$SITE/")
[ "$CODE_STATUS" = "302" ] && [ ! -s "$TMP/anon.body" ] || die "anonymous should get an empty 302, got $CODE_STATUS"
[ "$(c -o /dev/null -w '%{http_code}' "$SITE/.omee/data/entries")" = "403" ] || die "anonymous data read should be 403"
pass "restricted: anonymous gets 302 with no body, data is 403"

# 4. Sign in through the magic link
signin() { # $1 email, $2 jar -> prints "" on success, "nolink" when no link is issued
  local j link tok loc
  j=$(c -X POST "http://auth.localhost:$PORT/access" -H 'accept: application/json' \
        --data-urlencode "slug=$SLUG" --data-urlencode "email=$1" --data-urlencode "return=$SITE/")
  link=$(echo "$j" | jq -r '.link // empty'); [ -n "$link" ] || { echo nolink; return; }
  tok=${link#*token=}
  loc=$(c -D - -o /dev/null -X POST "http://auth.localhost:$PORT/verify" --data-urlencode "token=$tok" | tr -d '\r' | sed -n 's/^[Ll]ocation: //p')
  c -o /dev/null -c "$2" "$loc"
}
[ -z "$(signin "$GUEST" "$JAR")" ] || die "guest could not sign in"
grep -q omee_s "$JAR" || die "no session cookie in jar"
[ "$(c -o /dev/null -w '%{http_code}' -b "$JAR" "$SITE/")" = "200" ] || die "guest should see the page"
c -b "$JAR" "$SITE/.omee/me" | jq -e --arg g "$GUEST" '.email==$g and .level=="viewer"' >/dev/null || die "/.omee/me"
pass "invited email signs in via magic link"

# 5. Submit an RSVP and see it over a websocket
post() { c -b "$JAR" -X POST "$SITE/.omee/data/entries" -H "origin: $SITE" -H 'content-type: application/json' -d "{\"data\":{\"name\":\"$1\",\"attending\":true}}" -w '\n%{http_code}'; }
R=$(post "Ada"); [ "$(echo "$R" | tail -1)" = "201" ] || die "RSVP failed: $R"
COOKIE="$(awk '$6=="omee_s"{print $6"="$7}' "$JAR")"
READY="$TMP/ws-ready"
node scripts/e2e-ws.mjs "ws://$SLUG.localhost:$PORT/.omee/ws" "$SITE" "$COOKIE" entries 1 "$READY" > "$TMP/ws.out" 2>&1 &
WS=$!
for i in $(seq 1 100); do [ -f "$READY" ] && break; kill -0 $WS 2>/dev/null || break; sleep 0.1; done
[ -f "$READY" ] || { cat "$TMP/ws.out"; die "websocket never received a snapshot"; }
R=$(post "Grace"); [ "$(echo "$R" | tail -1)" = "201" ] || die "second RSVP failed"
wait $WS || { cat "$TMP/ws.out"; die "websocket did not receive the live change"; }
grep -q "name=Grace" "$TMP/ws.out" || { cat "$TMP/ws.out"; die "wrong live change"; }
pass "RSVP written and received live over a websocket ($(tail -1 "$TMP/ws.out" | cut -c1-60))"

# 6. CLI reads the same data
$OMEE data list "$SLUG" entries | tail -1 | grep -q "^count=2" || die "cli data list should see 2 entries"
pass "cli reads the same data"

# 7. A cross-origin write and an un-invited email are both refused
[ "$(c -b "$JAR" -o /dev/null -w '%{http_code}' -X POST "$SITE/.omee/data/entries" -H 'origin: http://evil.example' -H 'content-type: application/json' -d '{"data":{"name":"x"}}')" = "403" ] || die "cross-origin write must be 403"
[ "$(signin "$STRANGER" "$TMP/jar2")" = "nolink" ] || die "an un-invited email got a link"
[ "$(c -o /dev/null -w '%{http_code}' "$SITE/")" = "302" ] || die "still anonymous after stranger attempt"
pass "cross-origin write is 403 and an un-invited email cannot get in"

# 8. Removing the guest signs them out immediately
$OMEE access set "$SLUG" --mode restricted --emails "$STRANGER" >/dev/null
[ "$(c -o /dev/null -w '%{http_code}' -b "$JAR" "$SITE/")" = "302" ] || die "removed guest's cookie should stop working"
pass "removing an email signs that viewer out immediately"

echo "e2e: all checks passed"
