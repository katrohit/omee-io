import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { dash, rootUrl } from "./dash-helpers";
import { ROOT, authUrl, newUser, publish, randIp, setAccess, uniq } from "./helpers";

const HOSTILE = `"><img src=x onerror=alert(1)>@evil.test`;

const post = (url: string, fields: Record<string, string>) =>
  SELF.fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp() },
    body: new URLSearchParams(fields),
  });

/** Every href/src in the markup, as absolute URLs against the page's own URL. */
const links = (html: string, base: string): URL[] =>
  [...html.matchAll(/\b(?:href|src)="([^"]*)"/g)].map((m) => new URL(m[1].replace(/&amp;/g, "&"), base));

/** Same-origin links must resolve (no 4xx/5xx); others must not exist on these pages except the auth/root host. */
async function crawl(html: string, base: string): Promise<string[]> {
  const seen: string[] = [];
  for (const u of links(html, base)) {
    const sameOrigin = u.origin === new URL(base).origin;
    const known = u.host === ROOT || u.host === `auth.${ROOT}`;
    expect(known, `external link ${u.href}`).toBe(true);
    if (!sameOrigin && !u.pathname.startsWith("/oauth/")) continue;
    const r = await SELF.fetch(u.href, { redirect: "manual", headers: { "cf-connecting-ip": randIp() } });
    expect(r.status, `${u.href} -> ${r.status}`).toBeLessThan(400);
    seen.push(u.pathname);
  }
  return seen;
}

function clean(html: string) {
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/https?:\/\/(fonts|cdn|www)\./);
  expect(html).not.toMatch(/@import|url\(/);
  expect(html).not.toContain("<img src=x"); // hostile markup must be escaped
  expect(html).not.toContain("onerror=alert(1)>");
}

describe("owner sign-in (root host)", () => {
  it("renders the card with a labelled email field, trust line and working links", async () => {
    const r = await dash("/login", null);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toContain("style-src 'self'");
    const html = await r.text();
    expect(html).toContain('class="gate-card');
    expect(html).toContain('<label for="email">Email address</label>');
    expect(html).toContain('autocomplete="email"');
    expect(html).toContain("Email me a link");
    expect(html).toContain("Sign-in links expire in 15 minutes and work once.");
    expect(html).toContain("Continue with Google");
    expect(html).not.toContain("Built with omee");
    expect(html).not.toContain("<style");
    clean(html);
    const seen = await crawl(html, rootUrl("/login"));
    expect(seen).toEqual(expect.arrayContaining(["/", "/terms", "/privacy", "/assets/app.css"]));
  });

  it("the claim sign-in says what it is for and keeps next in the form", async () => {
    const html = await (await dash(`/login?next=${encodeURIComponent("/claim/abc\"><b>")}`, null)).text();
    expect(html).toContain("Sign in to claim your site");
    expect(html).not.toContain('"><b>');
    clean(html);
  });

  it("check-inbox state shows the address escaped, with resend and use-a-different-email", async () => {
    const r = await post(rootUrl("/login"), { email: HOSTILE, next: "/sites" });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Check your inbox");
    expect(html).toContain("expires in 15 minutes and works once");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain("Resend link");
    expect(html).toContain('action="/login"');
    expect(html).toContain("Use a different email");
    clean(html);
    await crawl(html, rootUrl("/login"));
  });

  it("an expired sign-in link shows an amber alert and a working way back", async () => {
    const r = await dash("/session?t=nope", null);
    expect(r.status).toBe(400);
    const html = await r.text();
    expect(html).toContain('role="alert"');
    expect(html).toContain("invalid or has expired");
    expect(html).toContain('href="/login"');
    clean(html);
    await crawl(html, rootUrl("/session"));
  });
});

