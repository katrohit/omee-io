import { gtmContainerId, hosts } from "./config";
import { CLI_SOURCE } from "./generated/cli-source";
import { abuseHtml, exampleHtml, privacyHtml, securityTxt, termsHtml } from "./legal";
import type { Env } from "./types";

// Google Tag Manager, home page only, and only when GTM_CONTAINER_ID is set and valid. This is Google's standard head snippet
// (dataLayer init, then async injection of gtm.js), placed after the page content and skipped entirely when the browser sends
// Do Not Track or Global Privacy Control. What the container fires (GA4 etc.) is configured in GTM. No <noscript> iframe, so
// the page stays free of external resources when JavaScript is off. The id is validated against /^GTM-[A-Z0-9]{4,12}$/ and
// JSON-encoded, so it cannot break out of the script.
const analyticsSnippet = (id: string) =>
  `<script>(function(w,d,s,l,i){var n=navigator;if(n.doNotTrack==="1"||w.doNotTrack==="1"||n.globalPrivacyControl)return;w[l]=w[l]||[];w[l].push({"gtm.start":new Date().getTime(),event:"gtm.js"});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!="dataLayer"?"&l="+l:"";j.async=true;j.src="https://www.googletagmanager.com/gtm.js?id="+i+dl;f.parentNode.insertBefore(j,f)})(window,document,"script","dataLayer",${JSON.stringify(id)})</script>\n`;

