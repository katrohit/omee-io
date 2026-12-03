# omee phase 2: Google sign-in and owner dashboard

Extends `SPEC.md` (phase 1). Read that first; section numbers written as "P1 §n" refer to it. Everything in phase 1 stays as written unless this document changes it. Build after phase 1 passes all its acceptance tests. This file replaces the separate `SPEC-2-google.md` and `SPEC-3-owner-web.md`.

## 1. Goal

1. **Google sign-in** at the central gate as a second way to prove an email, alongside magic link.
2. **Owner login and dashboard** at `https://{ROOT_DOMAIN}`: sign in with Google or an emailed link, then manage sites in a browser (list, create, access, data, versions, API keys, delete).
3. **CLI login through the browser** (`omee login --web`) so an agent on a remote box can get an API key by having a person sign in elsewhere.

Identity stays what phase 1 defined: a verified, lowercased email. Google and magic link are two ways to prove it, so there are no separate accounts and no linking step.

## 2. Non-goals

Other providers (GitHub, Microsoft, Apple), Google Drive or profile scopes, storing Google tokens, offline access, Workspace-only enforcement, profiles or avatars, file upload or code editing in the browser, teams or workspaces, billing, custom-domain UI, analytics, account deletion, a JS framework or build step.

## 3. Two kinds of sign-in

| | Viewer gate | Owner login |
|---|---|---|
| Where | `AUTH_HOST/access?slug=` | `ROOT_DOMAIN/login` |
| Purpose value | `site` | `account` |
| Who may pass | owner, `allowed_emails`, `allowed_domains`, and the site's `auth_methods` | anyone with a verified email |
| First sign-in | creates nothing | creates the `users` row (the only sign-up) |
| Result | site session cookie on `{slug}.{ROOT_DOMAIN}` | account cookie `omee_a` on `ROOT_DOMAIN` |
| Magic link | sent only if allowed; generic response either way | always sent, subject to rate limits; generic response |

A third purpose, `cli`, serves `omee login --web` (§7).

Both browser paths run through the same central code on `AUTH_HOST`: one Google redirect URI, one magic-link verify page, one handoff mechanism, one set of rate limits.

## 4. Identity rules (Google)

- Trust only `email` and `email_verified` from a verified Google ID token. Reject the sign-in unless `email_verified` is `true`.
- Lowercase and trim. Do not strip dots or `+tags`: allowlist matching stays an exact match on the full address.
- Do not use `hd`, `name` or `picture` for any decision. `allowed_domains` matches the email's domain, as with magic link.
- The same email via magic link and via Google is the same principal.

## 5. Google OAuth client (manual setup, one time)

Create one OAuth client in Google Cloud, type Web application:
- Authorized redirect URI: `https://{AUTH_HOST}/oauth/google/callback` (exact; Google does not allow wildcards, which is why everything goes through the central host).
- Scopes: `openid email` only. These are non-sensitive scopes, so the consent screen can be set to production without app verification. Fill in app name, support email, homepage and privacy policy links.
- Secrets (`wrangler secret put`): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. If either is unset, no Google button is rendered and `/oauth/google/*` returns 404.

Add `scripts/google-setup.md` with these steps and the exact redirect URIs for production and any staging host. Google accepts only `http://localhost` (with a port) for local redirects, so local development uses the mock provider (§10).

## 6. Schema: `migrations/0002_google_and_account.sql`

```sql
ALTER TABLE sites ADD COLUMN auth_methods TEXT NOT NULL DEFAULT '["magic","google"]';

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,       -- sha256(state)
  binding_hash TEXT NOT NULL,        -- sha256(browser binding cookie value)
  code_verifier TEXT NOT NULL,       -- PKCE
  nonce TEXT NOT NULL,
  purpose TEXT NOT NULL,             -- 'site' | 'account' | 'cli'
  slug TEXT,                         -- purpose 'site'
  return_url TEXT,                   -- purpose 'site', already sanitized by resolveReturn
  next_path TEXT,                    -- purpose 'account', already sanitized by resolveAccountReturn
  device_code_hash TEXT,             -- purpose 'cli'
  expires_at INTEGER NOT NULL,       -- 10 minutes
  used_at INTEGER
);
CREATE TABLE google_keys (           -- cache of Google's signing keys
  kid TEXT PRIMARY KEY,
  jwk TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE cli_devices (
  device_code_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,    -- 8 chars, unambiguous alphabet, shown as ABCD-EFGH
  email TEXT,                        -- set when sign-in completes
  expires_at INTEGER NOT NULL,       -- 10 minutes
  last_poll_at INTEGER,
  consumed_at INTEGER
);
CREATE TABLE account_sessions (
  sid TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES users(email),
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  csrf_secret TEXT NOT NULL          -- random per session; form tokens derive from it
);
CREATE INDEX account_sessions_email ON account_sessions(email);

ALTER TABLE api_keys ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE api_keys ADD COLUMN prefix TEXT NOT NULL DEFAULT '';   -- first 8 chars after "omee_", for display
ALTER TABLE api_keys ADD COLUMN revoked_at INTEGER;
UPDATE api_keys SET label = 'cli' WHERE label = '';
ALTER TABLE magic_links ADD COLUMN next_path TEXT;                 -- purpose 'account'
```

