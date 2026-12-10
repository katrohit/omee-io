#!/usr/bin/env bash
# End to end against a local `wrangler dev`: CLI login, publish examples/rsvp, restrict to one email,
# sign in via the magic link (curl cookie jar), submit an RSVP, see it live over a websocket,
# and confirm an un-invited email cannot get in. Phase 2 then drives the dashboard, the mock Google gate
# and device login (SPEC-2 §14 test 24).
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
    --var "ROOT_DOMAIN:localhost:$2" --var "GOOGLE_MOCK:1" --var "SESSION_SECRET:$(openssl rand -base64 32)"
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
c "$SITE/" | grep "<title>RSVP</title>" >/dev/null || die "wrong page content"
$OMEE publish "$TMP/rsvp" | grep -q "no changes" || die "republish should be a no-op"
[ -f "$TMP/rsvp/.omee/state.json" ] || die "state.json not written"
pass "published $SLUG and republish is a no-op"

# 2b. "Built with omee" badge: on by default, hidden and shown again from the CLI with no republish
c "$SITE/" | grep 'id="omee-badge"' >/dev/null || die "badge missing by default"
$OMEE badge "$SLUG" off | tail -1 | grep -q "badge=off" || die "badge off"
c "$SITE/" | grep 'id="omee-badge"' >/dev/null && die "badge still shown after off"
$OMEE badge "$SLUG" on | tail -1 | grep -q "badge=on" || die "badge on"
c "$SITE/" | grep 'id="omee-badge"' >/dev/null || die "badge not shown after on"
pass "badge on by default; omee badge off/on takes effect without republish"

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


# ===================================================================================================
# Phase 2 (SPEC-2 §14 test 24): dashboard login, create site, create key, publish with it, restrict,
# sign in through the mock Google gate, RSVP, edit a document in the dashboard, device login.
# ===================================================================================================
ROOTURL="http://localhost:$PORT"
AUTH="http://auth.localhost:$PORT"
D_OWNER="dash-$RANDOM@example.com"; D_GUEST="dguest-$RANDOM@example.com"; D_STRANGER="dstranger-$RANDOM@example.com"
DJAR="$TMP/djar"; : > "$DJAR"
# the CSRF token of the form that posts to path $1, read from an HTML page on stdin
csrf_for() { tr '\n' ' ' | grep -o "action=\"$1\"[^>]*><input type=\"hidden\" name=\"csrf\" value=\"[^\"]*\"" | head -1 | sed 's/.*value="//;s/"$//'; }
loc_of() { tr -d '\r' | sed -n 's/^[Ll]ocation: //p' | head -1; }

# 9. sign in to the dashboard with an emailed link (local dev returns the link in JSON)
LINK=$(c -X POST "$ROOTURL/login" -H 'accept: application/json' -H "origin: $ROOTURL" --data-urlencode "email=$D_OWNER" | jq -r '.link // empty')
[ -n "$LINK" ] || die "dashboard login gave no link"
LOC=$(c -D - -o /dev/null -X POST "$AUTH/verify" --data-urlencode "token=${LINK#*token=}" | loc_of)
case "$LOC" in "$ROOTURL/session?t="*) ;; *) die "verify should redirect to the dashboard session, got ${LOC%%\?*}" ;; esac
c -o /dev/null -c "$DJAR" "$LOC"
grep -q omee_a "$DJAR" || die "no account cookie in jar"
[ "$(c -o /dev/null -w '%{http_code}' "$ROOTURL/sites")" = "302" ] || die "/sites must redirect when signed out"
[ "$(c -o /dev/null -w '%{http_code}' -b "$DJAR" "$ROOTURL/sites")" = "200" ] || die "/sites should load when signed in"
pass "dashboard sign-in by email link"

