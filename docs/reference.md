# Reference

Behaviour and API details, written for omee.io. On your own deployment, read your domain wherever it says `omee.io`.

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
  - **Password** (`password`): one shared password per site (8 to 200 characters), PBKDF2-SHA256 with a per-site salt in D1. The viewer must also be on the lists, but nothing checks that the address is theirs: anyone with the password can use any invited address, so do not rely on `own` rules or `createdBy` where this method is on. The owner's address is refused; owners sign in from the dashboard, or by link, code or Google. 10 tries per address per 15 minutes, 30 per IP. Changing it signs everyone out; turning the method off deletes it.
- **Owner login** (`omee.io/login`): anyone with a verified email; the first sign-in creates the account. Then manage sites in a browser at `https://omee.io` (sites, paste-in-a-page publishing, access, data, versions, the omee badge, API keys, delete). See [docs/dashboard.md](dashboard.md).

`omee login --web` lets an agent on a remote box get an API key while a person signs in in any browser.

For CI or a sandboxed agent, skip login: create a key at `omee.io/keys` (or `omee keys create <label>`) and set `OMEE_API_KEY=omee_...` in the environment. The CLI uses it in preference to `~/.omee/credentials`. Keep it in your secret store, never in the repo.

Google is optional: with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` unset there is no Google button and `/oauth/google/*` is 404. Setup: [scripts/google-setup.md](../scripts/google-setup.md). For local development Google only allows `http://localhost` redirects, so set `GOOGLE_MOCK=1` in `worker/.dev.vars`: a mock provider (only honoured when `ROOT_DOMAIN` is a localhost host) replaces the redirect to Google with a plain page where you type an email and tick "Verified".

### Signing out of a site

Viewers have no account page. Every site answers `GET /.omee/logout` on its own host: it clears that site's `__Host-omee_s` session cookie (host-only, so other sites are unaffected; plain `omee_s` in local development) and redirects to `/`; on a restricted site that lands back on the sign-in gate. Link to it from the page, e.g. `<a href="/.omee/logout">Sign out</a>`, and use `GET /.omee/me` to decide whether to show it. Sessions are stateless 30-day cookies, so logout only clears the cookie in that browser; to cut off a viewer everywhere, remove their email from the allowlist (their cookie fails immediately). On a public site there is no session to clear.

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

Each email can keep **5 MB of live files across all of its sites** (`ACCOUNT_QUOTA_BYTES`, default 5 MiB), checked while uploading and again at finalize and restore. Publishing over it returns `too_large`; `omee usage` shows the balance. Only the latest 3 versions of each site are kept so history cannot grow without bound. The per-site document store has its own limits ([architecture.md](architecture.md#site-data)) and is not counted here.

## Security notes

Constant-time HMAC verification; tokens stored only as SHA-256; magic links are consumed by `POST` only (mail scanners prefetch `GET`); the redirect target is decided in one function (`resolveReturn`); every state-changing request and websocket upgrade is same-origin checked; all SQL is parameterised and field paths are regex-validated; sites live on separate hosts so cookies and storage are never shared.