`magic_links.purpose` now takes `site`, `account` or `cli`. `sites.auth_methods` is a JSON array of `"magic"` and/or `"google"`, at least one. The owner can always sign in by either method regardless of it, so an owner cannot lock themselves out. API key verification (P1 §9.1) must reject keys with `revoked_at` set.

## 7. Sign-in flows

### 7.1 Gate page (P1 §9.2 changes)

`GET AUTH_HOST/access?slug=&return=` renders, in order: a "Continue with Google" button (only if Google is configured and the site allows `google`), a divider ("or"), and the email form (only if the site allows `magic`). Same `resolveReturn` call as before; unknown slug still renders the generic page. A magic-link `POST /access` for a site whose `auth_methods` lacks `magic` returns the same generic "Check your email" page and sends nothing.

### 7.2 Owner login page

`GET ROOT_DOMAIN/login?next=` renders the same two options (Google button, email field) for purpose `account`. If an account session exists, redirect to `next` (or `/sites`). `POST /login` creates a magic link with purpose `account`, `next_path = resolveAccountReturn(next)`, subject `Sign in to omee`, and returns the generic "Check your email" page. `resolveAccountReturn(next)` accepts only a path starting with `/` that is not `//` and has no backslash or scheme; anything else becomes `/sites`.

### 7.3 Google start

`GET AUTH_HOST/oauth/google/start?purpose=site&slug=&return=` or `?purpose=account&next=` or `?purpose=cli&device=...`:
1. Resolve and validate by purpose: `site` runs `resolveReturn(slug, return)` and requires the site to exist and allow `google`; `account` runs `resolveAccountReturn(next)`; `cli` requires a valid, unexpired `cli_devices` row.
2. Generate `state` (32 random bytes, base64url), `nonce`, PKCE `code_verifier` (43 to 128 chars) and a browser binding value.
3. Insert into `oauth_states` (hashes for state and binding; verifier and nonce as is; the sanitized return, next path or device code hash).
4. Set cookie `omee_oauth` = binding value, host `AUTH_HOST` only, `HttpOnly; Secure; SameSite=Lax; Path=/oauth; Max-Age=600`. (`Lax` is required so it is sent on the top-level redirect back from Google.)
5. Redirect (302) to `https://accounts.google.com/o/oauth2/v2/auth` with `client_id`, `redirect_uri`, `response_type=code`, `scope=openid email`, `state`, `nonce`, `code_challenge` (S256), `code_challenge_method=S256`, `prompt=select_account`. No `access_type=offline`, no `login_hint`.

### 7.4 Google callback

