---
name: omee
description: Publish a folder or site to a live URL, make it private or invite-only by email, and store data for a page (a small database with live updates). Use when asked to "publish this site", "host this", "put this online", "share this page", "make it private / invite only", or "store data for this page" (RSVPs, comments, votes, a shared list).
---

# omee

Hosting for what you build. One command publishes a folder and returns a URL. Pages can be limited to invited emails, and can read and write a small per-site database with live updates.

## Install and sign in (once)

```bash
curl -fsSL https://omee.io/install.sh | sh   # installs `omee` to ~/.local/bin, needs Node 20+
# no install allowed? curl -fsSL https://omee.io/omee.mjs -o omee.mjs; then use `node omee.mjs` for `omee`
# no Node at all? Use the REST API with curl: https://omee.io/llms.txt, section "No Node? Use curl and the REST API"
omee whoami                     # already signed in? then skip the rest
omee login <email>              # emails a 6-digit code
omee login <email> --code 123456   # after the human reads you the code
omee login --web                # on a remote box: prints a URL and code; the human signs in (Google or email link) in any browser
```

Ask the human for the code from their email, or use `omee login --web` when you run somewhere the human can't read your terminal and a browser is available elsewhere. Credentials are stored in `~/.omee/credentials`. If the environment already provides `OMEE_API_KEY` (CI, sandboxes, a key the human made at omee.io/keys), skip login: the CLI uses that variable in preference to the file. **Never print, log or paste the API key.**

## No account? Publish anonymously

If you are not signed in and the human just wants to see it live, skip login and run `omee publish ./dist`. It creates an **anonymous site**: public, random three-word slug, up to 2 MB, **deleted after 24 hours unless claimed**. The output ends with `url=`, `anonymous=true expires=<time>` and `claim=<link>`.

- Always tell the human the url **and** that it expires in 24 hours. To keep it they open the `claim=` link, sign in and press Claim. The claim link is a secret: show it only to them; never log or commit it.
- Or `omee login <email>` then `omee publish` again from the same folder: the anonymous site is claimed into the account automatically and becomes permanent.
- Anonymous sites always show a small "Built with omee" badge in the corner. After claiming, the owner can hide it (see "The omee badge").
- Re-running `omee publish` in the same folder updates the same anonymous site. Custom slugs, access control and API keys need an account. At most 5 new anonymous sites per hour per IP.
- No CLI? `POST https://api.omee.io/v1/anonymous/sites` returns `claimToken`, `claimUrl`, `expiresAt`; use the token as the Bearer for the usual file PUTs and finalize on that slug. See https://omee.io/llms.txt.

## Publish

```bash
omee publish ./dist             # first run creates a site; last line is  url=https://<slug>.omee.io/
omee publish ./dist             # run again to update the same site (slug is kept in .omee/state.json)
```

Tell the human the URL from the `url=` line. Files at the folder root: `index.html` serves at `/`, `docs/index.html` at `/docs`, and `404.html` is used for missing pages. Limits: 200 files per publish, and **5 MB of live files per email across all of its sites** (`omee usage` shows what is used). Publishing over the limit fails with `too_large`. Only the latest 3 versions of each site are kept.

## The omee badge

Every page gets a small "Built with omee" link in the bottom-right corner, added when the page is served (your files are not changed). It is on by default.

```bash
omee badge <slug>        # badge=on|off
omee badge <slug> off    # hide it on every page, live immediately, no republish
omee badge <slug> on     # show it again
```

Only hide it when the human asks. It cannot be hidden on an unclaimed anonymous site. Do not add your own copy of the badge to the HTML.

## Make a site private

```bash
omee access set <slug> --mode restricted --emails a@x.com,b@y.com
omee access set <slug> --mode restricted --domains example.com      # everyone at a domain
omee access get <slug>                                              # shows mode, emails, domains and methods
omee access set <slug> --mode public                                # open it again
omee access set <slug> --methods magic                              # turn Google sign-in off (also: google, otp, password, or a list like magic,otp)
omee access set <slug> --methods password --password 'a long shared phrase'   # one shared password for the site
```

- Methods: **magic** (emailed link), **otp** (emailed 6-digit code), **password** (one shared password), **google**. `magic` and `google` are on by default. An invited person only needs an email on the allowlist (or in an allowed domain), plus a Google account for Google.
- **password** is one shared password for everyone on the site (8 to 200 characters). Viewers still enter their email and must be on the lists, but the address is not checked, so anyone with the password can appear as any invited person: do not use it where it matters who wrote what. The owner cannot sign in with it. The password is needed to turn the method on; omit `--password` later to keep it, change it by passing a new one (that signs everyone out). Turning `password` off deletes it. **Ask the human what the password should be, and never print it back or commit it.**
- `--methods` changes only how people may sign in; mode and the lists stay as they are. At least one method must stay on, and the owner can always sign in from the dashboard.
- `access set` **replaces** the lists, so include everyone who should keep access. Any change signs everyone out; they sign in again with a fresh link.
- `--notify` also emails an invite to each newly added address. **Ask the human before using `--notify`**, and before inviting anyone at all.

