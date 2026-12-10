# omee

Agent-friendly hosting with a tiny backend, on Cloudflare. An agent can, one command each:

1. publish a folder and get a URL,
2. make that site invite-only by email,
3. read and write app data from the page, with live updates,
4. read and write the same data from the CLI.

Invited viewers sign in with Google, an emailed magic link, an emailed 6-digit code, or a shared site password; the owner picks which. Free. See [SPEC.md](SPEC.md) (phase 1) and [SPEC-2.md](SPEC-2.md) (Google sign-in, owner dashboard) for the full design and [skill/omee/SKILL.md](skill/omee/SKILL.md) for the agent skill.

```bash
curl -fsSL https://omee.io/install.sh | sh      # single file, needs Node 20+; or: curl -fsSL https://omee.io/omee.mjs | node - <args>
# no Node? sign-in, site creation and publishing are all plain REST calls: see "No Node? Use curl and the REST API" at https://omee.io/llms.txt
omee login you@example.com
omee publish ./site                         # -> url=https://<slug>.omee.io/
omee access set <slug> --mode restricted --emails friend@example.com
```

## Anonymous publishing

`omee publish` works with no account: it creates a public site with a three-word slug (`calm-jade-otter`), at most 2 MB (`ANON_QUOTA_BYTES`), deleted 24 hours later unless claimed. The CLI prints `claim=<link>` and stores the claim token in the folder's `.omee/state.json`.

- `POST api.<root>/v1/anonymous/sites` (no auth) returns `{slug, url, claimToken, claimUrl, expiresAt, limits}`. The `omee_anon_` claim token is a Bearer for that one site's files, finalize, versions and data calls only; it cannot change access or touch other sites.
- Claim: open `claimUrl` while signed in and confirm, or `POST /v1/sites/{slug}/claim {"claimToken"}` with a real API key; or `omee login` then `omee publish` in the same folder. Claiming makes the site permanent and counts it against the account's site and storage limits.
- Expired sites read as 404 immediately; an hourly cron (`scheduled`, `[triggers]` in `wrangler.toml`) deletes their files, rows and data. Unclaimed sites are owned by the placeholder `anonymous@omee.invalid`.
- Limits: `ANON_CREATES_PER_HOUR` per IP (default 5), `ANON_MAX_LIVE` unclaimed sites at once (default 2000).

## "Built with omee" badge

Every HTML page a site serves gets a small white **Built with omee** pill pinned to the bottom-right corner. Hover, tap or keyboard focus opens a compact card (site address, Live, version, and a **Publish your own** link to `omee.io/?ref=badge&site=<slug>`); on an invite-only site the card instead shows the signed-in viewer's email and a **Sign out** link (`/.omee/logout`). It is added at serve time (just before `</body>`, or at the end of a page without one), never written into the site's files, so switching it takes effect on the next request with no republish. It is one scoped `<style>` plus one element (`#omee-badge`, reset with `all: initial`), no script, no external fonts or requests, hidden when printing; non-HTML files are untouched.

- **Anonymous sites always show it**; the claim token cannot turn it off.
- **Sites in an account show it by default** (including sites created before the badge existed, and anonymous sites after they are claimed). The owner can hide it: dashboard **Settings → omee badge**, `omee badge <slug> off`, or `PATCH /v1/sites/{slug} {"badge": false}`. `GET /v1/sites[/{slug}]` reports `badge` (true when it is shown).

## Sign-in and the dashboard

Two kinds of sign-in, both proving a verified, lowercased email (Google, the emailed link and the emailed code are the same principal; the password gate checks the address against the lists instead of verifying it):

- **Viewer gate** (`auth.omee.io/access?slug=`): "Continue with Google", an email box with "Email me a link" / "Email me a code", and an email + password form, each shown only if the site's `methods` allow it. Allowed: the owner, `allowedEmails`, `allowedDomains`, and only by a method in the site's `methods`.
  - **Email code** (`otp`): a 6-digit code, valid 10 minutes, single use, stored only as an HMAC, dead after 5 wrong guesses. A new request replaces the old code.
  - **Password** (`password`): one shared password per site (8 to 200 characters), PBKDF2-SHA256 with a per-site salt in D1. The viewer must also be on the lists. 10 tries per address per 15 minutes, 30 per IP. Changing it signs everyone out; turning the method off deletes it.
