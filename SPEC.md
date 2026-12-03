# omee: agent-friendly hosting with a tiny backend

Single-shot build spec. Scope for this pass: static hosting, per-app document store with realtime, access rules, magic-link sign-in gate, CLI and agent skill. Build in the order of section 12, run the acceptance tests in section 13, and stop when they pass.

## 1. Goal

An agent (Claude) can, in one command each:
1. publish a folder and get a URL,
2. make that site invite-only by email,
3. read and write app data from the page, with live updates,
4. read and write the same data from the CLI.

Invited viewers sign in with an emailed magic link. No password, no app account, no Google in v1.

Reference behaviour: here.now (static publish, restricted access, Site Data) and Claude artifacts (`db`: collections, docs, where/orderBy/limit, onSnapshot, access levels).

## 2. Non-goals (do not build)

Custom domains, Google sign-in, password-protected sites, anonymous publish, file uploads from the page, per-app server code, billing, teams/workspaces, analytics, search, a web dashboard. Leave clean extension points only where this spec says so.

## 3. Stack and environment

- Cloudflare Workers (TypeScript, `wrangler`), already configured on this devbox. Use `wrangler` as logged in; do not ask for credentials.
- R2: site files. D1: control plane. Durable Objects (SQLite-backed, `new_sqlite_classes`): one per app for data and realtime.
- No framework. Use `hono` for routing, `zod` for validation, `vitest` with `@cloudflare/vitest-pool-workers` for tests. Node 20+ for the CLI.
- Config via env, never hardcoded: `ROOT_DOMAIN` (default `omee.io`; local `localhost:8787`), `AUTH_HOST` (default `auth.${ROOT_DOMAIN}`), `API_HOST` (default `api.${ROOT_DOMAIN}`).
- Secrets (`wrangler secret put`): `SESSION_SECRET` (32+ random bytes, base64), `EMAIL_API_KEY` (optional).
- Local dev: sites at `{slug}.localhost:8787`, auth at `auth.localhost:8787`, api at `api.localhost:8787`. Route by `Host` header. Chrome resolves `*.localhost` natively.

## 4. Repo layout

```
omee/
  SPEC.md
  CLAUDE.md                 # short pointer: read SPEC.md, build order in section 12
  package.json              # workspaces
  worker/
    wrangler.toml
    src/index.ts            # host-based router
    src/sites.ts            # static serving
    src/api.ts              # control-plane API
    src/auth.ts             # magic link, gate, sessions
    src/app-do.ts           # AppDB durable object
    src/rules.ts            # access rules
    src/email.ts            # sender interface
    src/crypto.ts           # HMAC sign/verify, random tokens, hashing
    migrations/0001_init.sql
    test/*.test.ts
  cli/
    src/index.ts            # `omee` binary
  skill/omee/SKILL.md       # agent skill
  scripts/setup.sh          # creates D1, R2, applies migrations
  scripts/e2e.sh            # end-to-end against `wrangler dev`
```

## 5. Hosts and routing

One Worker, routed by `Host`:

| Host | Handles |
|---|---|
| `{slug}.{ROOT_DOMAIN}` | static files, `/.omee/*` page API for that site |
| `AUTH_HOST` | sign-in gate and magic-link callback |
| `API_HOST` | control-plane API (`/v1/*`) for the CLI |
| `ROOT_DOMAIN` | 302 to a placeholder page; not in scope |

Reserved slugs: `api`, `auth`, `www`, `admin`, `app`, `static`, `mail`. Slug rules: `^[a-z][a-z0-9-]{2,40}$`; generated slugs are `adjective-noun-xxxx` style (random 4 chars).

## 6. Data model

### 6.1 D1 (control plane), `migrations/0001_init.sql`