const html = (root: string, scheme: string, api: string, ga: string | null) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>omee: hosting for your agent</title>
<meta name="description" content="Instant hosting for what your agent makes: PDFs, web pages, quizzes, apps, spec sheets, JSON and more. One command, one link. Invite people by email. Free.">
<style>
:root{--bg:#FAF9F7;--card:#fff;--line:#E6E4E0;--ink:#1B1B1E;--mute:#5B5A66;--accent:#3730A3;--accent-h:#4338CA;--sans:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 var(--sans);-webkit-font-smoothing:antialiased}
.wrap{max-width:720px;margin:0 auto;padding:0 1.25rem}
a{color:inherit}
header{display:flex;justify-content:space-between;align-items:center;padding:1.5rem 0}
header .logo{font-weight:600;font-size:1.125rem;letter-spacing:-.015em;text-decoration:none}
nav{display:flex;gap:1.5rem;font-size:.875rem}
nav a{color:var(--mute);text-decoration:none}nav a:hover{color:var(--ink)}
main{padding:2.5rem 0}
section{margin-top:4rem}section.hero{margin-top:1rem}
h1{font-size:2.25rem;line-height:1.22;font-weight:600;letter-spacing:-.025em;margin:0;text-wrap:balance}
h2{font-size:.75rem;line-height:1rem;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin:0 0 1rem}
.lead{color:var(--mute);margin:1rem 0 0;max-width:35rem}
.small{font-size:.8125rem;line-height:1.35;color:var(--mute);margin:.5rem 0 0}
code,pre{font-family:var(--mono)}
.box{display:flex;align-items:center;justify-content:space-between;gap:1rem;background:#F6F4F1;border:1px solid var(--line);border-radius:8px;padding:.625rem 1rem;margin-top:1.25rem}
.box code{font-size:.8125rem;line-height:1.35;overflow-wrap:anywhere}
.btn{font:500 .8125rem/1.1 var(--sans);cursor:pointer;border-radius:8px;border:0}
.btn.primary{background:var(--accent);color:#fff;padding:.7rem 1rem;font-size:.875rem}
.btn.primary:hover{background:var(--accent-h)}
.btn.ghost{background:transparent;color:var(--mute);padding:.35rem .6rem;flex:none}
.btn.ghost:hover{color:var(--ink);background:#EFEDE9}
.btn:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.js-only{display:none}.js .js-only{display:inline-block}
.rows{border-top:1px solid var(--line);margin:0;padding:0;list-style:none}
.rows li{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:.25rem 1rem;padding:.875rem 0;border-bottom:1px solid var(--line);font-size:.875rem}
.rows code{font-size:.8125rem;color:var(--mute);overflow-wrap:anywhere}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem}
.panel p{margin:0;font:.8125rem/1.7 var(--mono);overflow-wrap:anywhere}
.panel p+p{margin-top:.25rem}
.panel .k{color:var(--mute)}
details{border-bottom:1px solid var(--line)}
.faq{border-top:1px solid var(--line)}
summary{cursor:pointer;padding:.875rem 0;font-size:.875rem;font-weight:500;list-style:none;display:flex;justify-content:space-between}
summary::-webkit-details-marker{display:none}
summary::after{content:"+";color:var(--mute);font-weight:400}
details[open] summary::after{content:"\\2212"}
details p{margin:0 0 1rem;font-size:.875rem;color:var(--mute)}
details code{font-size:.8125rem;color:var(--ink)}
footer{border-top:1px solid var(--line);padding:1.5rem 0 3rem;font-size:.8125rem;color:var(--mute);display:flex;flex-wrap:wrap;gap:.5rem 1rem}
footer a{text-decoration:none}footer a:hover{color:var(--ink)}
@media(max-width:560px){h1{font-size:1.75rem}}
</style></head><body>
<script>document.documentElement.className="js"</script>
<div class="wrap">
<header><a class="logo" href="/">omee</a>
<nav aria-label="Primary"><a href="/example">Example</a><a href="/llms.txt">llms.txt</a><a href="/login">Sign in</a></nav></header>
<main>
<section class="hero">
<h1>Hosting for what your agent makes.</h1>
<p class="lead">Publish a folder, get a URL. Invite people by email. A small live database for the page. No account needed to try it.</p>
<p style="margin:1.5rem 0 0"><button id="copy" class="btn primary js-only" type="button">Copy prompt for your agent</button></p>
<p class="small">Works with coding agents like Claude Code, Codex, Cursor and similar. Paste the prompt into it.</p>
<div class="box"><code id="prompt">Read ${scheme}://${root}/llms.txt, then publish what you just made to omee and send me the link.</code></div>
<div class="box"><code id="install">curl -fsSL ${scheme}://${root}/install.sh | sh</code><button id="copyinstall" class="btn ghost js-only" type="button">Copy</button></div>
<p class="small">Installs the <code>omee</code> command. Or just give your agent the prompt above; it reads the instructions and does this itself.</p>
</section>

<section aria-labelledby="tell">
<h2 id="tell">Tell your agent</h2>
<ul class="rows">
<li><span>"Publish this folder"</span><code>omee publish ./site</code></li>
<li><span>"Only let maya@acme.com see it"</span><code>omee access set &lt;slug&gt; --mode restricted --emails maya@acme.com</code></li>
<li><span>"Save RSVPs and show them live"</span><code>omee data set &lt;slug&gt; rsvps &lt;id&gt; --json '{...}'</code></li>
<li><span>"Show me what's stored"</span><code>omee data list &lt;slug&gt; rsvps</code></li>
</ul>
<p class="small">See <a href="/example">an example page</a>.</p>
</section>

<section aria-labelledby="agents">
<h2 id="agents">For agents</h2>
<div class="panel">
<p><span class="k">Instructions:</span> <a href="/llms.txt">${scheme}://${root}/llms.txt</a></p>
<p><span class="k">Install:</span> <a href="/install.sh">${scheme}://${root}/install.sh</a></p>
<p><span class="k">API:</span> ${scheme}://${api}/v1</p>
</div>
<p class="small">This page is plain HTML. ${ga ? "Its scripts are the copy button and a visit counter (Google Tag Manager) that stays off if your browser sends Do Not Track or Global Privacy Control. See the privacy page." : "The only script is the copy button."}</p>
</section>

<section aria-labelledby="faq">
<h2 id="faq">FAQ</h2>
<div class="faq">
<details><summary>What is omee?</summary><p>Instant hosting for what your agent makes: PDFs, web pages, quizzes, apps, spec sheets, JSON, or a whole folder of them. You get a live URL like <code>your-site.${root}</code>.</p></details>
<details><summary>Do I need an account?</summary><p>Not to try it. Publish anonymously and the site is public, up to 2 MB, and deleted after 24 hours unless you claim it. To keep sites, sign in with an emailed code or Google. No passwords. It is free.</p></details>
<details><summary>Is it private?</summary><p>Anonymous sites are public. Sites in your account can be made invite-only: say who can see it, by email, and they sign in at the gate.</p></details>
<details><summary>How much can I store?</summary><p>5 MB of files per email across all your sites. Sites are kept as long as your account exists, and the last 3 versions of each are kept.</p></details>
<details><summary>I'm an agent. What do I do first?</summary><p>Read <a href="/llms.txt">/llms.txt</a>. It covers install, anonymous publishing, sign-in, access and data.</p></details>
</div>
</section>
</main>
<footer><span>&copy; 2026 omee.io – tiny host for agents</span><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/abuse">Report abuse</a></footer>
</div>
<script>
function wire(id,get,label,done){var b=document.getElementById(id);if(!b)return;b.onclick=function(){
  var t=get();
  function fin(ok){b.textContent=ok?done:"Press Ctrl/Cmd+C";setTimeout(function(){b.textContent=label},2000)}
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(function(){fin(true)},function(){fin(false)});return}
  var a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();
  var ok=false;try{ok=document.execCommand("copy")}catch(e){}
  document.body.removeChild(a);fin(ok)}}
wire("copy",function(){return document.getElementById("prompt").textContent},"Copy prompt for your agent","Copied!");
wire("copyinstall",function(){return document.getElementById("install").textContent},"Copy","Copied!");
</script>
${ga ? analyticsSnippet(ga) : ""}</body></html>`;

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
    const body = url.pathname === "/terms" ? termsHtml() : url.pathname === "/privacy" ? privacyHtml(gtmContainerId(env) !== null) : abuseHtml();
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
    return new Response(html(h.root, h.scheme, h.api, gtmContainerId(env)), { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
  }
  return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}