- **Owner login** (`omee.io/login`): anyone with a verified email; the first sign-in creates the account. Then manage sites in a browser at `https://omee.io` (sites, paste-in-a-page publishing, access, data, versions, the omee badge, API keys, delete). See [docs/dashboard.md](docs/dashboard.md).

`omee login --web` lets an agent on a remote box get an API key while a person signs in in any browser.

For CI or a sandboxed agent, skip login: create a key at `omee.io/keys` (or `omee keys create <label>`) and set `OMEE_API_KEY=omee_...` in the environment. The CLI uses it in preference to `~/.omee/credentials`. Keep it in your secret store, never in the repo.

Google is optional: with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` unset there is no Google button and `/oauth/google/*` is 404. Setup: [scripts/google-setup.md](scripts/google-setup.md). For local development Google only allows `http://localhost` redirects, so set `GOOGLE_MOCK=1` in `worker/.dev.vars`: a mock provider (only honoured when `ROOT_DOMAIN` is a localhost host) replaces the redirect to Google with a plain page where you type an email and tick "Verified".

### Signing out of a site

Viewers have no account page. Every site answers `GET /.omee/logout` on its own host: it clears that site's `omee_s` session cookie (host-only, so other sites are unaffected) and redirects to `/`; on a restricted site that lands back on the sign-in gate. Link to it from the page, e.g. `<a href="/.omee/logout">Sign out</a>`, and use `GET /.omee/me` to decide whether to show it. Sessions are stateless 30-day cookies, so logout only clears the cookie in that browser; to cut off a viewer everywhere, remove their email from the allowlist (their cookie fails immediately). On a public site there is no session to clear.

## API additions (phase 2)

All on `api.omee.io`. Key management needs a non-revoked API key; a site or dashboard cookie cannot create keys.

| Call | What |
|---|---|
| `POST /v1/auth/device` | start browser login: `{deviceCode, userCode, verificationUrl, expiresIn, interval}` (20/hour per IP) |
| `POST /v1/auth/device/poll` `{deviceCode}` | `{status: "pending" \| "slow_down" \| "done" \| "expired", apiKey?}`; the key is returned once |
| `GET /v1/keys` | list: id, label, prefix, createdAt, lastUsedAt, status (never the key) |
| `POST /v1/keys` `{label}` | create (label 1-40 chars); the key is returned once. Up to 20 active keys, 10 creations/hour |
| `DELETE /v1/keys/{id}` | revoke; takes effect on the next request |
| `PATCH /v1/sites/{slug}` `{badge}` | show (`true`) or hide (`false`) the "Built with omee" badge; returns the site. `403` for an unclaimed anonymous site |
| `GET`/`PATCH /v1/sites/{slug}/access` | now include `methods` (any of `"magic"`, `"otp"`, `"password"`, `"google"`, at least one; replaces; bumps `policyVersion`), `hasPassword`, and accept `password` (8 to 200 characters; omit to keep the current one; required when turning `password` on; forgotten when `password` is off) |

CLI: `omee login --web`, `omee badge <slug> [on|off]`, `omee access set <slug> --methods magic,otp,password,google [--password pw]`, `omee keys list|create <label>|revoke <id>`. `GET /.omee/me` on a site returns `{email, level, method}` with `method` one of `magic`, `otp`, `password`, `google`, `account` or `null`.

New quotas (also enforced by the dashboard, over-limit returns `403 quota_exceeded`): `MAX_SITES_PER_USER` (default 20) and `MAX_KEYS_PER_USER` (default 20).

## Limits

Each email can keep **5 MB of live files across all of its sites** (`ACCOUNT_QUOTA_BYTES`, default 5 MiB), checked while uploading and again at finalize and restore. Publishing over it returns `too_large`; `omee usage` shows the balance. Only the latest 3 versions of each site are kept so history cannot grow without bound. The per-site document store has its own limits (SPEC section 6.2) and is not counted here.

## Layout

| Path | What |
|---|---|
| `worker/` | the Cloudflare Worker: static hosting, gate, control-plane API, `AppDB` Durable Object |
| `cli/` | the `omee` command |
| `skill/omee/` | agent skill |
| `examples/rsvp/` | a page using the data API and live updates |
| `scripts/` | `setup.sh`, `e2e.sh`, deploy helpers |

One Worker is routed by `Host`: `{slug}.omee.io` serves a site, `auth.omee.io` the sign-in gate, `api.omee.io` the control plane, and `omee.io` the home page, `/llms.txt` and the owner dashboard (`/login`, `/sites`, `/keys`).

## Develop

```bash
npm ci
scripts/setup.sh --local-only     # writes worker/.dev.vars (gitignored)
npm test                          # unit/integration tests in the Workers runtime
npm run typecheck
scripts/e2e.sh                    # CLI -> publish -> restrict -> magic link / mock Google -> RSVP -> websocket
npm run dev                       # wrangler dev; sites at {slug}.localhost:8787 (add GOOGLE_MOCK=1 to worker/.dev.vars to try Google sign-in locally)
```

In local dev there is no mail provider: the sign-in code or link is printed to the Worker log and, for tests only, returned in the JSON of `POST /v1/auth/request-code` and `POST auth.localhost/access` when `Accept: application/json`. That never happens when `ROOT_DOMAIN` is not localhost.

## Deploy

Deploys run from GitHub Actions (`.github/workflows/deploy.yml`): every push to `main` that passes tests deploys to Cloudflare. **No secrets or environment-specific values are committed.** They live in the GitHub `Production` environment:

| Kind | Name | Notes |
|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | account-owned token with Workers, D1, R2 and zone DNS/route edit |
| secret | `CLOUDFLARE_ACCOUNT_ID` | |
| secret | `SESSION_SECRET` | 32+ random bytes, base64; rotating it signs everyone out |
| secret | `EMAIL_API_KEY` | Resend key. Without it no sign-in email is sent in production |
| secret | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional. Google OAuth web client (see [scripts/google-setup.md](scripts/google-setup.md)); no Google button unless both are set |
| variable | `D1_DATABASE_ID` | the `omee` D1 database id |
| variable | `ADMIN_EMAIL` | optional. Gets an email ("New omee signup: ...") whenever a new account is created. Needs `EMAIL_API_KEY` to actually send. Can be a send-only address. |
| variable | `GTM_CONTAINER_ID` | optional. Google Tag Manager container id (`GTM-XXXXXXX`, validated). When set, the home page (only) loads Google Tag Manager to count visits, skipped for Do Not Track / Global Privacy Control, and `/privacy` says so. Unset or invalid = no tag code anywhere. What the container fires is configured in GTM. Injected into `[vars]` by `scripts/render-config.sh` |
| variable | `ADMIN_LOGINS` | optional. Comma-separated emails you can sign in with that may open the usage panel at `/admin`. Falls back to `ADMIN_EMAIL` when unset |

One-time bootstrap (idempotent): `scripts/setup.sh` creates the D1 database and R2 bucket, applies migrations and adds the wildcard DNS record, then `scripts/sync-github-env.sh` pushes credentials and config into the GitHub environment. R2 must be enabled once in the Cloudflare dashboard.

`routes` and the D1 id are injected at deploy time by `scripts/render-config.sh` (`wrangler dev` rewrites the Host header to the first route's host, so routes are kept out of `wrangler.toml`).

## Security notes

Constant-time HMAC verification; tokens stored only as SHA-256; magic links are consumed by `POST` only (mail scanners prefetch `GET`); the redirect target is decided in one function (`resolveReturn`); every state-changing request and websocket upgrade is same-origin checked; all SQL is parameterised and field paths are regex-validated; sites live on separate hosts so cookies and storage are never shared.