```sql
CREATE TABLE users (
  email TEXT PRIMARY KEY,           -- lowercased
  created_at INTEGER NOT NULL
);
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES users(email),
  key_hash TEXT NOT NULL UNIQUE,    -- sha256 of key; key shown once, prefix "omee_"
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE TABLE sites (
  slug TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL REFERENCES users(email),
  mode TEXT NOT NULL DEFAULT 'public',        -- 'public' | 'restricted'
  allowed_emails TEXT NOT NULL DEFAULT '[]',  -- JSON array, lowercased
  allowed_domains TEXT NOT NULL DEFAULT '[]', -- JSON array
  policy_version INTEGER NOT NULL DEFAULT 1,  -- bump on any access change
  current_version TEXT,                       -- versions.id
  rules_json TEXT NOT NULL DEFAULT '{}',      -- parsed .omee/app.json
  extra_hosts TEXT NOT NULL DEFAULT '[]',     -- reserved for custom domains; unused in v1
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE versions (
  id TEXT PRIMARY KEY,              -- ulid
  slug TEXT NOT NULL REFERENCES sites(slug),
  manifest TEXT NOT NULL,           -- JSON: [{path, size, sha256, contentType}]
  created_at INTEGER NOT NULL,
  finalized_at INTEGER
);
CREATE TABLE magic_links (
  token_hash TEXT PRIMARY KEY,      -- sha256 of token
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,            -- 'site' | 'cli'
  slug TEXT,                        -- for purpose 'site'
  return_url TEXT,                  -- already sanitized by resolveReturn
  expires_at INTEGER NOT NULL,      -- 15 minutes
  used_at INTEGER
);
CREATE TABLE handoff_used (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE rate_events (
  key TEXT NOT NULL,                -- e.g. "ml:email:a@b.com", "ml:ip:1.2.3.4"
  at INTEGER NOT NULL
);
CREATE INDEX rate_events_key_at ON rate_events(key, at);
```

R2 key layout: `sites/{slug}/{versionId}/{path}`.

### 6.2 Durable Object `AppDB` (one per slug; id = `idFromName(slug)`)

SQLite schema created in the constructor:

```sql
CREATE TABLE IF NOT EXISTS docs (
  col TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,               -- JSON object
  version INTEGER NOT NULL,         -- starts at 1, +1 per write
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT,                  -- viewer email or null
  PRIMARY KEY (col, id)
);
CREATE INDEX IF NOT EXISTS docs_col_updated ON docs(col, updated_at);
```

Limits: doc JSON ≤ 256 KiB, collection name `^[a-z][a-z0-9_]{0,63}$`, doc id `^[A-Za-z0-9_-]{1,64}$`, ≤ 25,000 docs per collection, ≤ 100,000 per app. Return `413`/`409` with a clear code on breach.

## 7. Static hosting

1. `GET {slug}.host/path`: resolve site from D1 (cache in memory 10s, keyed by `policy_version`), fetch `sites/{slug}/{current_version}/{path}` from R2. `/` maps to `index.html`; a path without extension tries `path/index.html`, then `404.html` if present.
2. Set `content-type` from the manifest, `cache-control: public, max-age=60` for public sites, `private, no-store` for restricted sites. `x-content-type-options: nosniff` always.
3. If `mode = restricted`, require a valid session cookie (section 9.5). No cookie or invalid: `302` to the gate (section 9.2) with `slug` and `return` set to the original URL. Never serve a body before that check.
4. `/.omee/*` is reserved and never served from R2.

## 8. Data API and realtime

All under the site's own host, so the session cookie applies. Same-origin only: require `Origin` equal to the site origin on every non-GET request and on websocket upgrades; reject otherwise with `403`.

### 8.1 Rules manifest `.omee/app.json` (published with the site, ≤ 64 KB, parsed on finalize into `sites.rules_json`)

```json
{
  "collections": {
    "entries": {
      "read": "viewer",
      "create": "viewer",
      "update": "own",
      "delete": "owner",
      "rateLimit": "30/min",
      "fields": {
        "name": { "type": "string", "required": true, "maxLength": 80 },
        "attending": { "type": "boolean" }
      }
    }
  }
}
```

Access levels per action: `public` (anyone who can reach the site, including anonymous on public sites), `viewer` (verified email allowed by the site, or the owner), `own` (update/delete only: viewer whose email equals `created_by`), `owner`, `none`. Defaults: `read` viewer, `create` viewer, `update` owner, `delete` owner. A collection not listed in the manifest is `none` for everyone except the owner. `fields` is optional validation (types: string, number, boolean, array, object; `required`, `maxLength`, `min`, `max`); unknown fields are allowed unless `"strict": true`. On a `public` site, `viewer` collapses to `public`.

