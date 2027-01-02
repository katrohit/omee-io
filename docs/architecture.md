# Architecture

How omee works and why it is built this way. For commands and API calls see [reference.md](reference.md); for the browser dashboard see [dashboard.md](dashboard.md). When this file and the code disagree, the code is right: please fix this file.

## Overview

One Cloudflare Worker serves everything and picks a handler from the request's host (`worker/src/index.ts`):

| Host | Serves | Code |
|---|---|---|
| `{slug}.ROOT_DOMAIN` | a published site, and its page API under `/.omee/*` | `sites.ts` |
| `auth.ROOT_DOMAIN` | viewer sign-in, magic links, Google callback, CLI device login | `auth.ts`, `oauth.ts` |
| `api.ROOT_DOMAIN` | control-plane REST API for the CLI and agents | `api.ts` |
| `ROOT_DOMAIN` | dashboard, then the home page, `/llms.txt`, installer and CLI | `dashboard.ts`, `home.ts` |

`www` redirects to the root host. Hosts listed in `ORIGIN_PASSTHROUGH` go to their own DNS origin. Locally the same layout runs on `*.localhost:8787`.

State lives in three places:

| Store | Holds |
|---|---|
| D1 | accounts, API keys, sites and their access settings, versions, sign-in state, rate-limit events (`worker/migrations/`) |
| R2 | site files, at `sites/{slug}/{versionId}/{path}`; uploads in progress at `sites/{slug}/pending/{uploadId}/` |
| Durable Object `AppDB` | one per site: its documents and live subscriptions, in SQLite (`app-do.ts`) |

The API and the dashboard call the same functions in `services.ts`, so each quota, validation and permission rule exists once. Times are Unix seconds in D1 and milliseconds in `AppDB`.

## Publishing

1. The client `PUT`s each file under an upload id. Files are staged in R2, and the storage quota is checked on every `PUT`.
2. `finalize` receives the full file list. Every file must exist with the stated size and SHA-256, and `.omee/app.json` must be valid, before anything goes live.
3. Files are copied to a new version prefix and `sites.current_version` is switched, so visitors never see a half-published site. Publishing identical content is a no-op.
4. Old versions are pruned: the live version and the 3 newest are kept.

Restoring repeats the quota and rules checks, then switches `current_version` back.

**Serving.** `/` and extensionless paths resolve to `index.html`; a missing file falls back to the site's `404.html`. Public files are cached for 60 seconds, restricted ones are `private, no-store`. The "Built with omee" badge is added while serving HTML and never stored.

**Anonymous sites** belong to a placeholder account and expire after 24 hours. Expired sites read as gone at once; an hourly cron deletes their files and data. The claim token can publish to its one site and nothing else. Claiming sets the real owner and removes the expiry.

## Who can see a site

A site is `public` or `restricted`. One function, `canAccess` in `site.ts`, decides whether an email may enter a restricted site. The sign-in pages, the Google callback, the session handoff and every later request all use it:

- The owner passes by any method that proves their address, so owners cannot lock themselves out. The site password proves nothing about the address typed with it, so it never signs anyone in as the owner.
- Anyone else must be on `allowed_emails` or `allowed_domains`, and must have signed in with a method the site allows: `magic`, `otp`, `password` or `google`.

Site settings are read from D1 on every request and deliberately not cached, so an access change applies to the next request everywhere.

Each site has a `policy_version`, raised on every access change and on claiming. Session cookies and websockets carry the version they were issued under and stop working when it changes.

## Sign-in

Every method except the site password proves one thing, a lowercased email address, and all end in the same handoff. The same address through Google or a link is the same person; there is nothing to link.

| Method | How it is checked |
|---|---|
| Magic link | 32 random bytes, stored as SHA-256, single use, 15 minutes |
| Emailed code | 6 digits, stored as an HMAC, single use, 10 minutes, 5 guesses |
| Site password | shared per site, PBKDF2-SHA256 with its own salt; the email must also be on the lists, but is not verified: anyone with the password can enter as any invited address, though never as the owner |
| Google | OAuth code flow with state, nonce, PKCE and a browser-binding cookie; the ID token's signature and claims are verified, and `email_verified` must be true |

Opening a magic link only shows a Continue button. The `POST` behind it uses the token, because mail scanners open links.

### From the auth host to a cookie

Cookies are never shared between hosts. After sign-in on `auth.`:

1. The Worker signs a handoff token (HMAC with `SESSION_SECRET`): email, method, destination host and `policy_version`, valid 60 seconds and usable once.
2. The browser is redirected to the destination with that token.
3. The destination checks it, runs the access check again and sets its own host-only cookie.