# 10. create a site in the dashboard (CSRF-protected form POST)
TOK=$(c -b "$DJAR" "$ROOTURL/sites" | csrf_for /sites); [ -n "$TOK" ] || die "no csrf token on /sites"
DSLUG="dash-$RANDOM"
[ "$(c -b "$DJAR" -o /dev/null -w '%{http_code}' -X POST "$ROOTURL/sites" -H "origin: $ROOTURL" --data-urlencode "slug=$DSLUG")" = "403" ] || die "POST without csrf must be 403"
[ "$(c -b "$DJAR" -o /dev/null -w '%{http_code}' -X POST "$ROOTURL/sites" -H "origin: http://evil.example" --data-urlencode "csrf=$TOK" --data-urlencode "slug=$DSLUG")" = "403" ] || die "foreign Origin must be 403"
[ "$(c -b "$DJAR" -o /dev/null -w '%{http_code}' -X POST "$ROOTURL/sites" -H "origin: $ROOTURL" --data-urlencode "csrf=$TOK" --data-urlencode "slug=$DSLUG")" = "303" ] || die "create site should redirect"
c -b "$DJAR" "$ROOTURL/sites" | grep "$DSLUG" >/dev/null || die "new site not listed"
pass "site created in the dashboard; missing token and foreign Origin are 403"

# 11. create an API key in the dashboard; it is shown once
TOK=$(c -b "$DJAR" "$ROOTURL/keys" | csrf_for /keys); [ -n "$TOK" ] || die "no csrf token on /keys"
KEY=$(c -b "$DJAR" -X POST "$ROOTURL/keys" -H "origin: $ROOTURL" --data-urlencode "csrf=$TOK" --data-urlencode "label=e2e" | grep -o 'omee_[A-Za-z0-9_-]\{20,\}' | head -1)
[ -n "$KEY" ] || die "no key shown"
if c -b "$DJAR" "$ROOTURL/keys" | grep "$KEY" >/dev/null; then die "key shown again on reload"; fi
mkdir -p "$TMP/home2"; printf '%s\n' "$KEY" > "$TMP/home2/credentials"; chmod 600 "$TMP/home2/credentials"
OMEE2="env OMEE_HOME=$TMP/home2 node $ROOT/cli/dist/index.js"
$OMEE2 whoami | tail -1 | grep -q "email=$D_OWNER" || die "dashboard key does not authenticate"
# OMEE_API_KEY alone is enough (empty OMEE_HOME, no credentials file), and it beats a stale credentials file
mkdir -p "$TMP/home-env"
env OMEE_HOME="$TMP/home-env" OMEE_API_KEY="$KEY" node "$ROOT/cli/dist/index.js" whoami | tail -1 | grep -q "email=$D_OWNER" || die "OMEE_API_KEY does not authenticate"
[ ! -e "$TMP/home-env/credentials" ] || die "OMEE_API_KEY run wrote a credentials file"
env OMEE_HOME="$TMP/home2" OMEE_API_KEY="omee_invalidinvalidinvalidinvalid" node "$ROOT/cli/dist/index.js" whoami >/dev/null 2>&1 && die "OMEE_API_KEY should take precedence over credentials"
pass "API key created in the dashboard, shown once, works for the CLI and as OMEE_API_KEY"

# 12. publish into the dashboard-created site, then restrict it to one email
cp -r examples/rsvp "$TMP/rsvp2"
$OMEE2 publish "$TMP/rsvp2" --slug "$DSLUG" | grep -q "^url=" || die "publish with dashboard key"
DSITE="http://$DSLUG.localhost:$PORT"
$OMEE2 access set "$DSLUG" --mode restricted --emails "$D_GUEST" | tail -1 | grep -q "mode=restricted" || die "restrict"
[ "$(c -o /dev/null -w '%{http_code}' "$DSITE/")" = "302" ] || die "restricted site should redirect anonymous"
$OMEE2 access get "$DSLUG" | grep -q "methods=magic,google" || die "default methods should be magic,google"
pass "published with the dashboard key and restricted to one email"

# 13. sign in through the mock Google gate
gsignin() { # $1 email, $2 cookie jar -> prints "ok" on success, "noaccess" on a denied account
  local oj="$TMP/oj-$RANDOM" hdr st nonce ch cb loc
  hdr=$(c -G -D - -o /dev/null -c "$oj" "$AUTH/oauth/google/start" --data-urlencode purpose=site --data-urlencode "slug=$DSLUG" --data-urlencode "return=$DSITE/")
  loc=$(echo "$hdr" | loc_of)
  case "$loc" in "$AUTH/oauth/mock/authorize?"*) ;; *) echo "nostart"; return ;; esac
  st=$(echo "$loc" | sed -n 's/.*[?&]state=\([^&]*\).*/\1/p'); nonce=$(echo "$loc" | sed -n 's/.*[?&]nonce=\([^&]*\).*/\1/p'); ch=$(echo "$loc" | sed -n 's/.*[?&]challenge=\([^&]*\).*/\1/p')
  cb=$(c -D - -o /dev/null -X POST "$AUTH/oauth/mock/authorize" --data-urlencode "state=$st" --data-urlencode "nonce=$nonce" --data-urlencode "challenge=$ch" --data-urlencode "email=$1" --data-urlencode verified=1 | loc_of)
  loc=$(c -D - -o /dev/null -b "$oj" "$cb" | loc_of)
  case "$loc" in "$DSITE/.omee/session?t="*) c -o /dev/null -c "$2" "$loc"; echo ok ;; *) echo noaccess ;; esac
}
GJAR="$TMP/gjar"; : > "$GJAR"
[ "$(gsignin "$D_GUEST" "$GJAR")" = "ok" ] || die "invited email could not sign in with (mock) Google"
c -b "$GJAR" "$DSITE/.omee/me" | jq -e --arg g "$D_GUEST" '.email==$g and .level=="viewer" and .method=="google"' >/dev/null || die "/.omee/me should say method google"
pass "invited email signs in through the Google gate (method=google)"

