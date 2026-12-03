# omee

Agent-friendly hosting with a tiny backend, on Cloudflare. An agent can, one command each:

1. publish a folder and get a URL,
2. make that site invite-only by email,
3. read and write app data from the page, with live updates,
4. read and write the same data from the CLI.

Invited viewers sign in with an emailed magic link. No passwords. Free. See [SPEC.md](SPEC.md) for the full design and [skill/omee/SKILL.md](skill/omee/SKILL.md) for the agent skill.

```bash
curl -fsSL https://omee.io/install.sh | sh      # single file, needs Node 20+; or: curl -fsSL https://omee.io/omee.mjs | node - <args>
omee login you@example.com
omee publish ./site                         # -> url=https://<slug>.omee.io/
omee access set <slug> --mode restricted --emails friend@example.com
```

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

One Worker is routed by `Host`: `{slug}.omee.io` serves a site, `auth.omee.io` the sign-in gate, `api.omee.io` the control plane, and `omee.io` a plain home page plus `/llms.txt`.

## Develop

```bash
npm ci
scripts/setup.sh --local-only     # writes worker/.dev.vars (gitignored)
npm test                          # unit/integration tests in the Workers runtime
npm run typecheck
scripts/e2e.sh                    # CLI -> publish -> restrict -> magic link -> RSVP -> websocket
npm run dev                       # wrangler dev; sites at {slug}.localhost:8787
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
| variable | `D1_DATABASE_ID` | the `omee` D1 database id |
| variable | `ADMIN_EMAIL` | optional. Gets an email ("New omee signup: ...") whenever a new account is created. Needs `EMAIL_API_KEY` to actually send |

One-time bootstrap (idempotent): `scripts/setup.sh` creates the D1 database and R2 bucket, applies migrations and adds the wildcard DNS record, then `scripts/sync-github-env.sh` pushes credentials and config into the GitHub environment. R2 must be enabled once in the Cloudflare dashboard.

`routes` and the D1 id are injected at deploy time by `scripts/render-config.sh` (`wrangler dev` rewrites the Host header to the first route's host, so routes are kept out of `wrangler.toml`).

## Security notes

Constant-time HMAC verification; tokens stored only as SHA-256; magic links are consumed by `POST` only (mail scanners prefetch `GET`); the redirect target is decided in one function (`resolveReturn`); every state-changing request and websocket upgrade is same-origin checked; all SQL is parameterised and field paths are regex-validated; sites live on separate hosts so cookies and storage are never shared.