Reserved keys: documents may not use top-level keys beginning with `_`; the server stores metadata outside `data`.

### 8.2 REST

```
GET    /.omee/data/{col}?where=...&orderBy=field:asc|desc&limit=50&cursor=...
GET    /.omee/data/{col}/{id}
POST   /.omee/data/{col}            body: {id?, data}       -> create (id generated if absent; 409 if exists)
PUT    /.omee/data/{col}/{id}       body: {data}            -> set (replace). Header If-Match: <version> optional
PATCH  /.omee/data/{col}/{id}       body: {data}            -> shallow merge. Arrays replace wholesale. If-Match optional
DELETE /.omee/data/{col}/{id}
GET    /.omee/me                    -> {"email": string|null, "level": "anonymous"|"viewer"|"owner"}
```

Record shape everywhere: `{ "id", "data", "version", "createdAt", "updatedAt", "createdBy" }`. List response: `{ "records": [...], "nextCursor": string|null }`.

`where` is URL-encoded JSON: an array of `[field, op, value]`, ops `== != < <= > >= in array-contains`. Field is a dotted path into `data` (`json_extract`). `orderBy` takes one field (default `updated_at desc`). `limit` default 50, max 200. Cursor is an opaque base64 of the last sort value and id. Use parameterized SQL only; field paths must match `^[A-Za-z_][A-Za-z0-9_.]{0,63}$`.

Errors: JSON `{ "error": { "code", "message" } }`; codes `forbidden`, `not_found`, `conflict`, `version_mismatch`, `invalid`, `too_large`, `rate_limited`.

### 8.3 Realtime (websocket) at `/.omee/ws`

Use the Durable Object Hibernation API (`ctx.acceptWebSocket`, `webSocketMessage`, `serializeAttachment`). The Worker verifies the session cookie, computes the viewer level, and forwards the upgrade to the DO with the level and email in headers set by the Worker (strip any client-supplied copies). The DO stores `{email, level, subs}` in the socket attachment.

Client → server (JSON):
```
{ "t": "sub",   "sid": "s1", "col": "leads", "where": [["stage","==","Sent"]], "orderBy": "ord:asc", "limit": 100 }
{ "t": "unsub", "sid": "s1" }
{ "t": "ping" }
```
Server → client:
```
{ "t": "snapshot", "sid": "s1", "records": [...] }                  // sent right after sub
{ "t": "change",   "sid": "s1", "kind": "added"|"modified"|"removed", "record": {...} }
{ "t": "error",    "sid": "s1", "code": "forbidden" }
{ "t": "pong" }
```
Rules: check `read` access on sub and drop the sub if the viewer's level no longer qualifies. After every REST write (which also runs inside the DO), compute for each live subscription whether the record entered, stayed in (modified) or left the result set; for subscriptions with `limit`, re-run the query and diff against the last sent ids. Writes are totally ordered because the DO is single-threaded. Max 20 subs per socket. Clients reconnect and re-send `sub`; the server never replays.

Write the REST write path as a single DO method used by both the REST route and any future ws write, so there is one place that validates, writes, versions and fans out.

## 9. Auth

### 9.1 Principals

- **Owner:** the `owner_email` of a site. Always counts as `viewer` and `owner` on their site.
- **Viewer:** a verified email on the site's `allowed_emails`, or matching `allowed_domains`.
- **Anonymous:** no session; allowed only on `mode = public`.
- **API key** (`Authorization: Bearer omee_...`): used by the CLI against `API_HOST` only; it authorizes control-plane actions and data access as the owner via `/v1/sites/{slug}/data/...` (section 10). API keys are never accepted on site hosts.

### 9.2 Gate

`GET AUTH_HOST/access?slug={slug}&return={url}` renders a plain, minimal HTML page: a single email field and a button. Do not use Google or any other provider.