describe("viewer gate (auth host)", () => {
  async function gateSite(methods: string[], password?: string) {
    const owner = await newUser();
    const s = await publish(owner.key, undefined, { "index.html": "<h1>private</h1>" });
    const viewer = `${uniq("v")}@example.com`;
    const acc = await setAccess(owner.key, s.slug, { mode: "restricted", allowedEmails: [viewer], methods, ...(password ? { password } : {}) });
    expect(acc.status).toBe(200);
    return { slug: s.slug, ret: `http://${s.slug}.${ROOT}/`, viewer };
  }

  it("request state: heading with mono slug, labelled fields, real expiry values, no external resources", async () => {
    const t = await gateSite(["magic", "otp", "password", "google"], "correct horse");
    const r = await SELF.fetch(authUrl(`/access?slug=${t.slug}`));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).not.toContain("script-src 'unsafe");
    const html = await r.text();
    expect(html).toContain(`Sign in to view <span class="slug">${t.slug}</span>`);
    expect(html).toContain('<label for="email-link">Email address</label>');
    expect(html).toContain('<label for="pw">Password</label>');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).toContain("Sign-in links expire in 15 minutes and work once. Codes expire in 10 minutes.");
    expect(html).toContain("Continue with Google");
    expect(html).not.toContain("Built with omee");
    clean(html);
    await crawl(html, authUrl("/access"));
  });

  it("magic-only gate has no code or password wording", async () => {
    const t = await gateSite(["magic"]);
    const html = await (await SELF.fetch(authUrl(`/access?slug=${t.slug}`))).text();
    expect(html).toContain("Email me a link");
    expect(html).not.toContain("Codes expire");
    expect(html).not.toContain("Password");
  });

  it("check-inbox state: escaped address, resend posts the same form, different-email link resolves", async () => {
    const t = await gateSite(["magic"]);
    const r = await post(authUrl("/access"), { slug: t.slug, email: HOSTILE, return: t.ret });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Check your inbox");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain("Resend link");
    expect(html).toContain(`value="${t.slug}"`);
    expect(html).toContain("Use a different email");
    clean(html);
    const seen = await crawl(html, authUrl("/access"));
    expect(seen).toContain("/access"); // use-a-different-email
    // The page is identical for an address that is allowed.
    const ok = await (await post(authUrl("/access"), { slug: t.slug, email: t.viewer, return: t.ret })).text();
    expect(ok).toContain("Check your inbox");
  });

  it("code entry: labelled one-time-code input, notice on a wrong code, escaped hostile slug and email", async () => {
    const t = await gateSite(["otp"]);
    const r = await post(authUrl("/access/code"), { slug: t.slug, email: t.viewer, return: t.ret });
    const html = await r.text();
    expect(html).toContain('<label for="code">6-digit code</label>');
    expect(html).toContain('autocomplete="one-time-code"');
    expect(html).toContain("expires in 10 minutes");
    expect(html).toContain("Email me a new code");
    clean(html);
    await crawl(html, authUrl("/access/code"));

    const bad = await post(authUrl("/access/code/verify"), { slug: t.slug, email: t.viewer, code: "000000", return: t.ret });
    expect(bad.status).toBe(400);
    const badHtml = await bad.text();
    expect(badHtml).toContain('role="alert"');
    expect(badHtml).toContain("wrong or has expired");

    const hostile = await (await post(authUrl("/access/code"), { slug: `"><script>alert(1)</script>`, email: HOSTILE, return: "" })).text();
    expect(hostile).not.toContain("<script>alert(1)");
    clean(hostile.replace("<script>alert(1)", ""));
  });

  it("wrong password shows an alert notice and keeps the form", async () => {
    const t = await gateSite(["password"], "correct horse");
    const r = await post(authUrl("/access/password"), { slug: t.slug, email: t.viewer, password: "nope-nope", return: t.ret });
    expect(r.status).toBe(401);
    const html = await r.text();
    expect(html).toContain('role="alert"');
    expect(html).toContain("That email or password is not right.");
    expect(html).toContain('name="password"');
    clean(html);
  });

  it("verify and expired-link pages use the card and stay free of external resources", async () => {
    const get = await (await SELF.fetch(authUrl(`/verify?token=${encodeURIComponent(HOSTILE)}`))).text();
    expect(get).toContain("Continue to sign in");
    clean(get);
    const bad = await post(authUrl("/verify"), { token: "nope" });
    expect(bad.status).toBe(400);
    const html = await bad.text();
    expect(html).toContain("invalid or has expired");
    expect(html).toContain("expire in 15 minutes");
    clean(html);
  });

  it("unknown site gate is a plain not-found card", async () => {
    const r = await SELF.fetch(authUrl("/access?slug=does-not-exist"));
    expect(r.status).toBe(404);
    clean(await r.text());
  });
});
