import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { signToken } from "../src/crypto";
import { CSP } from "../src/dashboard";
import { ROOT, SECRET, api, newUser, randIp, restrictedSite, siteFetch, uniq } from "./helpers";
import { countRows, csrfFor, dash, dashLogin, mockGoogleLogin, ownerWithSite, post, rootUrl } from "./dash-helpers";

const e = env as any;
const now = () => Math.floor(Date.now() / 1000);

describe("9. owner login", () => {
  it("magic link and mock Google both sign in; the users row is created once", async () => {
    const email = `${uniq("o")}@example.com`;
    expect(await countRows("SELECT COUNT(*) AS c FROM users WHERE email = ?", email)).toBe(0);
    const c1 = await dashLogin(email);
    expect(await countRows("SELECT COUNT(*) AS c FROM users WHERE email = ?", email)).toBe(1);
    const c2 = await dashLogin(email);
    expect(c2).not.toBe(c1);
    const c3 = await mockGoogleLogin(email);
    expect(await countRows("SELECT COUNT(*) AS c FROM users WHERE email = ?", email)).toBe(1);
    expect(await countRows("SELECT COUNT(*) AS c FROM account_sessions WHERE email = ?", email)).toBe(3);
    for (const c of [c1, c2, c3]) {
      const r = await dash("/sites", c);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain(email);
    }
  });

  it("a brand-new Google email is signed up on first sign-in", async () => {
    const email = `${uniq("g")}@example.com`;
    const cookie = await mockGoogleLogin(email);
    expect(await countRows("SELECT COUNT(*) AS c FROM users WHERE email = ?", email)).toBe(1);
    expect((await dash("/sites", cookie)).status).toBe(200);
  });

  it("an unverified Google email is refused and creates nothing", async () => {
    const email = `${uniq("u")}@example.com`;
    const ip = randIp();
    const start = await SELF.fetch(`http://auth.${ROOT}/oauth/google/start?purpose=account`, { redirect: "manual", headers: { "cf-connecting-ip": ip } });
    const mock = new URL(start.headers.get("location")!);
    const auth = await SELF.fetch(`http://auth.${ROOT}/oauth/mock/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ state: mock.searchParams.get("state")!, nonce: mock.searchParams.get("nonce")!, challenge: mock.searchParams.get("challenge")!, email }),
    });
    const cb = await SELF.fetch(auth.headers.get("location")!, { redirect: "manual", headers: { cookie: start.headers.get("set-cookie")!.split(";")[0], "cf-connecting-ip": ip } });
    expect(cb.status).toBe(400);
    expect(await countRows("SELECT COUNT(*) AS c FROM users WHERE email = ?", email)).toBe(0);
  });

  it("the login page offers Google and an email form", async () => {
    const r = await dash("/login", null);
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Continue with Google");
    expect(html).toContain('type="email"');
    expect(html).toContain("purpose=account");
  });

  it("the landing page links to sign in; signed-in GET / goes to /sites", async () => {
    const landing = await dash("/", null);
    expect(landing.status).toBe(200);
    expect(await landing.text()).toContain('href="/login"');
    const cookie = await dashLogin(`${uniq("l")}@example.com`);
    const r = await dash("/", cookie);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/sites");
  });
});

describe("10. signed out and safe next", () => {
  it("every dashboard route redirects to /login with a safe next", async () => {
    for (const p of ["/sites", "/keys", "/sites/some-site", "/sites/some-site/access", "/sites/some-site/data", "/sites/some-site/versions", "/nonsense"]) {
      const r = await dash(p, null);
      expect(r.status, p).toBe(302);
      expect(r.headers.get("location"), p).toBe(`/login?next=${encodeURIComponent(p)}`);
    }
    const r = await post("/sites", null, {}, { csrf: null });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toContain("/login?next=");
  });

  it("//evil.com, https://evil.com and /\\evil all fall back to /sites", async () => {
    const cookie = await dashLogin(`${uniq("n")}@example.com`);
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil", "evil.com", "/\t/evil.com"]) {
      const r = await dash(`/login?next=${encodeURIComponent(bad)}`, cookie);
      expect(r.headers.get("location"), bad).toBe("/sites");
    }
    expect((await dash(`/login?next=${encodeURIComponent("/keys")}`, cookie)).headers.get("location")).toBe("/keys");
    // the login form never echoes an unsafe next
    const page = await (await dash(`/login?next=${encodeURIComponent("//evil.com")}`, null)).text();
    expect(page).not.toContain("evil.com");
    // and the stored link carries the sanitized path
    const email = `${uniq("p")}@example.com`;
    await dashLogin(email, "//evil.com");
    const row = await e.DB.prepare("SELECT next_path FROM magic_links WHERE email = ? AND purpose = 'account'").bind(email).first();
    expect(row.next_path).toBe("/sites");
    const c2 = await dashLogin(`${uniq("q")}@example.com`, "/keys");
    expect((await dash("/keys", c2)).status).toBe(200);
  });
});

const accountHandoff = (over: Record<string, unknown> = {}) =>
  signToken(SECRET, { typ: "handoff", slug: "_account", host: ROOT, email: `${uniq("h")}@example.com`, m: "magic", jti: `jti-${uniq()}-padding`, exp: now() + 60, p: "/keys", ...over });

describe("11. account handoff", () => {
  it("accepts a valid handoff once and lands on the carried path", async () => {
    const email = `${uniq("h")}@example.com`;
    await e.DB.prepare("INSERT INTO users (email, created_at) VALUES (?, ?)").bind(email, now()).run();
    const t = await accountHandoff({ email });
    const r = await dash(`/session?t=${encodeURIComponent(t)}`, null);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/keys");
    const sc = r.headers.get("set-cookie")!;
    expect(sc).toContain("omee_a=");
    expect(sc).toContain("HttpOnly");
    expect(sc).toContain("SameSite=Lax");
    expect(sc).toContain("Path=/");
    expect(sc).not.toContain("Domain");
    expect(sc).toContain(`Max-Age=${14 * 24 * 3600}`);
    expect((await dash(`/session?t=${encodeURIComponent(t)}`, null)).status).toBe(400); // replay
  });

  it("rejects wrong host, expired, tampered, wrong typ, and an open-redirect path", async () => {
    const bad = async (t: string) => (await dash(`/session?t=${encodeURIComponent(t)}`, null)).status;
    expect(await bad(await accountHandoff({ host: "evil.com" }))).toBe(400);
    expect(await bad(await accountHandoff({ host: `auth.${ROOT}` }))).toBe(400);
    expect(await bad(await accountHandoff({ exp: now() - 5 }))).toBe(400);
    expect(await bad(await accountHandoff({ typ: "session" }))).toBe(400);
    expect(await bad(await accountHandoff({ m: "nope" }))).toBe(400);
    const good = await accountHandoff();
    const [body, sig] = good.split(".");
    const flipped = body.slice(0, -2) + (body.endsWith("A") ? "B" : "A") + body.slice(-1);
    expect(await bad(`${flipped}.${sig}`)).toBe(400);
    expect(await bad(`${body}.${sig.slice(0, -2)}AA`)).toBe(400);
    expect(await bad("")).toBe(400);
    expect(await bad("garbage")).toBe(400);
    // a //evil path in the token is neutralised at use
    const email = `${uniq("h")}@example.com`;
    await e.DB.prepare("INSERT INTO users (email, created_at) VALUES (?, ?)").bind(email, now()).run();
    const r = await dash(`/session?t=${encodeURIComponent(await accountHandoff({ email, p: "//evil.com" }))}`, null);
    expect(r.headers.get("location")).toBe("/sites");
  });

  it("a site handoff is rejected by /session and an account handoff by a site host", async () => {
    const t = await restrictedSite({}, 1);
    const siteHandoff = await signToken(SECRET, { typ: "handoff", slug: t.slug, host: `${t.slug}.${ROOT}`, email: t.viewers[0], m: "magic", pv: 2, jti: `jti-${uniq()}-padding`, exp: now() + 60 });
    expect((await dash(`/session?t=${encodeURIComponent(siteHandoff)}`, null)).status).toBe(400);
    const acct = await accountHandoff({ email: t.viewers[0], host: `${t.slug}.${ROOT}` });
    const r = await siteFetch(t.slug, `/.omee/session?t=${encodeURIComponent(acct)}`);
    expect(r.status).toBe(400);
    const acct2 = await accountHandoff({ email: t.viewers[0] });
    expect((await siteFetch(t.slug, `/.omee/session?t=${encodeURIComponent(acct2)}`)).status).toBe(400);
  });
});

describe("12. cookie separation", () => {
  it("omee_a does nothing on a site host and a site cookie does nothing on the root", async () => {
    const t = await restrictedSite({}, 1);
    const acct = await dashLogin(t.owner.email);
    const asAccountOnSite = await siteFetch(t.slug, "/", { cookie: acct });
    expect(asAccountOnSite.status).toBe(302); // still anonymous
    expect(await asAccountOnSite.text()).toBe("");
    // the account cookie value pretending to be the site cookie
    const renamed = `omee_s=${acct.slice("omee_a=".length)}`;
    expect((await siteFetch(t.slug, "/", { cookie: renamed })).status).toBe(302);
    // the site cookie value under the account cookie name (typ confusion)
    const siteCookieValue = t.ownerCookie.slice("omee_s=".length);
    const confused = await dash("/sites", `omee_a=${siteCookieValue}`);
    expect(confused.status).toBe(302);
    expect(confused.headers.get("location")).toContain("/login");
    // and the site cookie sent as-is to the root
    expect((await dash("/sites", t.ownerCookie)).status).toBe(302);
    // a forged account cookie with a real signature but an unknown sid
    const forged = await signToken(SECRET, { typ: "account", sid: "no-such-session", email: t.owner.email, iat: now(), exp: now() + 1000 });
    expect((await dash("/sites", `omee_a=${forged}`)).status).toBe(302);
  });
});

describe("18. sessions", () => {
  it("logout revokes: the old cookie stops working", async () => {
    const cookie = await dashLogin(`${uniq("s")}@example.com`);
    expect((await dash("/sites", cookie)).status).toBe(200);
    const out = await post("/logout", cookie);
    expect(out.status).toBe(303);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await dash("/sites", cookie)).status).toBe(302);
  });

  it("logout-all revokes every session for the email, not other people's", async () => {
    const email = `${uniq("s")}@example.com`;
    const a = await dashLogin(email);
    const b = await dashLogin(email);
    const other = await dashLogin(`${uniq("s")}@example.com`);
    expect((await post("/logout-all", a)).status).toBe(303);
    expect((await dash("/sites", a)).status).toBe(302);
    expect((await dash("/sites", b)).status).toBe(302);
    expect((await dash("/sites", other)).status).toBe(200);
  });

  it("expired and revoked-in-the-database sessions fail", async () => {
    const email = `${uniq("s")}@example.com`;
    const c1 = await dashLogin(email);
    await e.DB.prepare("UPDATE account_sessions SET expires_at = ? WHERE email = ?").bind(now() - 1, email).run();
    expect((await dash("/sites", c1)).status).toBe(302);
    const c2 = await dashLogin(email);
    await e.DB.prepare("UPDATE account_sessions SET revoked_at = ? WHERE email = ? AND revoked_at IS NULL").bind(now(), email).run();
    expect((await dash("/sites", c2)).status).toBe(302);
    const email2 = `${uniq("s")}@example.com`;
    await dashLogin(email2);
    const expiredCookie = await signToken(SECRET, { typ: "account", sid: "x", email: email2, iat: now() - 99999, exp: now() - 10 });
    expect((await dash("/sites", `omee_a=${expiredCookie}`)).status).toBe(302);
  });

  it("a session older than a day gets its cookie refreshed", async () => {
    const email = `${uniq("s")}@example.com`;
    const cookie = await dashLogin(email);
    // Re-sign the cookie with an old iat for the same sid.
    const sid = (await e.DB.prepare("SELECT sid FROM account_sessions WHERE email = ?").bind(email).first()).sid;
    const old = await signToken(SECRET, { typ: "account", sid, email, iat: now() - 2 * 86400, exp: now() + 12 * 86400 });
    const r = await dash("/sites", `omee_a=${old}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("omee_a=");
    expect(cookie).toContain("omee_a=");
  });
});

describe("19. API keys page", () => {
  const tokenRe = /omee_[A-Za-z0-9_-]{43}/;

  it("a created key is shown once, listed by prefix only, works, and a revoked one fails", async () => {
    const email = `${uniq("k")}@example.com`;
    const cookie = await dashLogin(email);
    const made = await post("/keys", cookie, { label: "laptop" });
    expect(made.status).toBe(201);
    const html = await made.text();
    const key = tokenRe.exec(html)![0];
    expect(html).toContain(`export OMEE_API_KEY=${key}`);
    expect(html).toContain(`data-copy="export OMEE_API_KEY=${key}"`);
    expect((await api("/v1/whoami", key)).status).toBe(200);

    const list = await (await dash("/keys", cookie)).text();
    expect(list).not.toContain(key);
    expect(tokenRe.test(list)).toBe(false);
    expect(list).toContain("laptop");
    expect(list).toContain(`omee_${key.slice(5, 13)}`);
    expect(await countRows("SELECT COUNT(*) AS c FROM api_keys WHERE email = ? AND prefix = ?", email, key.slice(5, 13))).toBe(1);

    const id = (await e.DB.prepare("SELECT id FROM api_keys WHERE email = ? AND label = 'laptop'").bind(email).first()).id;
    const rev = await post(`/keys/${id}/revoke`, cookie);
    expect(rev.status).toBe(303);
    expect((await api("/v1/whoami", key)).status).toBe(403);
    expect(await (await dash("/keys", cookie)).text()).toContain("revoked");
  });

  it("another user cannot revoke your key, and the 21st active key is refused", async () => {
    const email = `${uniq("k")}@example.com`;
    const cookie = await dashLogin(email);
    const other = await dashLogin(`${uniq("k")}@example.com`);
    await post("/keys", cookie, { label: "one" });
    const id = (await e.DB.prepare("SELECT id FROM api_keys WHERE email = ?").bind(email).first()).id;
    expect((await post(`/keys/${id}/revoke`, other)).status).toBe(404);
    expect(await countRows("SELECT COUNT(*) AS c FROM api_keys WHERE id = ? AND revoked_at IS NULL", id)).toBe(1);

    // fill to 20 active keys directly (creation is rate limited to 10/hour), then try the 21st
    const have = await countRows("SELECT COUNT(*) AS c FROM api_keys WHERE email = ? AND revoked_at IS NULL", email);
    for (let i = have; i < 20; i++) {
      await e.DB.prepare("INSERT INTO api_keys (id, email, key_hash, created_at, label, prefix) VALUES (?, ?, ?, ?, 'fill', 'x')").bind(`fill${uniq()}${i}`, email, `hash${uniq()}${i}`, now()).run();
    }
    const refused = await post("/keys", cookie, { label: "twenty-first" });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("key limit");
    expect(await countRows("SELECT COUNT(*) AS c FROM api_keys WHERE email = ? AND label = 'twenty-first'", email)).toBe(0);
  });
});

describe("20. site quota is identical through the dashboard and the API", () => {
  it("the 21st site is refused with a page message and with 403 quota_exceeded", async () => {
    const u = await newUser();
    const cookie = await dashLogin(u.email);
    for (let i = 0; i < 20; i++) {
      await e.DB.prepare("INSERT INTO sites (slug, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?)").bind(`quota-${uniq()}-${i}`, u.email, now(), now()).run();
    }
    const dashRes = await post("/sites", cookie, { slug: "" });
    expect(dashRes.status).toBe(403);
    expect(await dashRes.text()).toContain("site limit");
    const apiRes = await api("/v1/sites", u.key, { method: "POST", json: {} });
    expect(apiRes.status).toBe(403);
    expect(((await apiRes.json()) as any).error.code).toBe("quota_exceeded");
    expect(await countRows("SELECT COUNT(*) AS c FROM sites WHERE owner_email = ?", u.email)).toBe(20);
  });

  it("creating a site from the dashboard works, validates the name, and lands on its page", async () => {
    const email = `${uniq("c")}@example.com`;
    const cookie = await dashLogin(email);
    const slug = `my-${uniq("s")}`.toLowerCase();
    const ok = await post("/sites", cookie, { slug });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe(`/sites/${slug}`);
    expect(await countRows("SELECT COUNT(*) AS c FROM sites WHERE slug = ? AND owner_email = ?", slug, email)).toBe(1);
    expect((await post("/sites", cookie, { slug })).status).toBe(409); // taken
    expect((await post("/sites", cookie, { slug: "BAD NAME" })).status).toBe(400);
    expect((await post("/sites", cookie, { slug: "admin" })).status).toBe(400); // reserved
    const gen = await post("/sites", cookie, { slug: "" });
    expect(gen.status).toBe(303);
  });
});

describe("22. headers and no inline script", () => {
  it("dashboard pages carry the CSP, no-store, referrer policy and nosniff", async () => {
    const o = await ownerWithSite();
    for (const [p, c] of [["/login", null], ["/sites", o.cookie], ["/keys", o.cookie], [`/sites/${o.slug}`, o.cookie], [`/sites/${o.slug}/access`, o.cookie], [`/sites/${o.slug}/settings`, o.cookie], ["/sites/missing", o.cookie]] as const) {
      const r = await dash(p, c);
      expect(r.headers.get("content-security-policy"), p).toBe(CSP);
      expect(r.headers.get("cache-control"), p).toBe("no-store");
      // same-origin, not no-referrer: no-referrer makes browsers send "Origin: null" on form POSTs, which the CSRF origin check rejects.
      expect(r.headers.get("referrer-policy"), p).toBe("same-origin");
      expect(r.headers.get("x-content-type-options"), p).toBe("nosniff");
      const html = await r.text();
      expect(/<script(?![^>]*\ssrc=)/i.test(html), `${p} inline script`).toBe(false);
      expect(/\son[a-z]+\s*=/i.test(html), `${p} inline handler`).toBe(false);
      expect(/<style[\s>]/i.test(html), `${p} style tag`).toBe(false);
      expect(/\sstyle\s*=/i.test(html), `${p} style attribute`).toBe(false);
    }
  });

  it("serves one stylesheet and one script from the Worker", async () => {
    const css = await dash("/assets/app.css", null);
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect(css.headers.get("x-content-type-options")).toBe("nosniff");
    const js = await dash("/assets/app.js", null);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");
    expect((await dash("/assets/other.js", null)).status).toBe(302);
  });

  it("the public pages on the root host are still served", async () => {
    for (const p of ["/terms", "/abuse", "/llms.txt", "/omee.mjs", "/install.sh"]) {
      expect((await SELF.fetch(rootUrl(p))).status, p).toBe(200);
    }
  });
});

describe("public pages stay public on the root host", () => {
  it("serves every home.ts page without a session instead of redirecting to /login", async () => {
    for (const [path, type] of [
      ["/terms", "text/html"],
      ["/abuse", "text/html"],
      ["/llms.txt", "text/plain"],
      ["/install.sh", "text/x-shellscript"],
      ["/omee.mjs", "text/javascript"],
      ["/.well-known/security.txt", "text/plain"],
    ] as const) {
      const r = await SELF.fetch(`http://${ROOT}${path}`, { redirect: "manual", headers: { "cf-connecting-ip": randIp() } });
      expect(r.status, path).toBe(200);
      expect(r.headers.get("content-type"), path).toContain(type);
    }
  });
});

describe("www", () => {
  it("redirects to the root domain, keeping path and query", async () => {
    const r = await SELF.fetch(`http://www.${ROOT}/login?next=%2Fkeys`, { redirect: "manual" });
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe(`http://${ROOT}/login?next=%2Fkeys`);
    expect((await SELF.fetch(`http://www.${ROOT}/`, { redirect: "manual" })).headers.get("location")).toBe(`http://${ROOT}/`);
  });
});
