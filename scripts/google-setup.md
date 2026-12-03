# Google sign-in setup (one time)

omee uses one Google OAuth client for everything (viewer gate, owner login, `omee login --web`). Google does not allow wildcard redirect URIs, which is why all of them go through the central auth host.

## 1. Create the OAuth client

In Google Cloud Console, in a project you control:

1. **APIs & Services → OAuth consent screen**. User type External. Fill in:
   - App name and user support email.
   - Application home page: `https://omee.io`
   - Privacy policy and terms links: omee serves `https://omee.io/terms` (terms of service) and `https://omee.io/abuse` (report abuse). There is no separate privacy-policy page yet, so use `https://omee.io/terms` for both until one is added.
   - Authorized domain: `omee.io`.
2. **Scopes**: add only `openid` and `email`. Both are non-sensitive, so the consent screen can be set to **In production** without Google's app verification. (Remove any other scope Google pre-adds.)
3. **Publishing status**: click **Publish app** so any Google account can sign in, not just test users.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**, application type **Web application**.

## 2. Authorized redirect URIs

The redirect URI is exact and constant: `https://{AUTH_HOST}/oauth/google/callback`.

| Environment | Authorized redirect URI |
|---|---|
| Production | `https://auth.omee.io/oauth/google/callback` |
| A staging host (if you have one) | `https://auth.<staging-root>/oauth/google/callback`, i.e. `https://{AUTH_HOST}/oauth/google/callback` for that deployment |

Add each as its own entry. No trailing slash, no spaces, no wildcards. Google requires a public domain, so `*.localhost` is rejected.

## 3. Secrets

Never commit these. Keep them out of the repo, logs and chat.

- Production: store `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the GitHub `Production` environment (`scripts/sync-github-env.sh` pushes them from your gitignored `.dev.vars` files). The deploy workflow uploads them with the Worker. Or by hand: `wrangler secret put GOOGLE_CLIENT_ID` and `wrangler secret put GOOGLE_CLIENT_SECRET`.
- If either one is unset, no Google button is shown and `/oauth/google/*` returns 404; magic links keep working.

## 4. Local development

Google only accepts `http://localhost` (with a port) as a local redirect, which does not fit omee's `auth.localhost:8787` host. Use the mock provider instead: in `worker/.dev.vars` set

```
GOOGLE_MOCK=1
```

The mock replaces only the call to Google with a plain page where you type an email and tick "Verified". State, the binding cookie, PKCE, access checks and handoffs run unchanged. It is honoured only when `ROOT_DOMAIN` is a `localhost` host; in production the mock routes return 404 even if the variable is set.

## 5. Verify once after deploy

Real Google is checked by hand once; everything else is covered by the mock and fixture tests.

1. Restrict a site to one invited Google address (`omee access set <slug> --mode restricted --emails you@gmail.com`).
2. Open the site, choose **Continue with Google**, and sign in with the invited account: you should land on the site.
3. Repeat with a different Google account: you should see "No access" naming that address, and nothing is created for it.