`GET AUTH_HOST/oauth/google/callback?code=&state=` (or `error=`):
1. If `error` is present: generic "Sign-in was cancelled" page with a link back to where the flow started (if `state` is valid) or a generic page.
2. Look up `oauth_states` by `sha256(state)`; require not expired, not used, and `sha256(cookie omee_oauth) == binding_hash`. Mark used atomically (`UPDATE ... WHERE used_at IS NULL`, check rows changed). Any failure: generic error page, no details. Clear `omee_oauth` in every outcome.
3. Exchange the code at `https://oauth2.googleapis.com/token` with `client_id`, `client_secret`, `code`, `redirect_uri`, `grant_type=authorization_code`, `code_verifier`. Discard the access token; keep only the ID token for this request.
4. Verify the ID token with WebCrypto: RS256 signature against Google's JWKS (`https://www.googleapis.com/oauth2/v3/certs`, cached in `google_keys` up to 6 hours, refetch once on unknown `kid`), `iss` is `https://accounts.google.com` or `accounts.google.com`, `aud` equals `GOOGLE_CLIENT_ID`, `exp` in the future (60 s skew), `nonce` equals the stored nonce, `email` present, `email_verified === true`.
5. Lowercase the email and branch on `purpose`:
   - `site`: evaluate access with the same function the magic-link path uses (owner, `allowed_emails`, `allowed_domains`, and `auth_methods` includes `google`). Allowed: create a site handoff token (§8.1) with `m: "google"` and `302` to the stored `return_url` + `/.omee/session?t=...`. Not allowed: render a "No access" page naming the signed-in address ("{email} doesn't have access to this site") with "Try a different Google account" (back to start; `prompt=select_account` applies) and "Use email link instead". Showing the user's own address reveals nothing about the allowlist. Create no user, key or session.
   - `account`: upsert the `users` row, create an account handoff token (§8.2) with `m: "google"`, and `302` to `https://{ROOT_DOMAIN}/session?t=...`.
   - `cli`: set `cli_devices.email` for the stored device (§7.6) and show "You can return to your terminal."
6. Rate limit: 30 callbacks per hour per IP (`rate_events`).

### 7.5 Magic link (P1 §9.3 changes)

The mechanics are unchanged (token hashed, 15 minutes, single use, `GET /verify` shows a Continue button and `POST` consumes it). The `purpose` stored with the link decides what happens after a successful `POST`: `site` re-checks the allowlist then redirects with a site handoff; `account` upserts the user then redirects with an account handoff; `cli` sets `cli_devices.email`. Email subjects: `Sign in to {slug}` for site, `Sign in to omee` for account and cli.

### 7.6 CLI login through the browser

`omee login <email>` and its 6-digit code path (P1 §9.6) keep working. Add `omee login --web`:
1. `POST API_HOST/v1/auth/device` returns `{ deviceCode, userCode, verificationUrl, expiresIn, interval }`; `verificationUrl` is `https://{AUTH_HOST}/device?code={userCode}`. Store `cli_devices` (hash of `deviceCode`; `userCode` 8 characters from an unambiguous alphabet).
2. The CLI prints the URL and code, tries to open the browser, and polls `POST /v1/auth/device/poll {deviceCode}` every `interval` (5 s). Responses: `{status:"pending"}`, `{status:"slow_down"}`, `{status:"done", apiKey}` (returned once), `{status:"expired"}`.
3. `GET AUTH_HOST/device?code=` shows the code for confirmation and the same two options as the gate (Google, email link) with purpose `cli`, bound to the `cli_devices` row. Any verified email may complete it; the user is created if new.
4. After sign-in sets `cli_devices.email`, the next poll upserts the user, creates an API key (as P1 §9.6), marks `consumed_at`, and returns the key once.

A user code is single use and expires in 10 minutes. Rate limit device creation (20/hour per IP). Polling faster than `interval` gets `slow_down`.

## 8. Tokens and sessions

### 8.1 Site handoff and site session (P1 §9.4 and §9.5 changes)

Handoff payload gains `m` (`magic`, `google` or `account`). The site session cookie payload gains `m` too. Both are informational and must not affect authorization. The session policy check additionally requires that the cookie's `m` is still in the site's `auth_methods`, except for the owner. `GET /.omee/me` returns `{ "email", "level", "method" }` with `method` one of `magic`, `google`, `account` or `null`.

### 8.2 Account handoff and account session

- **Handoff:** same format as P1 §9.4 with `typ: "handoff"`, `host` equal to `ROOT_DOMAIN`, `slug` equal to the literal `"_account"`, `m`, `jti` (single use via `handoff_used`), 60 second expiry, and a `p` claim carrying the next path (validated with `resolveAccountReturn`). `GET ROOT_DOMAIN/session?t=` verifies signature, `typ`, `host`, `slug`, expiry and `jti`, creates the account session, sets the cookie, and redirects to `p`.
- **Cookie:** `omee_a`, host-only on `ROOT_DOMAIN`, `HttpOnly; Secure; SameSite=Lax; Path=/`, 14 days, sliding refresh when more than 1 day old (omit `Secure` only for localhost hosts). Value: HMAC-signed `{ "typ":"account", "sid", "email", "iat", "exp" }`.
- **Revocable:** every request checks that `sid` exists, is not revoked, and has not expired. `typ` is different from the site session and each verifier rejects the other. The account cookie is never valid on a site host; the site cookie is never valid on `ROOT_DOMAIN`.

