// /terms, /privacy and /abuse on the root host. Plain static HTML, no scripts.
import { THEME_CSS_BASE, THEME_CSS_FOOTER, themeFooter, themeHeader } from "./theme";

const UPDATED = "December 2026";

const CSS = `${THEME_CSS_BASE}
.doc{max-width:42rem}
.doc h1+p{margin-top:1rem}
.doc h2{font-size:1.125rem;line-height:1.4;font-weight:600;letter-spacing:-.01em;margin:2.5rem 0 .5rem;text-wrap:balance}
.doc p,.doc li{font-size:1rem;line-height:1.7}
.doc p{margin:0 0 1rem}
.doc .muted+p{margin-top:1.5rem}
.doc ul{margin:0 0 1rem;padding-left:1.125rem}
.doc li{margin:.375rem 0}
.doc a{color:var(--accent);text-decoration:underline;text-underline-offset:.2em;text-decoration-thickness:1px}
.doc a:hover{color:var(--accent-h);text-decoration-thickness:2px}
.doc code{font-size:.875em;background:#F6F4F1;border:1px solid var(--line);border-radius:4px;padding:.05em .35em;overflow-wrap:anywhere}
.doc .muted{color:var(--mute);font-size:.875rem;margin:.5rem 0 0}
a:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
${THEME_CSS_FOOTER}
@media(max-width:560px){h1{font-size:1.75rem}nav{gap:1rem}}`;

