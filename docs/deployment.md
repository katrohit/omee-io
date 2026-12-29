# Continuous deployment with GitHub Actions

Deploys run from GitHub Actions (`.github/workflows/deploy.yml`): every push to `main` that passes tests deploys to Cloudflare. **No secrets or environment-specific values are committed.** They live in the GitHub `Production` environment:

| Kind | Name | Notes |
|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | account-owned token with Workers, D1, R2 and zone DNS/route edit |
| secret | `CLOUDFLARE_ACCOUNT_ID` | |
| secret | `SESSION_SECRET` | 32+ random bytes, base64; rotating it signs everyone out |
| secret | `EMAIL_API_KEY` | Resend key. Without it no sign-in email is sent in production |
| secret | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional. Google OAuth web client (see [scripts/google-setup.md](../scripts/google-setup.md)); no Google button unless both are set |
| variable | `D1_DATABASE_ID` | the `omee` D1 database id |
| variable | `ROOT_DOMAIN_ZONE` | optional. Your domain; default `omee.io` |
| variable | `EMAIL_FROM` | optional, for your own domain. Default `omee <login@your domain>` |
| variable | `ADMIN_EMAIL` | optional. Gets an email ("New omee signup: ...") whenever a new account is created. Needs `EMAIL_API_KEY` to actually send. Can be a send-only address. |
| variable | `GTM_CONTAINER_ID` | optional. Google Tag Manager container id (`GTM-XXXXXXX`, validated). When set, the home page (only) loads Google Tag Manager to count visits, skipped for Do Not Track / Global Privacy Control, and `/privacy` says so. Unset or invalid = no tag code anywhere. What the container fires is configured in GTM. Injected into `[vars]` by `scripts/render-config.sh` |
| variable | `ADMIN_LOGINS` | optional. Comma-separated emails you can sign in with that may open the usage panel at `/admin`. Falls back to `ADMIN_EMAIL` when unset |

One-time bootstrap (idempotent): `scripts/setup.sh` creates the D1 database and R2 bucket, applies migrations and adds the wildcard DNS record, then `scripts/sync-github-env.sh` pushes credentials and config into the GitHub environment. R2 must be enabled once in the Cloudflare dashboard.

`routes` and the D1 id are injected at deploy time by `scripts/render-config.sh` (`wrangler dev` rewrites the Host header to the first route's host, so routes are kept out of `wrangler.toml`).