## 9. Dashboard (on `ROOT_DOMAIN`)

Everything except `/`, `/login`, `/session` and static assets requires an account session; otherwise `302` to `/login?next=<path>`.

### 9.1 Routes

| Route | Purpose |
|---|---|
| `GET /` | Signed out: one-screen landing with "Sign in". Signed in: redirect to `/sites`. |
| `GET /login`, `POST /login` | Owner login (§7.2). |
| `GET /session?t=` | Receives the account handoff. |
| `POST /logout`, `POST /logout-all` | End this session, or every session for the user. |
| `GET /sites`, `POST /sites` | List and create (optional slug). |
| `GET /sites/{slug}` | Overview with tabs. |
| `GET /sites/{slug}/open` | Open as owner (§9.3). |
| `GET\|POST /sites/{slug}/access` | View and replace access settings. |
| `GET /sites/{slug}/data`, `/data/{col}`, `GET\|POST /data/{col}/{id}` | Browse, edit, delete documents. |
| `GET /sites/{slug}/versions`, `POST .../versions/{id}/restore` | History and restore. |
| `POST /sites/{slug}/delete` | Delete (typed-slug confirmation). |
| `GET /keys`, `POST /keys`, `POST /keys/{id}/revoke` | API keys. |

### 9.2 Pages

- **Sites list:** slug, URL, mode, allowed viewer count, last published time, documents count; buttons Open and Manage; a "New site" form; an empty state that explains `omee publish`.
- **Overview:** tabs Overview, Access, Data, Versions, Settings. Overview shows URL, current version id and time, file count, and `omee publish --slug {slug}`.
- **Access tab:** mode (public or restricted), allowed emails (one per line), allowed domains (one per line), methods (magic, google; at least one), and "Send invite emails to newly added addresses" (off by default). Saving replaces lists exactly as `PATCH /v1/sites/{slug}/access` does (same function, same validation, bumps `policy_version`). The owner's email is shown as a fixed first row and cannot be removed.
- **Data tab:** collections with counts. A collection page lists documents (id, truncated JSON preview, updated time, `createdBy`), 50 per page. A document page shows pretty JSON in a textarea with Save (replace with `If-Match` on the shown version; on conflict show the current value and a message) and Delete (separate confirm page). A "New document" form takes an optional id and JSON.
- **Versions tab:** table with created time and file count, a Restore button with a confirm page.
- **Settings tab:** `rules_json` pretty-printed (read-only; changes by republishing) and Delete site (type the slug).
- **Keys page:** list (label, prefix, created, last used, status), Create (label 1 to 40 chars) and Revoke. A new key is shown once on the response and never again. Up to 20 active keys per user.

### 9.3 Open as owner

`GET /sites/{slug}/open` (owner only): mint a site handoff for `{slug}.{ROOT_DOMAIN}` with the owner's email and `m: "account"`, and redirect to its `/.omee/session?t=...`. This gives the owner a viewer session on their own restricted site without another sign-in, which fixes owner preview looking anonymous.

### 9.4 Data access and quotas

The dashboard calls the same `AppDB` methods as the API with `level = owner` and the owner's email as `created_by` for new documents. Collection rules do not apply to the owner (P1 §10). Quotas from config: `MAX_SITES_PER_USER=20`, `MAX_KEYS_PER_USER=20`, `MAX_FILES_PER_SITE=200`, `MAX_SITE_BYTES=100MB`; exceeding returns a clear page message in the dashboard and `403 quota_exceeded` from the API, enforced in the shared code paths.

## 10. API, CLI and skill changes

- `PATCH /v1/sites/{slug}/access` and its `GET` include `methods` (replaces; at least one; bumps `policy_version`).
- `GET /v1/keys`, `POST /v1/keys {label}` (key returned once), `DELETE /v1/keys/{id}`, requiring a non-revoked API key. A site or account cookie cannot create keys through the API.
- CLI: `omee login --web`, `omee access set <slug> --methods google,magic`, `omee access get` shows methods, `omee keys list|create <label>|revoke <id>`.
- `skill/omee/SKILL.md`: Google sign-in is on by default for restricted sites and how to turn a method off; invited people only need a Google account whose email is on the allowlist; owners can manage sites and keys at `https://{ROOT_DOMAIN}`; prefer the CLI for publishing; never print API keys.
- Shared functions, no duplicated logic: `createSite`, `setAccess`, `restoreVersion`, `deleteSite`, `createKey`, `revokeKey`, `appdb.*`, and the identity evaluation used by gate, callback and sessions.