# 14. RSVP from the page's API, then edit that document in the dashboard and see the change
R=$(c -b "$GJAR" -X POST "$DSITE/.omee/data/entries" -H "origin: $DSITE" -H 'content-type: application/json' -d '{"data":{"name":"Ada","attending":true}}' -w '\n%{http_code}')
[ "$(echo "$R" | tail -1)" = "201" ] || die "RSVP failed: $R"
DOC=$(c -b "$DJAR" "$ROOTURL/sites/$DSLUG/data/entries" | grep -o "href=\"/sites/$DSLUG/data/entries/[^\"]*\"" | head -1 | sed 's/href="//;s/"$//')
[ -n "$DOC" ] || die "document not listed in the dashboard data tab"
PAGE=$(c -b "$DJAR" "$ROOTURL$DOC")
TOK=$(echo "$PAGE" | csrf_for "$DOC"); VER=$(echo "$PAGE" | tr '\n' ' ' | sed -n 's/.*name="version" value="\([0-9]*\)".*/\1/p')
[ -n "$TOK" ] && [ -n "$VER" ] || die "no csrf/version on the document page"
[ "$(c -b "$DJAR" -o /dev/null -w '%{http_code}' -X POST "$ROOTURL$DOC" -H "origin: $ROOTURL" --data-urlencode "csrf=$TOK" --data-urlencode "version=$VER" --data-urlencode 'json={"name":"Ada (edited)","attending":true}')" = "303" ] || die "dashboard document save"
c -b "$GJAR" "$DSITE/.omee/data/entries" | grep "Ada (edited)" >/dev/null || die "edit not visible to the page"
STALE=$(c -b "$DJAR" -o /dev/null -w '%{http_code}' -X POST "$ROOTURL$DOC" -H "origin: $ROOTURL" --data-urlencode "csrf=$TOK" --data-urlencode "version=$VER" --data-urlencode 'json={"name":"stale","attending":true}')
[ "$STALE" = "409" ] || die "stale save should be 409, got $STALE"
c -b "$GJAR" "$DSITE/.omee/data/entries" | grep "stale" >/dev/null && die "stale edit must not be saved"
pass "edited a document in the dashboard; the page sees it; a stale edit is a 409"