- Server-side `resolveReturn(slug, requested)`: parse `requested`; accept only if its host equals `{slug}.{ROOT_DOMAIN}` (or is in the site's `extra_hosts`, empty in v1) and scheme is `https` (or `http` when `ROOT_DOMAIN` is a `localhost` host). Otherwise use `https://{slug}.{ROOT_DOMAIN}/`. Strip fragments. This function is the only place a return target is decided; call it when rendering the gate, when creating a magic link, and when redirecting. Unknown slug: render a generic "page not found", not the form.
- `POST AUTH_HOST/access` with `slug`, `email` (and a hidden `return`): normalize email (trim, lowercase), always respond with the same "Check your email" page whether or not the email is allowed. Only if the email is allowed for the site (owner, allowlist, or domain) create and send a magic link. Rate limit: 5 sends per hour per email and 20 per hour per IP, counted in `rate_events` whether or not a link is sent; over limit still returns the same page.

### 9.3 Magic link

- Token: 32 random bytes, base64url. Store only `sha256(token)` in `magic_links`; expires in 15 minutes; single use.
- Link: `https://AUTH_HOST/verify?token=...`. Opening it must not consume the token on `GET` (mail scanners prefetch): `GET /verify` shows a page with a "Continue" button that `POST`s the token. The `POST` consumes it atomically (`UPDATE ... SET used_at WHERE token_hash=? AND used_at IS NULL AND expires_at > ?`, check rows changed).
- On success for `purpose = site`: re-check the email is still allowed (policy may have changed), then create a handoff token (9.4) and `302` to the sanitized `return_url` with `/.omee/session?t={handoff}`.
- Email content: plain text and minimal HTML, subject `Sign in to {slug}`, the link, "expires in 15 minutes", and "ignore this email if you did not ask". Sender interface in `email.ts`: `send({to, subject, text, html})`. Implement `ResendSender` (REST, `EMAIL_API_KEY`, from `EMAIL_FROM` env) and `ConsoleSender` (prints the link to the Worker log). Choose `ConsoleSender` automatically when `EMAIL_API_KEY` is unset or `ROOT_DOMAIN` is localhost, and in that case also include the link in the `POST /access` JSON when the `Accept` header is `application/json` AND `ROOT_DOMAIN` is localhost (for tests only; never in production).

### 9.4 Handoff token (central → site host)

HMAC-SHA256 signed (`SESSION_SECRET`), compact `base64url(payload).base64url(sig)`. Payload: `{ "typ":"handoff", "slug", "host", "email", "pv": policy_version, "jti", "exp": now+60s }`. The site-host endpoint `GET /.omee/session?t=...` verifies the signature, `typ`, that `host` equals the request host and `slug` matches, `exp`, and that `jti` is unused (insert into `handoff_used`; reject on conflict). It then sets the session cookie and `302`s to `/` (or the original path carried in a `p` claim, validated to start with `/` and not `//`). Purge expired `handoff_used` rows opportunistically.

### 9.5 Session cookie

Name `omee_s`. Value: HMAC-signed payload `{ "typ":"session", "slug", "email", "pv", "iat", "exp": now+30d }`. Flags: `HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain` (host-only; use `Secure` omitted only when `ROOT_DOMAIN` is localhost). On every request to a restricted site (static and `/.omee/*`), verify signature, `slug`, `exp`, and that `pv` equals the site's current `policy_version`; also re-check the email is still allowed. Any failure: treat as anonymous. `GET /.omee/logout` clears the cookie. Changing the allowlist bumps `policy_version`, which invalidates all existing sessions immediately.

### 9.6 CLI login (owner API keys)

- `POST API_HOST/v1/auth/request-code` `{email}`: sends a 6-digit code (same email sender; expires in 10 minutes; 5 attempts; rate limited like 9.2). Store a hashed code in `magic_links` with `purpose = 'cli'`.
- `POST API_HOST/v1/auth/verify-code` `{email, code}`: on success upsert the user, create an API key, return it once. 
- Creating a site as a user makes them the owner.

## 10. Control-plane API (`API_HOST`, bearer API key)

```
POST   /v1/auth/request-code            {email}
POST   /v1/auth/verify-code             {email, code} -> {apiKey}
GET    /v1/whoami
GET    /v1/sites                         -> owner's sites
POST   /v1/sites                         {slug?} -> {slug, url}            (creates empty site)
GET    /v1/sites/{slug}
DELETE /v1/sites/{slug}                  (removes D1 rows, R2 prefix, and the AppDB data)
PUT    /v1/sites/{slug}/files/{path+}    raw body, content-type header -> stages a file for a new version
POST   /v1/sites/{slug}/finalize         {files:[{path,size,sha256,contentType}]} -> {versionId, url}
GET    /v1/sites/{slug}/versions
POST   /v1/sites/{slug}/versions/{id}/restore
GET    /v1/sites/{slug}/access
PATCH  /v1/sites/{slug}/access           {mode, allowedEmails?, allowedDomains?, notify?} -> replaces lists; bumps policy_version
GET    /v1/sites/{slug}/data/{col}...    same shapes as 8.2, authorized as owner
POST|PUT|PATCH|DELETE /v1/sites/{slug}/data/{col}[/{id}]
```

Publish flow: `PUT` each file (staged under `sites/{slug}/pending/{uploadId}/...`, uploadId returned by the first `PUT` or supplied via `x-omee-upload` header), then `finalize` with the manifest. Finalize verifies every listed file exists with matching size and sha256, moves/copies to `sites/{slug}/{versionId}/`, reads `.omee/app.json` if present and validates it (reject the whole finalize on invalid rules), writes the `versions` row, and flips `sites.current_version`. A byte-identical manifest to the current version returns `unchanged: true`. Max 200 files and 25 MB per file.

`PATCH access`: lowercase and dedupe emails, validate with a simple email regex, cap 200 emails and 20 domains. `notify: true` sends an invite email to each newly added address containing the site URL (not a login link; the gate does the sign-in). Default `notify` is false.

Data endpoints on `API_HOST` call the same `AppDB` method as the site-host routes with `level = owner`.

## 11. CLI and agent skill

### 11.1 CLI (`cli/`, binary `omee`, TypeScript, zero runtime deps beyond `node` fetch)

Config: `OMEE_API` env or `~/.omee/config.json` `{apiBase}` (default `https://api.omee.io`; local `http://api.localhost:8787`); credentials in `~/.omee/credentials` (chmod 600), never printed.

```
omee login <email>                 # request code, prompt for it (or --code), save key
omee whoami
omee publish [dir=.] [--slug s]    # create if no slug; hashes files, PUTs, finalizes; prints URL
omee sites
omee access get <slug>
omee access set <slug> --mode restricted --emails a@x.com,b@y.com [--domains y.com] [--notify]
omee data list <slug> <col> [--where '[["f","==",1]]'] [--limit n]
omee data get|set|update|delete <slug> <col> <id> [--json '{...}']
omee versions <slug>
omee restore <slug> <versionId>
```

All commands print one parsable summary line on success (`url=...`, `count=...`) after human text, and exit non-zero with the error code on failure. `publish` stores `.omee/state.json` in the dir with the slug so repeat publishes update the same site; ignore `.omee/state.json` itself when uploading.

### 11.2 Skill (`skill/omee/SKILL.md`)

Frontmatter `name: omee`, a description that triggers on "publish this site", "host this", "make it private / invite only", "store data for this page". Body (concise, imperative): install and login steps, the publish command, how to make a site restricted and add emails (and to confirm before `--notify`), the page-side data API snippets from 8.2 with a minimal subscribe example from 8.3, the `.omee/app.json` format with a worked RSVP example, and rules: escape visitor text before rendering, never store secrets in data, never print the API key, ask before sending invites.

## 12. Build order (each step must pass its tests before the next)

1. `scripts/setup.sh`: create D1 `omee`, R2 bucket `omee-sites`, apply migrations, set local dev vars in `.dev.vars`.
2. Host router + static serving + control-plane publish (`/v1/sites`, files, finalize, versions) + CLI `login` (with `ConsoleSender`), `publish`, `sites`.
3. `AppDB`: REST data API, validation, rules enforcement, `where/orderBy/limit/cursor`, versions and `If-Match`.
4. Websocket realtime with Hibernation API and diff fan-out.
5. Gate, magic link, handoff, session cookie, restricted mode on static and data, `/.omee/me`, `PATCH access`.
6. CLI `access`, `data`, `versions`, `restore`; `SKILL.md`.
7. Write `CLAUDE.md` (five lines: read SPEC.md, run `npm test` and `scripts/e2e.sh`, never log secrets).

## 13. Acceptance tests

Unit/integration (`vitest`, workers pool), all required:
1. Publish a 2-file site, fetch `/` and a nested path; republish identical files returns `unchanged`; restore an older version.
2. `resolveReturn`: other host rejected, subdomain of another slug rejected, `//evil.com`, `https:evil.com`, userinfo (`https://a@evil.com`), and mixed-case host variants all fall back to the site root.
3. Restricted site: anonymous request to `/` and `/.omee/data/x` redirects/denies with no body; owner and allowlisted viewer succeed after the full link flow; a non-allowlisted email gets the same page text as an allowed one and no link is created.
4. Magic link: `GET /verify` does not consume; second `POST` fails; expired token fails; link works once.
5. Handoff token: wrong host fails, replay fails, expired fails; tampered signature fails.
6. Changing the allowlist (removing an email) makes that viewer's existing cookie fail immediately.
7. Rules: `none`, `owner`, `viewer`, `own` each enforced for create/update/delete; `own` blocks editing another viewer's doc; field validation rejects bad types; oversize doc returns `too_large`.
8. Query: each `where` op, `orderBy`, `limit`, `cursor` paging stable across inserts; SQL injection attempts in field names rejected.
9. `If-Match`: stale version returns `version_mismatch`.
10. Realtime: two sockets, one subscribed to a filtered query; a write that enters, modifies and leaves the filter produces `added`, `modified`, `removed` once each; a `limit: 2` query reorders correctly; a viewer without read access gets `forbidden`; cross-origin upgrade rejected.
11. Cross-site isolation: a cookie for site A does not authenticate site B.
12. Rate limits: magic-link sends and per-collection `rateLimit`.

End-to-end (`scripts/e2e.sh` against `wrangler dev`, using the `ConsoleSender` link from JSON): login via CLI, publish the RSVP example in `examples/rsvp/`, restrict to one email, sign in via the link with curl cookie jar, submit an RSVP, see it over a websocket client, and confirm an un-invited email cannot.

Also ship `examples/rsvp/` (index.html using `./.omee/data/entries`, `./.omee/me` and a websocket subscription, plus `.omee/app.json`).

## 14. Security checklist (verify before finishing)

- Constant-time comparison for all HMAC and hash checks; tokens never logged; the API key is never echoed.
- No raw SQL string building with user input; field paths regex-validated.
- Origin check on all state-changing and websocket requests; no CORS headers on site hosts.
- Set `Content-Security-Policy: frame-ancestors 'none'` on the gate and `/.omee/*` JSON; `Referrer-Policy: no-referrer` on the gate and verify pages.
- Cookies host-only, `HttpOnly`, `Secure`, `SameSite=Lax`.
- Gate never reveals whether an email is on the allowlist, in body, status or timing (send mail asynchronously via `ctx.waitUntil`).
- Slugs cannot collide with reserved names; static paths cannot escape the version prefix (reject `..`, backslashes, NUL).
- Treat uploaded HTML as untrusted: sites live on separate hosts, so no site shares cookies or storage with another or with the gate.

## 15. Open decisions with defaults (do not ask; use these)

- Email provider: Resend behind the `Sender` interface; `ConsoleSender` otherwise.
- Cookie lifetime 30 days; magic link 15 minutes; handoff 60 seconds.
- `ROOT_DOMAIN` from env; if unset in production config, fail startup with a clear message.
- Extension points to keep clean for later: `extra_hosts` (custom domains), a second sender, additional `mode` values.

## 16. Amendment: per-email storage quota

- One email (site owner) may keep at most `ACCOUNT_QUOTA_BYTES` (default 5 MiB) of **live** files, summed over the current version of every site it owns. Document-store data (section 6.2) is not counted.
- Enforced at three points: per `PUT` (this upload's staged bytes plus the owner's other sites), at `finalize` (exact total; a site's own previous version is replaced, not added), and at `restore`. Over the limit returns `413 too_large`.
- Each site keeps its live version plus the newest others, at most 3 versions in all; older versions and their files are deleted after a successful publish.
- Staged uploads older than 1 hour are deleted opportunistically on the next `PUT` to that site.
- `GET /v1/usage` returns `{usedBytes, limitBytes, versionsKept, sites}`; the CLI has `omee usage`.
