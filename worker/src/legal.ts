// /terms and /abuse on the root host. Plain static HTML, no scripts.
const UPDATED = "December 2026";

const page = (title: string, desc: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | omee</title>
<meta name="description" content="${desc}">
<style>
:root{color-scheme:light dark}
body{font:17px/1.6 ui-sans-serif,system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:3rem 1.25rem 6rem}
h1{font-size:2rem;line-height:1.15;margin:0 0 .25rem}
h2{font-size:1.1rem;margin:2rem 0 .4rem}
p,li{opacity:.9}
a{color:inherit}
.muted{opacity:.6;font-size:.9rem}
nav{margin-bottom:2rem;font-size:.95rem}
</style></head><body>
<nav><a href="/">omee</a></nav>
${body}
<p class="muted"><a href="/terms">Terms</a> · <a href="/abuse">Report abuse</a> · <a href="/llms.txt">/llms.txt</a></p>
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

<h2>11. Contact</h2>
<p>Questions about these terms: <a href="mailto:hello@omee.io">hello@omee.io</a>. Reports of abusive content: <a href="mailto:abuse@omee.io">abuse@omee.io</a>. Security problems in omee itself: <a href="mailto:security@omee.io">security@omee.io</a>.</p>`,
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
