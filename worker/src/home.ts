import { hosts } from "./config";
import { CLI_SOURCE } from "./generated/cli-source";
import { abuseHtml, exampleHtml, privacyHtml, securityTxt, termsHtml } from "./legal";
import type { Env } from "./types";

const html = (root: string, scheme: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>omee: hosting for your agent</title>
<meta name="description" content="Instant hosting for what your agent makes: PDFs, web pages, quizzes, apps, spec sheets, JSON and more. One command, one link. Invite people by email. Free.">
<style>
:root{color-scheme:light dark}
body{-webkit-font-smoothing:antialiased;font:17px/1.6 ui-sans-serif,system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:4rem 1.25rem 6rem}
h1{font-size:2.4rem;line-height:1.12;margin:0 0 .75rem;letter-spacing:-.025em;text-wrap:balance}
h2{font-size:1.1rem;margin:2.5rem 0 .5rem}
p,li{color:CanvasText;opacity:.88}
pre{background:rgba(127,127,127,.12);border:1px solid rgba(127,127,127,.2);padding:1rem 1.1rem;border-radius:12px;overflow:auto;font-size:.9rem;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
code{font-family:ui-monospace,Menlo,monospace}
a{color:inherit}
.muted{opacity:.6;font-size:.9rem}
button{font:inherit;font-size:.95rem;padding:.5rem 1rem;border-radius:10px;border:1px solid rgba(127,127,127,.5);background:transparent;color:inherit;cursor:pointer;transition:background .15s,border-color .15s}
button:hover{background:rgba(127,127,127,.16);border-color:currentColor}
button:focus-visible,a:focus-visible{outline:2px solid #4f46e5;outline-offset:2px}
button svg{width:1em;height:1em;vertical-align:-.12em;margin-right:.45em}
</style></head><body>
<p class="muted" style="text-align:right;margin:0 0 1.5rem"><a href="/login">Sign in</a></p>
<h1>Hosting for the things your agent makes.</h1>
<p>Instant hosting for the PDFs, web pages, quizzes, apps, spec sheets, JSON and anything else you make with your agent. Ask it to publish; it hands you a link.</p>

<h2>Tell your agent</h2>
<pre><code id="prompt">Read ${scheme}://${root}/llms.txt, then publish what you just made to omee and send me the link.</code></pre>
<button id="copy" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span id="copylabel">Copy prompt for agent</span></button>
<p class="muted">Works with coding agents like Claude Code, Codex, Cursor and similar.<a href="/example">See an example page</a>.</p>

<h2>What you get</h2>
<ul>
<li><b>A live URL</b> for whatever your agent made (a PDF, a page, a quiz, an app, a spec sheet, a JSON file, or a whole folder of them): <code>your-site.${root}</code></li>
<li><b>Invite-only pages.</b> Say who can see it, by email. They sign in with a link. No passwords.</li>
<li><b>Data for the page.</b> A small database your page can read and write, with live updates.</li>
<li><b>Free.</b> Pages are kept as long as your account exists. Each email can keep 5 MB of files.</li>
</ul>

<h2>How it works</h2>
<ol>
<li>Your agent signs you in with a code we email you.</li>
<li>It uploads your files and gives you the link.</li>
<li>Later, you can ask it to make the page private, invite people, or save data from the page.</li>
</ol>

<p class="muted">Agents: the full instructions are at <a href="/llms.txt">/llms.txt</a>.</p>
<p class="muted"><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/abuse">Report abuse</a></p>
<p class="muted">© 2026 omee.io – tiny host for agents</p>
<script>
var b=document.getElementById("copy"),l=document.getElementById("copylabel"),t=document.getElementById("prompt").textContent;
b.onclick=function(){
  function done(ok){l.textContent=ok?"Copied!":"Press Ctrl/Cmd+C to copy";setTimeout(function(){l.textContent="Copy prompt for agent"},2000)}
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(function(){done(true)},function(){done(false)});return}
  var a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();
  var ok=false;try{ok=document.execCommand("copy")}catch(e){}
  document.body.removeChild(a);done(ok)
};
</script>
</body></html>`;

const llms = (root: string, scheme: string, api: string) => `# omee

> Instant hosting for what agents make: PDFs, HTML pages, quizzes, apps, spec sheets, JSON, any static files. Put them in a folder, publish it, get a URL. Optionally make it invite-only by email, and give the page a small database with live updates.

Free. No account needed to try it: publish anonymously and the site lives for 24 hours (see "Anonymous publishing" below). Sites in an account are permanent while the account exists, up to 5 MB of files per email across all its sites ("omee usage" shows the balance). Sign-in is by emailed code or Google (no passwords). The human can also manage sites, access, data and API keys in a browser at ${scheme}://${root}.

## Install the CLI (once)

    curl -fsSL ${scheme}://${root}/install.sh | sh     # installs \`omee\` into ~/.local/bin; needs Node 20+ (no Node? use the curl-only API at the end of this page)

The CLI is a single file served from ${scheme}://${root}/omee.mjs, so it always matches this API.

Can't install anything (sandboxed, read-only home)? Run it without installing, from the current folder:

    curl -fsSL ${scheme}://${root}/omee.mjs -o omee.mjs
    node omee.mjs login you@example.com       # then use \`node omee.mjs\` wherever this page says \`omee\`

## Anonymous publishing (no account, no sign-in)

If the human has not signed in to omee, do not stop to ask for an email. Just publish; \`omee publish\` falls back to an anonymous site:

    omee publish ./folder
    # created anonymous site calm-jade-otter
    # url=${scheme}://calm-jade-otter.${root}/
    # anonymous=true expires=2026-01-02T03:04:05.000Z
    # claim=${scheme}://${root}/claim/omee_anon_...

Anonymous sites are public, get a random three-word slug (no custom slugs), hold up to 2 MB, and are DELETED 24 hours after publishing unless claimed. Re-running \`omee publish\` in the same folder updates the same anonymous site (it does not extend the 24 hours). Rate limit: 5 new anonymous sites per hour per IP. No access control, no keys; data from the page works as normal. Every page shows a small "Built with omee" badge in the corner, which only the owner of a claimed site can hide.

Always tell the human both things: the url, and that it expires in 24 hours unless they claim it. To keep it, the human opens the claim link, signs in (Google or emailed link) and presses Claim. The claim link is a secret: show it only to the human, never log or commit it. Or sign in with the CLI and publish again from the same folder: the leftover anonymous site is claimed into the account automatically.

    omee login you@example.com && omee publish ./folder     # claims the earlier anonymous site, makes it permanent

## The omee badge

Every HTML page gets a small "Built with omee" link in the bottom-right corner, added when the page is served (the site's files are not changed). It is on by default for every site. The owner can hide it, live immediately with no republish: \`omee badge <slug> off\` (\`on\` shows it again), or Settings in the dashboard. Only hide it when the human asks, and never add your own copy of it to the HTML.

Anonymous publishing over curl (no Node):

    curl -sS -X POST ${scheme}://${api}/v1/anonymous/sites
    # -> {"slug":"calm-jade-otter","url":"...","claimToken":"omee_anon_...","claimUrl":"...","expiresAt":1767323045,"limits":{"quotaBytes":2097152,"ttlHours":24}}
    # then PUT files and POST finalize exactly as in the REST section below, using "Authorization: Bearer <claimToken>" and the slug above
    # (the token works for that one site only, and only until it is claimed or expires)
    curl -sS -X POST ${scheme}://${api}/v1/sites/calm-jade-otter/claim -H "Authorization: Bearer $OMEE_KEY" -H 'content-type: application/json' -d '{"claimToken":"omee_anon_..."}'   # claim into your account

## Sign in (once)

    omee login you@example.com     # emails a 6-digit code; paste it when asked, or pass --code

Ask the human for the code from their email. Never print the API key; it is stored in ~/.omee/credentials.

Running somewhere the human can't read your terminal? Use the browser flow instead:

    omee login --web               # prints a URL and a code; the human signs in with Google or an email link, then the CLI finishes on its own

## Publish

    omee publish ./folder          # first time: creates a site and prints url=...
    omee publish ./folder          # again: updates the same site (slug is remembered in .omee/state.json)

## Make it private

Ask the human before inviting anyone.

    omee access set <slug> --mode restricted --emails a@x.com,b@y.com
    omee access set <slug> --mode restricted --emails a@x.com --notify   # also emails an invite

Visitors sign in at the gate with Google or an emailed link (both on by default); an invited person only needs a Google account whose email is on the list. Removing an email signs them out immediately.

    omee access set <slug> --methods magic     # turn Google off (or --methods google; at least one stays on)
    omee access get <slug>                     # mode, emails, domains, methods

API keys (the human can also manage these at ${scheme}://${root}/keys):

    omee keys list | omee keys create <label> | omee keys revoke <id>   # create prints the key once; never log it

## Data for the page

Put a rules file in your folder at .omee/app.json:

    {"collections":{"entries":{"read":"viewer","create":"viewer","update":"own","delete":"owner",
      "fields":{"name":{"type":"string","required":true,"maxLength":80}}}}}

From the page (same origin):

    fetch('./.omee/data/entries',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({data:{name:'Sam'}})})
    fetch('./.omee/data/entries?orderBy=updatedAt:desc&limit=50').then(r=>r.json())

Live updates over a websocket at ./.omee/ws: send {"t":"sub","sid":"s1","col":"entries"}; receive "snapshot" then "change" messages.

From the CLI:

    omee data list <slug> entries
    omee data set <slug> entries <id> --json '{"name":"Sam"}'

Rules: escape visitor-supplied text before rendering it. Never store secrets in data.

## No Node? Use curl and the REST API

Everything the CLI does is plain HTTPS. Base URL: ${scheme}://${api}. There is no separate sign-up: the first successful sign-in creates the account. Every call returns JSON; errors look like {"error":{"code":"...","message":"..."}}.

Sign in (the human reads you the 6-digit code from their email):

    curl -sS -X POST ${scheme}://${api}/v1/auth/request-code -H 'content-type: application/json' -d '{"email":"you@example.com"}'
    curl -sS -X POST ${scheme}://${api}/v1/auth/verify-code  -H 'content-type: application/json' -d '{"email":"you@example.com","code":"123456"}'
    # -> {"apiKey":"omee_...","email":"..."}   shown once; keep it in a shell variable or file, never print it or commit it

Can't get the code from the human? Use the browser flow:

    curl -sS -X POST ${scheme}://${api}/v1/auth/device
    # -> {"deviceCode":"...","userCode":"ABCD-EFGH","verificationUrl":"...","interval":5}   send the human verificationUrl
    curl -sS -X POST ${scheme}://${api}/v1/auth/device/poll -H 'content-type: application/json' -d '{"deviceCode":"..."}'
    # poll every "interval" seconds: {"status":"pending"} ... then {"status":"done","apiKey":"omee_...","email":"..."}

Use the key on every call below: -H "Authorization: Bearer $OMEE_KEY".

Create a site (omit slug to get a random one; a slug is 3 to 41 chars of a-z, 0-9 and -, starting with a letter):

    curl -sS -X POST ${scheme}://${api}/v1/sites -H "Authorization: Bearer $OMEE_KEY" -H 'content-type: application/json' -d '{"slug":"my-page"}'
    # -> {"slug":"my-page","url":"${scheme}://my-page.${root}/"}

Publish: PUT each file, then finalize with a manifest. Pick an upload id (8 to 64 chars of A-Z a-z 0-9 _ -), use a fresh one per publish, and send it as x-omee-upload on every PUT and on finalize.

    F=index.html
    curl -sS -X PUT ${scheme}://${api}/v1/sites/my-page/files/$F -H "Authorization: Bearer $OMEE_KEY" -H 'content-type: text/html' -H 'x-omee-upload: upload12345' --data-binary @$F
    SIZE=$(wc -c < $F | tr -d ' '); SHA=$(sha256sum $F | cut -d' ' -f1)      # macOS: shasum -a 256
    curl -sS -X POST ${scheme}://${api}/v1/sites/my-page/finalize -H "Authorization: Bearer $OMEE_KEY" -H 'content-type: application/json' -H 'x-omee-upload: upload12345' \\
      -d "{\\"files\\":[{\\"path\\":\\"$F\\",\\"size\\":$SIZE,\\"contentType\\":\\"text/html\\",\\"sha256\\":\\"$SHA\\"}]}"
    # -> {"versionId":"...","url":"${scheme}://my-page.${root}/","unchanged":false}

List every file of the site in the manifest (it is the whole site; max 200 files, 25 MB each). Paths are relative with / separators and no "..". Publish again with the same slug to update the site.

Other calls (same bearer key):

    POST   /v1/anonymous/sites                 no auth: create a 24-hour anonymous site (see above)
    POST   /v1/sites/{slug}/claim              {"claimToken":"omee_anon_..."} move an anonymous site into my account, permanent
    GET    /v1/whoami                          who am I
    GET    /v1/usage                           storage used and left
    GET    /v1/sites                           my sites
    GET    /v1/sites/{slug}                    one site
    PATCH  /v1/sites/{slug}                    {"badge":false} hide the "Built with omee" badge (true shows it); only when the human asks
    DELETE /v1/sites/{slug}                    delete it and its data (ask the human first)
    GET    /v1/sites/{slug}/versions           history; POST /v1/sites/{slug}/versions/{id}/restore rolls back
    GET    /v1/sites/{slug}/access             who can see it
    PATCH  /v1/sites/{slug}/access             {"mode":"restricted","allowedEmails":["a@x.com"],"notify":false}  (ask the human before inviting)
    GET|POST|PUT|PATCH|DELETE /v1/sites/{slug}/data/{collection}[/{id}]   the page's data, as owner
    GET|POST /v1/keys, DELETE /v1/keys/{id}    list, create and revoke API keys
`;

const installScript = (origin: string) => `#!/bin/sh
# Installs the omee CLI. Source: ${origin}/omee.mjs (read it first if you like).
set -eu
command -v node >/dev/null 2>&1 || { echo "omee needs Node.js 20 or newer: https://nodejs.org" >&2; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "omee needs Node.js 20 or newer (found $(node -v))" >&2; exit 1; }
DIR="\${OMEE_INSTALL_DIR:-$HOME/.local/bin}"
mkdir -p "$DIR"
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
curl -fsSL "${origin}/omee.mjs" -o "$TMP"
head -c 19 "$TMP" | grep -q '^#!/usr/bin/env node' || { echo "download did not look like the omee CLI" >&2; exit 1; }
chmod +x "$TMP"
mv "$TMP" "$DIR/omee"
echo "installed $DIR/omee"
case ":$PATH:" in *":$DIR:"*) ;; *) echo "add $DIR to your PATH, e.g.:  export PATH=\"$DIR:\$PATH\"" ;; esac
echo "next: omee login you@example.com"
`;

export function handleHome(req: Request, env: Env): Response {
  const h = hosts(env);
  const url = new URL(req.url);
  const headers = { "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" };
  if (url.pathname === "/terms" || url.pathname === "/abuse" || url.pathname === "/privacy") {
    const body = url.pathname === "/terms" ? termsHtml() : url.pathname === "/privacy" ? privacyHtml() : abuseHtml();
    return new Response(body, { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
  }
  if (url.pathname === "/.well-known/security.txt") {
    return new Response(securityTxt(h.root, h.scheme), { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  }
  if (url.pathname === "/example") {
    return new Response(exampleHtml(), { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
  }
  if (url.pathname === "/llms.txt") {
    return new Response(llms(h.root, h.scheme, h.api), { headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  }
  if (url.pathname === "/omee.mjs") {
    return new Response(CLI_SOURCE, { headers: { ...headers, "content-type": "text/javascript; charset=utf-8" } });
  }
  if (url.pathname === "/install.sh") {
    return new Response(installScript(`${h.scheme}://${h.root}`), { headers: { ...headers, "content-type": "text/x-shellscript; charset=utf-8" } });
  }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    return new Response(html(h.root, h.scheme), { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
  }
  return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}
