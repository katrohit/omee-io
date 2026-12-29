# Self-hosting

Run omee on your own Cloudflare account and domain.

## You need

- A domain used only for omee, added as a zone in your Cloudflare account. It must be the zone itself (`example.com`), not a subdomain: omee serves sites at `{slug}.example.com`, and the root of the domain becomes the omee home page.
- R2 enabled once in the Cloudflare dashboard.
- A Cloudflare API token with Workers, D1, R2 and zone DNS/route edit, and your account id.
- A [Resend](https://resend.com) API key with your domain verified, so sign-in emails can be sent.
- Node 20+, `jq`, `curl`, `openssl`.

## Deploy

```bash
git clone https://github.com/katrohit/omee-io && cd omee-io
export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...
export EMAIL_API_KEY=...
scripts/deploy.sh example.com
```

It creates the D1 database, R2 bucket and DNS records, applies migrations, generates a session secret and deploys the Worker. Run it again to upgrade.

Set the same optional values on every run: `EMAIL_FROM`, `ADMIN_EMAIL`, `ADMIN_LOGINS`, and `GOOGLE_CLIENT_ID` with `GOOGLE_CLIENT_SECRET` ([Google setup](../scripts/google-setup.md)).

## Use it

```bash
curl -fsSL https://example.com/install.sh | sh
omee login you@example.com
omee publish ./site
```

The CLI downloaded from your domain talks to your deployment. If you already have the CLI from omee.io, set `OMEE_API=https://api.example.com` and sign in again.

## Before you open it to others

- Anyone with an email address can create an account, and anyone at all can publish a 24-hour anonymous site. Watch for phishing.
- `/terms`, `/privacy` and `/abuse` carry your domain but are omee.io's wording. Read and edit them (`worker/src/legal.ts`), and make sure `abuse@`, `security@` and `hello@` on your domain reach you.
- The bundled agent skill (`skill/omee/SKILL.md`) names omee.io. Change the address before giving it to your agents.

For deploys from GitHub Actions, see [deployment.md](deployment.md).
