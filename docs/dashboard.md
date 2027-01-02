# Owner dashboard

Served by the same Worker on the root domain (`https://omee.io`). Plain server-rendered pages plus one small `/assets/app.js` and `/assets/app.css`; no framework or build step. How sign-in works underneath: [architecture.md](architecture.md).

## Look and layout

Every signed-in page shares one shell: a left sidebar (New site, the Sites and API keys groups, Admin for operators, your storage use as a quota bar, your email and Sign out) and a top bar with **Copy install prompt for your agent** and your initials. On small screens the sidebar is the existing drawer. Tokens: warm off-white canvas, white cards on hairline borders, one indigo accent, an emerald dot for public and an amber dot for restricted sites, monospace for slugs, URLs, version ids and CLI lines, tabular numerals on metrics. Geist and JetBrains Mono are used when installed; the CSP allows no webfonts, so otherwise the system fonts show. Only things the product really has are shown: there is no activity feed, realtime counter, plan name, search box, JSON export or document drawer.

## Signing in

`/login` offers **Continue with Google** (when configured) and an **email link**. Anyone with a verified email may sign in; the first sign-in creates the account (the only sign-up). Both paths run through the central auth host (`auth.omee.io`) and end with a short-lived handoff to `/session`, which sets the `omee_a` cookie (host-only, `HttpOnly`, `SameSite=Lax`, 14 days, sliding). Sessions are rows in D1, so they are revocable: `Log out` ends this session, `Log out everywhere` ends all of them.

The same email by Google or by link is the same account. There is no linking step.

## Routes

| Route | What |
|---|---|
| `/` | signed out: landing with "Sign in"; signed in: redirects to `/sites` |
| `/login`, `/session`, `/logout`, `/logout-all` | sign in, receive the handoff, sign out |
| `/sites` | your sites as cards (status badge, version, document count, Open / Copy URL / Manage), a Quick CLI block and a "New site" form; with no sites yet, a "Publish your first site" card (the `/connect` content) |
| `/connect` | "Connect an agent": the copy-prompt for your agent, the install line and a link to `/llms.txt`; linked from the sidebar |
| `/sites/{slug}` | overview with tabs: Overview, Access, Data, Versions, Settings |
| `POST /sites/{slug}/publish` | publish pasted HTML as the site's `index.html` |
| `/sites/{slug}/open` | open the site as yourself, without signing in again |
| `/keys` | API keys: list, create, revoke |

Everything except `/`, `/login`, `/session` and assets requires a session, otherwise it redirects to `/login?next=<path>` (only same-site paths are honoured).

## Tabs

- **Overview**: address, last published, and a **Publish a page** box. Pasting HTML publishes it as a normal version containing one file, `index.html` (up to 512 KB), replacing everything live; the previous version stays under Versions. It uses the same storage quota as a command-line publish. A site created in the dashboard starts with a small starter page so its link never shows an error; sites created through the API start empty.
- **Access**: a Public / Restricted switch, allowed emails and domains (one per line), sign-in methods (email link, Google; at least one), and an optional invite email to newly added addresses. Saving uses the same code as `PATCH /v1/sites/{slug}/access`: lists are replaced and every existing viewer session is invalidated. The owner is always allowed and cannot be removed.
- **Data**: collections with counts, documents (50 per page), edit as JSON (saved with `If-Match` on the shown version; a stale version shows the current value instead of overwriting), delete with a confirm page, and a "New document" form. Collection rules do not apply to the owner.
- **Versions**: history with Restore (confirm page). Only the latest 3 versions are kept.
- **Settings**: **omee badge** (shown or hidden, a preview of how it looks in the page corner, and one button to flip it; live on the next page load, no republish; the Overview tab shows its state too), the rules from `.omee/app.json` (read-only; change them by republishing) and **Delete site**, which requires typing the slug and removes the database rows, the stored files and the site's data.
- **Keys** (`/keys`): label, key prefix, created, last used and status. A new key is shown once on the response and never again. Revoking takes effect on the next API call. The page also has copyable CLI install lines, the agent prompt, a **Usage** card (storage against your quota, versions kept per site) and your account email.

## Security model

- **CSRF**: every state change is a `POST` that must carry the dashboard's own `Origin` and a per-form token derived from the session. No state change happens on `GET` (`/open` only mints a 60 second token and still needs a session and ownership).
- **Authorization**: every route loads the site by slug and requires you to be its owner. An unknown site and someone else's site both return the same `404`. The actor is always the session's email, never a form field.
- **Escaping and headers**: all values are treated as untrusted content (document data especially) and escaped; JSON is shown as text. Pages send a strict CSP (`default-src 'none'`, scripts and styles only from `'self'`, `frame-ancestors 'none'`), `Cache-Control: no-store`, `Referrer-Policy: same-origin` and `X-Content-Type-Options: nosniff`.
- **Cookies**: the dashboard cookie is never valid on a site host and a site cookie is never valid on the root domain (different `typ`, host-only, `__Host-` prefix).
- **Rate limits**: sign-in links share the gate's limits; key creation 10/hour per user; site creation 20/hour per user; device login 20/hour per IP.

## Quotas

| Limit | Default | Setting |
|---|---|---|
| Sites per account | 20 | `MAX_SITES_PER_USER` |
| Active API keys per account | 20 | `MAX_KEYS_PER_USER` |
| Files per publish | 200 | fixed |
| Live files per email, all sites | 5 MB | `ACCOUNT_QUOTA_BYTES` |

Going over a limit shows a clear message in the dashboard and returns `403 quota_exceeded` (or `413 too_large` for storage) from the API, because both use the same code.