# 15. an un-invited Google account sees No access; open-as-owner gives a viewer session
SJAR="$TMP/sjar"; : > "$SJAR"
[ "$(gsignin "$D_STRANGER" "$SJAR")" = "noaccess" ] || die "an un-invited Google account got in"
[ "$(c -o /dev/null -w '%{http_code}' -b "$SJAR" "$DSITE/")" = "302" ] || die "stranger should still be anonymous"
OJAR="$TMP/ojar"; : > "$OJAR"
OLOC=$(c -D - -o /dev/null -b "$DJAR" "$ROOTURL/sites/$DSLUG/open" | loc_of)
c -o /dev/null -c "$OJAR" "$OLOC"
c -b "$OJAR" "$DSITE/.omee/me" | jq -e --arg o "$D_OWNER" '.email==$o and .level=="owner" and .method=="account"' >/dev/null || die "open-as-owner session"
pass "un-invited Google account is denied; open-as-owner works (method=account)"

# 16. CLI-style device login completed through the mock Google page
DEV=$(c -X POST "$OMEE_API/v1/auth/device" -H 'content-type: application/json' -d '{}')
DC=$(echo "$DEV" | jq -r .deviceCode); UC=$(echo "$DEV" | jq -r .userCode)
[ "$(c -X POST "$OMEE_API/v1/auth/device/poll" -H 'content-type: application/json' -d "{\"deviceCode\":\"$DC\"}" | jq -r .status)" = "pending" ] || die "device should start pending"
DOJ="$TMP/doj"
hdr=$(c -G -D - -o /dev/null -c "$DOJ" "$AUTH/oauth/google/start" --data-urlencode purpose=cli --data-urlencode "device=$UC"); loc=$(echo "$hdr" | loc_of)
st=$(echo "$loc" | sed -n 's/.*[?&]state=\([^&]*\).*/\1/p'); nonce=$(echo "$loc" | sed -n 's/.*[?&]nonce=\([^&]*\).*/\1/p'); ch=$(echo "$loc" | sed -n 's/.*[?&]challenge=\([^&]*\).*/\1/p')
cb=$(c -D - -o /dev/null -X POST "$AUTH/oauth/mock/authorize" --data-urlencode "state=$st" --data-urlencode "nonce=$nonce" --data-urlencode "challenge=$ch" --data-urlencode "email=dev-$RANDOM@example.com" --data-urlencode verified=1 | loc_of)
c -o /dev/null -b "$DOJ" "$cb"
sleep 6 # the poll interval
DK=$(c -X POST "$OMEE_API/v1/auth/device/poll" -H 'content-type: application/json' -d "{\"deviceCode\":\"$DC\"}" | jq -r '.apiKey // empty')
[ -n "$DK" ] || die "device login did not return a key"
[ "$(c -o /dev/null -w '%{http_code}' -H "authorization: Bearer $DK" "$OMEE_API/v1/whoami")" = "200" ] || die "device key should work"
pass "device login completed through the browser flow"

# 17. revoking a key takes effect immediately; logout revokes the session
KID=$($OMEE2 keys list | awk '$2=="e2e"{print $1}' | head -1); [ -n "$KID" ] || die "key not in cli list"
$OMEE2 keys revoke "$KID" >/dev/null || die "revoke"
[ "$(c -o /dev/null -w '%{http_code}' -H "authorization: Bearer $KEY" "$OMEE_API/v1/whoami")" = "403" ] || die "revoked key must fail"
TOK=$(c -b "$DJAR" "$ROOTURL/sites" | csrf_for /logout)
cp "$DJAR" "$TMP/djar-old"
c -b "$DJAR" -o /dev/null -X POST "$ROOTURL/logout" -H "origin: $ROOTURL" --data-urlencode "csrf=$TOK"
[ "$(c -o /dev/null -w '%{http_code}' -b "$TMP/djar-old" "$ROOTURL/sites")" = "302" ] || die "the old dashboard cookie must stop working after logout"
pass "revoked key and logged-out session both stop working immediately"

# 18. curl-only path from llms.txt: brand-new email registers, creates a site, publishes, restricts, no CLI or Node involved
CU="curl-only-$RANDOM@example.com"
CCODE=$(c -X POST "$OMEE_API/v1/auth/request-code" -H 'content-type: application/json' -d "{\"email\":\"$CU\"}" | jq -r .code)
CKEY=$(c -X POST "$OMEE_API/v1/auth/verify-code" -H 'content-type: application/json' -d "{\"email\":\"$CU\",\"code\":\"$CCODE\"}" | jq -r .apiKey)
[[ "$CKEY" == omee_* ]] || die "curl-only sign-in did not return a key"
CSLUG=$(c -X POST "$OMEE_API/v1/sites" -H "Authorization: Bearer $CKEY" -H 'content-type: application/json' -d '{"slug":"curl-only"}' | jq -r .slug)
[ "$CSLUG" = "curl-only" ] || die "curl-only site create"
mkdir -p "$TMP/curlsite"; printf '<h1>hi from curl</h1>' > "$TMP/curlsite/index.html"; F="$TMP/curlsite/index.html"
c -o /dev/null -X PUT "$OMEE_API/v1/sites/curl-only/files/index.html" -H "Authorization: Bearer $CKEY" -H 'content-type: text/html' -H 'x-omee-upload: upload12345' --data-binary @"$F" || die "curl-only put"
SIZE=$(wc -c < "$F" | tr -d ' '); SHA=$(sha256sum "$F" | cut -d' ' -f1)
FIN=$(c -X POST "$OMEE_API/v1/sites/curl-only/finalize" -H "Authorization: Bearer $CKEY" -H 'content-type: application/json' -H 'x-omee-upload: upload12345' \
  -d "{\"files\":[{\"path\":\"index.html\",\"size\":$SIZE,\"contentType\":\"text/html\",\"sha256\":\"$SHA\"}]}")
[ "$(echo "$FIN" | jq -r .unchanged)" = "false" ] || die "curl-only finalize: $FIN"
c "http://curl-only.localhost:$PORT/" | grep "hi from curl" >/dev/null || die "curl-only site is not served"
[ "$(c -X PATCH "$OMEE_API/v1/sites/curl-only/access" -H "Authorization: Bearer $CKEY" -H 'content-type: application/json' -d '{"mode":"restricted","allowedEmails":["a@x.com"],"notify":false}' | jq -r .mode)" = "restricted" ] || die "curl-only access"
pass "curl-only: register, create site, publish, restrict, all with plain REST calls"

# 19. Anonymous publish: no login, three-word slug, claim link, then claimed by signing in and publishing again
ANON_HOME="$TMP/anon-home"; mkdir -p "$TMP/anonsite"; printf '<h1>anon</h1>' > "$TMP/anonsite/index.html"
AOUT=$(OMEE_HOME="$ANON_HOME" $OMEE publish "$TMP/anonsite")
ASLUG=$(echo "$AOUT" | sed -n 's#^url=https\?://\([^.]*\)\..*#\1#p')
[[ "$ASLUG" =~ ^[a-z]+-[a-z]+-[a-z]+$ ]] || die "anonymous publish gave no three-word slug: $AOUT"
echo "$AOUT" | grep -q '^anonymous=true expires=' || die "anonymous publish did not report the expiry"
echo "$AOUT" | grep -q '^claim=.*/claim/omee_anon_' || die "anonymous publish did not print a claim link"
c "http://$ASLUG.localhost:$PORT/" | grep "<h1>anon</h1>" >/dev/null || die "anonymous site is not served"
c "http://$ASLUG.localhost:$PORT/" | grep 'id="omee-badge"' >/dev/null || die "anonymous site should always show the badge"
$OMEE publish "$TMP/anonsite" | grep -q "claimed $ASLUG" || die "logged-in publish should claim the anonymous site"
[ "$(c -H "Authorization: Bearer $(cat "$OMEE_HOME/credentials")" "$OMEE_API/v1/sites/$ASLUG" | jq -r .expiresAt)" = "null" ] || die "claimed site should no longer expire"
pass "anonymous publish: three-word slug, 24h expiry, claim link, badge shown, claimed by signing in"

echo "e2e: all checks passed"