const page = (title: string, desc: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | omee</title>
<meta name="description" content="${desc}">
<style>
${CSS}
</style></head><body>
<div class="wrap">
${themeHeader}
<main class="doc">
${body}
</main>
${themeFooter}
</div>
</body></html>`;

export const termsHtml = () =>
  page(
    "Terms of Service",
    "The rules for using omee, in plain language.",
    `<h1>Terms of Service</h1>
<p class="muted">Last updated: ${UPDATED}</p>

<h2>1. The deal</h2>
<p>omee is a free service that hosts what people and their agents make: web pages, PDFs, quizzes, small apps, JSON and other static files. By using omee (including through the <code>omee</code> command line tool or an AI agent acting for you) you agree to these terms. If you don't, please don't use it.</p>

<h2>2. What omee does, and doesn't</h2>
<p>We serve the files you publish at a web address, optionally limited to the email addresses you invite, and give each site a small document store with live updates. We do not run your server-side code. We can't promise any particular outcome from the service, and it is offered as it is.</p>

<h2>3. Your account and your agent</h2>
<p>You sign in with a code sent to your email. Whoever controls that mailbox controls the account, so protect it. API keys are shown once and stored hashed; treat them like passwords and revoke any that leak. An agent acting with your key is acting as you: you are responsible for what it publishes.</p>

<h2>4. Your content</h2>
<p>It stays yours. You give us only the permission needed to store it, copy it between our servers, and serve it as you configured, which includes showing it to the people you invited. You promise you have the right to publish what you publish.</p>
<p>If you invite people, or store other people's information (for example RSVPs or comments) in a site's data, you are responsible for treating that information properly and lawfully. Don't store secrets or sensitive personal data there.</p>

<h2>5. What you may not publish</h2>
<ul>
<li>Anything illegal where you live or where it is served.</li>
<li>Phishing, malware, or pages built to trick people into handing over credentials or money.</li>
<li>Content that sexualises or endangers children.</li>
<li>Impersonation of a person, company or service, or fake records presented as real.</li>
<li>Spam, redirect or doorway pages, and bulk-generated pages made to game search engines.</li>
<li>Material you have no right to share, such as pirated software, games, media or other people's private data.</li>
<li>Anything that attacks or overloads omee or other people's systems.</li>
</ul>
<p>Creating extra accounts to get around a removal, suspension or limit is also against the rules.</p>

<h2>6. Limits</h2>
<p>omee is free, within limits. Today each email address can keep up to 5 MB of live files across all of its sites, and we keep a few recent versions of each site. Requests are rate limited. We may change limits, with reasonable care for sites already live.</p>

<h2>7. Removal and suspension</h2>
<p>We may remove content or suspend an account that breaks these terms, harms others, or puts the service at risk. When we can do so safely we will tell you why. We act on valid copyright complaints and may end accounts of repeat infringers. To report something, use <a href="/abuse">the abuse page</a>.</p>

<h2>8. Leaving</h2>
<p>You can delete your sites at any time with the CLI or API. If you stop using omee, ask us to close your account and we will delete the files and data stored for it. Backups clear out on their normal schedule.</p>

<h2>9. No warranty, limited liability</h2>
<p>omee is provided "as is", without promises about uptime or fitness for any purpose. Keep your own copy of anything that matters. To the extent the law allows, we are not liable for lost data, downtime, or indirect losses from using the service. Nothing here limits rights you have under law that cannot be waived.</p>

<h2>10. Changes</h2>
<p>We may update these terms. The date above changes when we do, and using omee after that means you accept the new version. For material changes we will make a reasonable effort to tell signed-in users.</p>

<h2>11. Privacy</h2>
<p>How we handle your information is in the <a href="/privacy">Privacy Policy</a>.</p>

<h2>12. Contact</h2>
<p>Questions about these terms: <a href="mailto:hello@omee.io">hello@omee.io</a>. Reports of abusive content: <a href="mailto:abuse@omee.io">abuse@omee.io</a>. Security problems in omee itself: <a href="mailto:security@omee.io">security@omee.io</a>.</p>`,
  );

export const privacyHtml = (analytics = false) =>
  page(
    "Privacy Policy",
    "What omee collects, why, who sees it, and how to delete it.",
    `<h1>Privacy Policy</h1>
<p class="muted">Last updated: ${UPDATED}</p>
<p>omee hosts what people and their agents publish. This page says what we collect when you use it, why, who can see it, and how to get it deleted. We keep it short because we collect little.</p>

<h2>1. What we collect</h2>
<ul>
<li><b>Your email address.</b> When you sign in, create an account, are invited to a site, or ask for a sign-in link or code. We lowercase it and store it with the date you first signed in.</li>
<li><b>Sign-in records.</b> Sign-in links, codes and API keys are stored only as one-way hashes, so we can check them but not read them back. Short-lived records tie a sign-in attempt to your browser. We also keep a list of your active sessions and API keys (a label you chose, the first characters of the key, and when it was created and last used).</li>
<li><b>What you publish.</b> The files of your sites and their recent versions, each site's access settings (the emails and domains you allowed), and any documents your sites store in their data.</li>
<li><b>Who wrote what.</b> Documents saved through a site's data store record the email of the signed-in person who wrote them, or, for anonymous writes on public sites, the network address they came from.</li>
${analytics ? `<li><b>Home page visits.</b> Only on the omee.io home page, Google Tag Manager and Google Analytics count visits: the page viewed, approximate location (country or city), device, browser and operating system, and a random identifier set by Google in a cookie. Details in section 3.</li>\n` : ""}<li><b>Technical data.</b> Your network (IP) address and basic request details, used for rate limiting and abuse prevention. Rate-limit counters are cleared after about a day. Our hosting provider also keeps standard request logs.</li>
</ul>
${analytics
    ? "<p>Apart from the home page visit counter described in section 3, we do not run advertising, analytics or tracking scripts. We do not build profiles, and we do not sell or rent your information.</p>"
    : "<p>We do not run advertising, analytics or tracking scripts, we do not build profiles, and we do not sell or rent your information.</p>"}

<h2>2. Signing in with Google</h2>
<p>If you choose "Continue with Google", we ask Google for the <code>openid</code> and <code>email</code> scopes only. From Google we use two things: your email address and whether Google has verified it. We use them to decide whether you may open a site or sign in to your account. We do not receive or store your name, photo, contacts, Drive or any other Google data, and we do not keep Google's tokens: they are used once during sign-in and discarded.</p>
<p>omee's use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

<h2>3. Cookies</h2>
<p>${analytics ? "We set only the cookies needed to keep you signed in, plus the Google Analytics cookies on the home page described below:" : "We set only the cookies needed to keep you signed in, and nothing for tracking:"}</p>
<ul>
<li><code>omee_a</code>: your account session on omee.io, up to 14 days.</li>
<li><code>omee_s</code>: your session on one invite-only site, up to 30 days. It works only on that site.</li>
<li><code>omee_oauth</code>: ties a Google sign-in to the browser that started it, 10 minutes.</li>
</ul>
<p>They are HttpOnly and sent only to the address that set them. Signing out ends the session.</p>
${analytics ? `<p><b>Visit counting on the home page.</b> The omee.io home page (and only that page) loads Google Tag Manager, which runs Google Analytics, to count visits. Google sets cookies named <code>_ga</code> and <code>_ga_</code> followed by an identifier, typically for up to two years, and receives the page viewed, your approximate location, device, browser and operating system. It is limited to page views: we send no emails, site names or other account information. Google says GA4 does not log or store IP addresses. Google processes this data under <a href="https://policies.google.com/privacy">its own privacy policy</a>. Google Tag Manager is not loaded on hosted sites, the dashboard, sign-in pages, this page or the other legal pages.</p>
<p>If your browser sends Do Not Track or Global Privacy Control, Google Tag Manager is not loaded at all. You can also block it in your browser or with an extension, or install Google's <a href="https://tools.google.com/dlpage/gaoptout">opt-out add-on</a>.</p>
` : ""}

<h2>4. How we use it</h2>
<p>Only to run the service: sign you in, serve your sites to the people you chose, keep the service secure and within its limits, answer reports of abuse, and send you the emails you asked for (sign-in links, codes, and invitations you or a site owner requested). We may email you about the service itself, such as a security issue. We tell the service operator when a new account is created.</p>

<h2>5. Who can see it</h2>
<ul>
<li><b>Site owners.</b> If you open an invite-only site, its owner can see that your email is on their list, and sees your email on documents you write to the site. If you publish a site, you can see who you invited.</li>
<li><b>Visitors.</b> Public sites and their files are visible to anyone with the link. Don't publish anything you want private on a public site.</li>
<li><b>Service providers.</b> We use Cloudflare to host and serve omee and store its data, Resend to deliver email, Google if you choose Google sign-in${analytics ? ", and Google Tag Manager and Google Analytics to count home page visits" : ""}. They process data only to provide those services to us.</li>
<li><b>Legal and safety.</b> We may disclose information if the law requires it, or to deal with serious abuse or protect people.</li>
</ul>

<h2>6. How long we keep it</h2>
<p>Account, sites and data are kept while your account exists. Deleting a site removes its files, versions and stored documents. Sessions expire as described above and can be revoked from the dashboard. Short-lived sign-in records expire within minutes and are cleaned up. Backups and provider logs clear on their normal schedules.</p>

<h2>7. Your choices</h2>
<ul>
<li>Delete any site yourself, from the dashboard or the CLI.</li>
<li>Revoke API keys and sign out of all sessions at any time at <a href="/keys">omee.io/keys</a>.</li>
<li>Remove someone's access, or your own information from a site you own, by editing its access list or its data.</li>
<li>Email <a href="mailto:hello@omee.io">hello@omee.io</a> to see what we hold about you, correct it, or have your account and everything stored for it deleted. Use the address you signed in with so we can check it is you.</li>
<li>Withdraw Google access at any time in your Google Account settings. We hold no Google tokens, so there is nothing further to revoke on our side.</li>
</ul>

<h2>8. Security</h2>
<p>Sign-in links, codes and keys are stored hashed, sessions are revocable, sites are served over HTTPS, and invite-only content is not served until you have signed in. No service is perfectly secure; report a weakness to <a href="mailto:security@omee.io">security@omee.io</a>.</p>

<h2>9. Children</h2>
<p>omee is not meant for children under 13, and we don't knowingly collect their information. If you think a child has given us theirs, tell us and we will delete it.</p>

<h2>10. Changes</h2>
<p>If we change this policy the date above changes, and for material changes we will make a reasonable effort to tell signed-in users.</p>

<h2>11. Contact</h2>
<p>Privacy questions and requests: <a href="mailto:hello@omee.io">hello@omee.io</a>. See also our <a href="/terms">Terms of Service</a>.</p>`,
  );

export const abuseHtml = () =>
  page(
    "Report abuse",
    "How to report abusive content hosted on omee.",
    `<h1>Report abuse</h1>
<p>omee hosts pages that people and their agents publish at <code>*.omee.io</code>. If something here is phishing, malware, spam, impersonation, copyright infringement, content that endangers children, or otherwise breaks our <a href="/terms">terms</a>, tell us and we will look at it.</p>

<h2>How to report</h2>
<p>Email <a href="mailto:abuse@omee.io">abuse@omee.io</a> and include:</p>
<ul>
<li>The full address of the page or file (for example <code>https://something.omee.io/page</code>).</li>
<li>What is wrong with it, in a sentence or two: phishing, malware, copycat of a brand, and so on.</li>
<li>Anything that helps us check quickly: a screenshot, the brand being imitated, where you came across the link.</li>
<li>For copyright: what the work is, where the original lives, and that you are the owner or act for them.</li>
</ul>
<p>You don't need an omee account to report. Please don't open or share suspected malware links more than you need to.</p>

<h2>What happens next</h2>
<p>A person reads each report. If the content breaks the rules we take it down, and we may suspend the account that published it. Where it is safe and useful, we tell the publisher why. We may not be able to reply to every report individually.</p>

<h2>Other contacts</h2>
<p>For a security problem in omee itself, email <a href="mailto:security@omee.io">security@omee.io</a> rather than posting it publicly. For anything else: <a href="mailto:hello@omee.io">hello@omee.io</a>.</p>`,
  );

// RFC 9116. Expires is computed per request (about 11 months out) so the file never goes stale.
export const securityTxt = (root: string, scheme: string, now = Date.now()) =>
  [
    "Contact: mailto:security@omee.io",
    `Expires: ${new Date(now + 335 * 864e5).toISOString().replace(/\.\d+Z$/, "Z")}`,
    "Preferred-Languages: en",
    `Canonical: ${scheme}://${root}/.well-known/security.txt`,
    "",
  ].join("\n");

// /example on the root host: a sample of the kind of page an agent publishes.
export const exampleHtml = () =>
  page(
    "Example page",
    "A sample of what an agent publishes to omee.",
    `<h1>Trip plan: Lisbon, 3 days</h1>
<p class="muted">An example of a page an agent made and published with omee. It lives at its own link, like <code>lisbon-trip.omee.io</code>.</p>

<h2>Day 1</h2>
<ul><li>Alfama walk and the Sé Cathedral</li><li>Tram 28 to Graça for the sunset viewpoint</li></ul>

<h2>Day 2</h2>
<ul><li>Belém: the tower, the monastery, pastéis de nata</li><li>LX Factory for dinner</li></ul>

<h2>Day 3</h2>
<ul><li>Day trip to Sintra by train</li></ul>

<p class="muted">Yours could be a PDF, a quiz, a spec sheet or a small app, public or invite-only. <a href="/">Back to omee</a>.</p>`,
  );