| Cookie | Host | Lifetime | Revoked by |
|---|---|---|---|
| `__Host-omee_s` | one site | 30 days, stateless | any access change on that site (`policy_version`) |
| `__Host-omee_a` | `ROOT_DOMAIN` | 14 days, sliding | its row in `account_sessions` (log out, log out everywhere) |
| `__Host-omee_oauth` | `auth.` | 10 minutes | the end of that Google sign-in |

`cookies.ts` is the only place that names, sets or reads a cookie. A page on one site can set cookies for the whole domain, so without the prefix it could plant its own session in a visitor's browser and have another site, or the dashboard, accept it. Browsers take a `__Host-` cookie only from its own host and only over https. Local development runs on plain http, where the names have no prefix.

Each token carries a `typ`, so one kind is never accepted as another. The dashboard's "open site" button uses the same handoff to sign the owner in to their own site.

### Command line and agents

- `omee login <email>` exchanges an emailed 6-digit code for an API key.
- `omee login --web` is a device flow: the CLI polls while a person signs in elsewhere. The key is returned once.
- API keys start with `omee_`, are stored as SHA-256 and work only on the API host, never on site hosts.

An account is created the first time someone signs in to the dashboard or CLI. Signing in to view a site creates nothing.

## Site data

Pages read and write JSON documents at `/.omee/data/{collection}[/{id}]` on their own host. Every write goes through one method, `AppDB.write`, which checks permission, validates, rate-limits, stores and notifies subscribers. A Durable Object handles writes one at a time, so they have a single order.

### Rules

`.omee/app.json`, published with the site, declares the collections. Each action has a level:

| Level | Who |
|---|---|
| `public` | anyone who can open the site |
| `viewer` | signed-in viewers and the owner; on a public site, everyone |
| `own` | update and delete only: the person who created the document, and the owner |
| `owner` | the site owner |
| `none` | nobody through the page |

Defaults are `viewer` for read and create, `owner` for update and delete. A collection missing from the file is owner-only. Collections may also set `fields` (type, required, length and range checks), `strict` (reject unknown fields) and `rateLimit` (such as `30/min`, per viewer or IP address).

The owner's API key and the dashboard bypass access levels and rate limits, but field checks still apply.

### Requests

| Request | Effect |
|---|---|
| `GET {col}` | list, with `where`, `orderBy`, `limit` (default 50, max 200) and `cursor` |
| `GET {col}/{id}` | read one |
| `POST {col}` | create, `{id?, data}` |
| `PUT {col}/{id}` | replace or create |
| `PATCH {col}/{id}` | shallow merge; arrays are replaced whole |
| `DELETE {col}/{id}` | delete |

`where` is URL-encoded JSON, a list of up to 10 `[field, op, value]` with `== != < <= > >= in array-contains`. Send `If-Match: <version>` on a write to refuse overwriting someone else's change (`412 version_mismatch`).

Limits: 256 KiB per document, 25,000 documents per collection, 100,000 per site.

### Live updates

A page opens a websocket at `/.omee/ws`:

```
→ {"t":"sub","sid":"s1","col":"entries","where":[...],"orderBy":"createdAt:asc","limit":100}
← {"t":"snapshot","sid":"s1","records":[...]}
← {"t":"change","sid":"s1","kind":"added|modified|removed","record":{...}}
← {"t":"error","sid":"s1","code":"forbidden"}
```

There are also `unsub` and `ping`/`pong`. A socket can hold 20 subscriptions. Nothing is replayed after a disconnect: reconnect, subscribe again and use the new snapshot. Sockets use Durable Object hibernation, so subscriptions are stored in SQLite, not memory. An access change closes a site's open sockets; a rules change drops subscriptions that lost read access.

## Security decisions

- **Uploaded HTML is untrusted.** Each site has its own host, so sites cannot read each other's cookies or storage, or the dashboard's, and the `__Host-` prefix stops them planting cookies there.
- **Same origin only.** Writes and websocket upgrades on a site must carry that site's `Origin`. Site hosts send no CORS headers.
- **Redirect targets are decided in one place:** `resolveReturn` for sites and `resolveAccountReturn` for the dashboard (`redirects.ts`).
- **The sign-in form does not reveal who is invited.** Allowed and refused addresses get the same page, and email is sent after the response. Password attempts always run a hash.
- **Sign-in rate limits count every attempt,** allowed or not. (A collection's `rateLimit` counts accepted writes.)
- **Dashboard changes** need a `POST` with the right `Origin` and a form token bound to the session and path. Someone else's site and a missing site return the same 404.
- **SQL is parameterised.** Field paths are validated and bound, never joined into a query.
- **Document text is unsafe to render as HTML.** The dashboard escapes it; page authors must use `textContent`.
- **Local shortcuts cannot reach production.** Returning sign-in codes in responses and the mock Google provider both require a `localhost` root domain.

## Not supported

Server-side code per site, custom domains per site, file uploads from a page, teams and billing. The `sites.extra_hosts` column is reserved for custom domains and is always empty today.