## Data for the page

Add `.omee/app.json` to the folder before publishing. It declares which collections exist and who can do what. Anything not listed is owner-only.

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

Levels per action: `public` (anyone who can reach the page), `viewer` (a signed-in invited person, or the owner), `own` (update/delete only: the person who created the record), `owner`, `none`. Defaults: read `viewer`, create `viewer`, update `owner`, delete `owner`. On a public site `viewer` means everyone. `fields` is optional validation (`string number boolean array object`, `required`, `maxLength`, `min`, `max`); add `"strict": true` to reject unknown fields.

### From the page (same origin, paths are relative)

```js
// who am I?
const me = await (await fetch("./.omee/me")).json();   // {email, level: "anonymous"|"viewer"|"owner", method: "magic"|"otp"|"password"|"google"|"account"|null}

// create / read / update / delete
await fetch("./.omee/data/entries", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ data: { name: "Sam", attending: true } }) });
const { records, nextCursor } = await (await fetch(
  "./.omee/data/entries?orderBy=updatedAt:desc&limit=50&where=" +
  encodeURIComponent(JSON.stringify([["attending", "==", true]])))).json();
await fetch("./.omee/data/entries/ID", { method: "PATCH", headers: { "content-type": "application/json", "if-match": "1" },
  body: JSON.stringify({ data: { attending: false } }) });   // If-Match is optional; stale versions get 412
await fetch("./.omee/data/entries/ID", { method: "DELETE" });
```

Signing out: restricted pages have no account UI, so if a page should let viewers sign out, add a link to `/.omee/logout` (`<a href="/.omee/logout">Sign out</a>`). It clears the viewer's session cookie for that site and redirects to `/` (back to the sign-in gate on restricted sites). Show it only when `/.omee/me` returns a non-null `email`.

Records look like `{id, data, version, createdAt, updatedAt, createdBy}`. `where` ops: `== != < <= > >= in array-contains`. Errors look like `{error:{code,message}}` with codes `forbidden not_found conflict version_mismatch invalid too_large rate_limited quota_exceeded`.

### Live updates

```js
const ws = new WebSocket(new URL("./.omee/ws", location.href.replace(/^http/, "ws")));
const rows = new Map();
ws.onopen = () => ws.send(JSON.stringify({ t: "sub", sid: "s1", col: "entries", orderBy: "createdAt:asc", limit: 100 }));
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.t === "snapshot") { rows.clear(); m.records.forEach((r) => rows.set(r.id, r)); }
  if (m.t === "change") m.kind === "removed" ? rows.delete(m.record.id) : rows.set(m.record.id, m.record);
  // re-render here
};
ws.onclose = () => setTimeout(connectAgain, 2000);   // the server never replays: reconnect and send "sub" again
```

Up to 20 subscriptions per socket. `change.kind` is `added`, `modified` or `removed`. A full example is in `examples/rsvp/`.

### From the CLI

```bash
omee data list <slug> entries --where '[["attending","==",true]]' --limit 20
omee data set <slug> entries <id> --json '{"name":"Sam"}'        # replace
omee data update <slug> entries <id> --json '{"attending":false}' # shallow merge
omee data get <slug> entries <id>
omee data delete <slug> entries <id>
```

The CLI acts as the site owner, so it bypasses the page-side rules.

## Versions

```bash
omee versions <slug>
omee restore <slug> <versionId>
```

## Keys and the dashboard

Prefer the CLI for publishing. The human can also manage everything in a browser at https://omee.io (sign in with Google or an emailed link): their sites, access, data, versions and API keys.

```bash
omee keys list                  # id, label, key prefix, status (never the full key)
omee keys create <label>        # prints the key once; give it to the human or a CI secret store, never to a log
omee keys revoke <id>
```

## Rules

- **Escape visitor text before rendering.** Use `textContent`, never `innerHTML`, for anything from the data API.
- **Never store secrets in data.** Anyone allowed to read a collection can read everything in it.
- **Never print the API key** (or paste the output of `omee keys create` anywhere), and never commit `~/.omee/credentials`.
- **Ask before sending invites** (`--notify`) or adding people to a private site.
- Every command ends with a parsable line (`url=...`, `count=...`); on failure it exits non-zero and prints `error=<code>`.