## 11. Identity provider abstraction and mock

`interface IdentityProvider { authUrl(state, nonce, challenge): string; exchange(code, verifier): Promise<{email, emailVerified}> }` with `GoogleProvider` (real) and `MockProvider`.

`MockProvider` is enabled only when `ROOT_DOMAIN` is a `localhost` host AND `GOOGLE_MOCK=1`. It replaces the redirect to Google with `GET AUTH_HOST/oauth/mock/authorize?...`, a plain page with an email field and a "Verified" checkbox that redirects back to `/oauth/google/callback` with a one-time code that `exchange` resolves to `{email, emailVerified}`. State, binding cookie, PKCE bookkeeping, access checks and handoffs run unchanged; only the provider call is replaced. Mock routes return 404 in production even if the env var is set (guard on the host check).

## 12. Security requirements

OAuth:
- `state`, `nonce` and PKCE all verified; the `omee_oauth` binding cookie prevents login CSRF.
- ID token verification covers signature, `iss`, `aud`, `exp`, `nonce`, `email_verified`; no verification, no session.
- `redirect_uri` is a constant. `return_url`, `next_path` and device codes are read only from `oauth_states`, never from the callback query.
- Google tokens are never stored or logged; `client_secret` never reaches the browser. JWKS comes only from Google's HTTPS URL.
- A non-allowed Google user at the site gate creates no rows.

Dashboard:
- **CSRF:** every state change is a `POST` with a matching `Origin` (`https://{ROOT_DOMAIN}`) and a form token `HMAC(csrf_secret, sid || form-path)`; otherwise `403`. No state change on `GET`; `/sites/{slug}/open` only mints a short-lived token and still requires session and ownership.
- **Authorization on every route:** load the site by slug and require `owner_email == session email` first; unknown and not-yours both return the same `404`. Never take the actor's email or site from a form field.
- **Escaping:** all values are user or visitor content (document data especially). Escape by default; render JSON as escaped text in `<pre>` or `<textarea>`; no inline event handlers.
- **Headers:** CSP `default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`, with one `/assets/app.js` and `/assets/app.css` from the Worker; `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` on dashboard pages; `frame-ancestors 'none'` and `no-referrer` on the gate, verify and device pages.
- Sessions bounded and revocable; logout revokes the row; `logout-all` revokes every session for the email. API keys shown once, stored hashed, revocation immediate.
- Rate limits: magic-link sends and `POST /login` as in P1 §9.2, key creation 10/hour per user, site creation 20/hour per user, device creation 20/hour per IP.
- Open redirects: `next` and `p` pass through `resolveAccountReturn` at creation and at use; `return` through `resolveReturn`.
- Phase 1 checks (constant-time comparisons, parameterized SQL, origin checks, no CORS on site hosts, host-only cookies) keep passing.

## 13. Build order

1. `0002_google_and_account.sql`; `auth_methods` in the access API, CLI, session policy check and gate rendering (Google hidden); `resolveAccountReturn`.
2. `IdentityProvider` and `MockProvider`; Google start and callback for purpose `site` end to end against the mock; `m` in handoff, session and `/.omee/me`.
3. `GoogleProvider`: token exchange, JWKS verification and cache; fixture tests with a locally generated RSA key covering `iss`, `aud`, `exp`, `nonce`, `email_verified`, bad signature, unknown `kid`.
4. Account foundation: account sessions, CSRF helper, static assets route, layout and escaping helpers, security headers.
5. Purpose `account` in magic link and Google flows; `/login`, `/session`, `/logout`, `/logout-all`; landing page and redirects.
6. Dashboard pages: sites list, create, overview, delete, open-as-owner, quotas; access tab (shared `setAccess`); versions; data tab; keys page with `/v1/keys` and CLI commands; revoked-key rejection.
7. Device login (`/v1/auth/device`, `/device`, polling) and `omee login --web`.
8. `scripts/google-setup.md`, `docs/dashboard.md`, `SKILL.md` update.

## 14. Acceptance tests (all required, in addition to phase 1)

Google at the gate:
1. Mock Google sign-in for an allowlisted email reaches the site, sets the cookie, and `/.omee/me` returns `method: "google"`; the owner's email works even when `auth_methods` is `["magic"]`.
2. A non-allowlisted Google email sees "No access" naming its own address, and no `users`, `api_keys` or session artifacts are created.
3. A callback with a missing, wrong or reused `state` fails; a valid `state` with a mismatched or absent `omee_oauth` cookie fails; an expired state fails.
4. The callback ignores any `return`, `slug` or `next` query parameters; the redirect target comes only from stored state.
5. ID token verification (real `GoogleProvider` against fixtures): rejects bad signature, wrong `aud`, wrong `iss`, expired, wrong `nonce`, missing email, `email_verified: false`; accepts a valid token; unknown `kid` triggers exactly one JWKS refetch.
6. Setting `methods` to `["magic"]` hides the Google button, makes `/oauth/google/start` fail for that site, and invalidates existing Google sessions for non-owners; `["google"]` makes the email form send nothing.
7. Same email via magic link and Google resolves to the same principal and the same rule outcomes (`own` documents created via one method are editable via the other).
8. Mock routes return 404 when `ROOT_DOMAIN` is not a localhost host, even with `GOOGLE_MOCK=1`.

Owner login and dashboard:
9. Anyone can sign in by magic link or mock Google; a `users` row is created on first sign-in only; `/sites` loads; a second sign-in reuses the user.
10. Signed out, every dashboard route redirects to `/login` with a safe `next`; `//evil.com`, `https://evil.com` and `/\evil` fall back to `/sites`.
11. Account handoff: wrong host fails, replay fails, expired fails, tampered fails; a site handoff is rejected by `/session` and an account handoff is rejected by a site host.
12. Cookie separation: `omee_a` sent to a site host does nothing, a site cookie sent to `ROOT_DOMAIN` does nothing; `typ` confusion is rejected.
13. Authorization: user B requesting user A's `/sites/{slug}`, `/access`, `/data`, `/versions` or any POST gets `404` and no change; the list shows only own sites.
14. CSRF: a POST without the token, with a wrong token, or with a foreign `Origin` returns `403` and changes nothing.
15. Access tab round trip matches the API: lists replaced, `policy_version` bumped, existing viewer cookies invalidated; the owner row cannot be removed.
16. Data tab: editing with a stale version shows the conflict and keeps data; JSON containing `<script>` and quotes renders inert in list, document and textarea; invalid JSON shows an error.
17. Open-as-owner on a restricted site yields a working viewer session and `/.omee/me` returns `method: "account"`; another user's slug returns `404`.
18. Sessions: logout revokes (reusing the old cookie fails); `logout-all` revokes the others; expired sessions fail.
19. Keys: created key shown once; list shows only prefix and label; a revoked key fails on the next API call; the 21st active key is refused.
20. Quotas for sites per user apply identically through the dashboard and `POST /v1/sites`.
21. Delete site requires the exact slug, removes D1 rows, R2 prefix and `AppDB` data, and the host then returns not found.
22. Dashboard responses carry the CSP, `no-store`, `Referrer-Policy` and `nosniff` headers; there are no inline scripts.

CLI login:
23. Device login: pending, then done; key returned once; replaying `deviceCode` fails; expired code fails; polling faster than `interval` gets `slow_down`; a non-completed code never yields a key; completing via Google and via magic link both work.

End to end (`scripts/e2e.sh`, using the mock):
24. Sign in at `/login`, create a site, create a key in `/keys`, `omee publish` with it, restrict to one email, sign in as that email through the mock Google gate, submit an RSVP from the example page, edit a document in the dashboard data tab, reload and see the change; an un-invited email is shown "No access".

## 15. Open decisions with defaults (do not ask; use these)

- Google is on by default alongside magic link for new and existing sites.
- Consent screen published to production with `openid email` only; `prompt=select_account` always.
- Workspace domain rules trust the email domain with `email_verified`; a stricter `hd` check is a later option.
- Account sessions last 14 days (sliding); magic links 15 minutes; handoffs 60 seconds.
- Sign-up is open to any verified email; abuse control is rate limits and quotas only.
- Plain server-rendered pages and one small JS file; minimal neutral design that reads well on a phone.
- Account deletion and email change are out of scope.
- Real Google is verified manually once after deploy (open a gate, sign in with an invited and an un-invited account); everything else is covered by the mock and fixtures.
