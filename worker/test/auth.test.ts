import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { resolveReturn } from "../src/auth";
import { signToken } from "../src/crypto";
import { ROOT, SECRET, randIp, api, authUrl, newUser, publish, restrictedSite, setAccess, signIn, siteFetch, siteUrl, uniq, noBadge } from "./helpers";

const e = env as any;

async function linkFor(slug: string, email: string): Promise<string> {
  const r = await SELF.fetch(authUrl("/access"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": randIp() },
    body: new URLSearchParams({ slug, email, return: siteUrl(slug) }),
  });
  const j = (await r.json()) as { link?: string };
  return new URL(j.link!).searchParams.get("token")!;
}
const postVerify = (token: string) =>
  SELF.fetch(authUrl("/verify"), { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) });

describe("2. resolveReturn", () => {
  const root = `http://x-site.${ROOT}/`;
  it("accepts the site's own host and strips fragments", () => {
    expect(resolveReturn(e, "x-site", `http://x-site.${ROOT}/a/b?c=1#frag`)).toBe(`http://x-site.${ROOT}/a/b?c=1`);
  });
  it("falls back to the site root for everything dangerous", () => {
    const bad = [
      "http://evil.com/",
      `http://other-site.${ROOT}/`, // subdomain of another slug
      `http://auth.${ROOT}/`,
      "//evil.com",
      "https:evil.com",
      "http:evil.com",
      `http://x-site.${ROOT}@evil.com/`,
      "http://a@evil.com",
      `http://user:pw@x-site.${ROOT}/`,
      `http://X-SITE.${ROOT}/`, // mixed-case host
      `http://x-Site.${ROOT}/`,
      `http://x-site.${ROOT.toUpperCase()}/`,
      `https://x-site.${ROOT}/`, // wrong scheme for localhost
      `http://x-site.${ROOT}.evil.com/`,
      `http://x-site.${ROOT}\\@evil.com/`,
      "javascript:alert(1)",
      "",
      "not a url",
    ];
    for (const b of bad) expect(resolveReturn(e, "x-site", b), JSON.stringify(b)).toBe(root);
    expect(resolveReturn(e, "x-site", null)).toBe(root);
    expect(resolveReturn(e, "x-site", undefined)).toBe(root);
  });
  it("uses https when the root domain is not localhost", () => {
    const prod = { ...e, ROOT_DOMAIN: "omee.io" };
    expect(resolveReturn(prod, "x-site", "https://x-site.omee.io/p")).toBe("https://x-site.omee.io/p");
    expect(resolveReturn(prod, "x-site", "http://x-site.omee.io/p")).toBe("https://x-site.omee.io/");
    expect(resolveReturn(prod, "x-site", "https://x-site.omee.io.evil.com/")).toBe("https://x-site.omee.io/");
  });
});

describe("3. restricted site", () => {
  it("denies anonymous with no body; owner and allowlisted viewer get in via the full link flow", async () => {
    const t = await restrictedSite({ collections: { x: { read: "viewer" } } });
    const anon = await siteFetch(t.slug, "/");
    expect(anon.status).toBe(302);
    expect(anon.headers.get("location")).toContain(`http://auth.${ROOT}/access?slug=${t.slug}`);
    expect(await anon.text()).toBe("");

    const data = await siteFetch(t.slug, "/.omee/data/x");
    expect(data.status).toBe(403);
    expect(await data.text()).not.toContain("records");

    const asOwner = await siteFetch(t.slug, "/", { cookie: t.ownerCookie });
    expect(asOwner.status).toBe(200);
    expect(noBadge(await asOwner.text())).toBe("<h1>private</h1>");
    expect(asOwner.headers.get("cache-control")).toBe("private, no-store");
    const asViewer = await siteFetch(t.slug, "/", { cookie: t.cookies[0] });
    expect(asViewer.status).toBe(200);
    const me = (await (await siteFetch(t.slug, "/.omee/me", { cookie: t.cookies[0] })).json()) as any;
    expect(me).toEqual({ email: t.viewers[0], level: "viewer", method: "magic" });
    const meOwner = (await (await siteFetch(t.slug, "/.omee/me", { cookie: t.ownerCookie })).json()) as any;
    expect(meOwner.level).toBe("owner");
  });

  it("gives an allowed and a non-allowed email the same page, and creates no link for the stranger", async () => {
    const t = await restrictedSite({}, 1);
    const post = (email: string, accept?: string) =>
      SELF.fetch(authUrl("/access"), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp(), ...(accept ? { accept } : {}) },
        body: new URLSearchParams({ slug: t.slug, email, return: siteUrl(t.slug) }),
      });
    const allowed = await post(t.viewers[0]);
    const stranger = await post("stranger@example.com");
    expect(allowed.status).toBe(stranger.status);
    // Only the address the visitor typed (shown back to them) may differ.
    const norm = (h: string, e: string) => h.split(e).join("ADDR");
    expect(norm(await allowed.text(), t.viewers[0])).toBe(norm(await stranger.text(), "stranger@example.com"));

    const j = (await (await post("stranger2@example.com", "application/json")).json()) as any;
    expect(j.link).toBeUndefined();
    const n = await e.DB.prepare("SELECT COUNT(*) AS c FROM magic_links WHERE email LIKE 'stranger%'").first();
    expect(n.c).toBe(0);
    expect(await signIn(t.slug, "stranger3@example.com")).toBeNull();
  });

  it("renders the gate for a known slug and a generic page for an unknown one, with hardened headers", async () => {
    const t = await restrictedSite({}, 1);
    const g = await SELF.fetch(authUrl(`/access?slug=${t.slug}&return=${encodeURIComponent("http://evil.com/")}`));
    expect(g.status).toBe(200);
    const html = await g.text();
    expect(html).toContain('type="email"');
    expect(html).not.toContain("evil.com"); // return target was resolved server-side
    expect(g.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(g.headers.get("referrer-policy")).toBe("no-referrer");
    const unknown = await SELF.fetch(authUrl("/access?slug=does-not-exist"));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).not.toContain('type="email"');
  });

  it("domain allowlist admits matching emails", async () => {
    const owner = await newUser();
    const s = await publish(owner.key, undefined, { "index.html": "hi" });
    await setAccess(owner.key, s.slug, { mode: "restricted", allowedDomains: ["corp.example"] });
    const cookie = await signIn(s.slug, "anyone@corp.example");
    expect(cookie).toBeTruthy();
    expect((await siteFetch(s.slug, "/", { cookie })).status).toBe(200);
    expect(await signIn(s.slug, "x@elsewhere.example")).toBeNull();
  });
});

describe("4. magic link", () => {
  it("GET /verify does not consume; POST works once; expired fails", async () => {
    const t = await restrictedSite({}, 1);
    const v = t.viewers[0];

    const token = await linkFor(t.slug, v);
    const g1 = await SELF.fetch(authUrl(`/verify?token=${token}`));
    const g2 = await SELF.fetch(authUrl(`/verify?token=${token}`));
    expect(g1.status).toBe(200);
    expect(g2.status).toBe(200);
    expect(g1.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await g1.text()).toContain("<form");

    const first = await postVerify(token);
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toContain(`/.omee/session?t=`);
    expect((await postVerify(token)).status).toBe(400); // single use

    const expired = await linkFor(t.slug, v);
    const { sha256 } = await import("./helpers");
    await e.DB.prepare("UPDATE magic_links SET expires_at = ? WHERE token_hash = ?").bind(1, await sha256(expired)).run();
    expect((await postVerify(expired)).status).toBe(400);

    expect((await postVerify("not-a-real-token")).status).toBe(400);
  });

  it("re-checks the allowlist when the link is used", async () => {
    const t = await restrictedSite({}, 1);
    const token = await linkFor(t.slug, t.viewers[0]);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [] });
    expect((await postVerify(token)).status).toBe(400);
  });
});

describe("5. handoff token", () => {
  async function setup() {
    const t = await restrictedSite({}, 1);
    const acc = (await (await api(`/v1/sites/${t.slug}/access`, t.owner.key)).json()) as any;
    const now = Math.floor(Date.now() / 1000);
    const payload = { typ: "handoff", slug: t.slug, host: `${t.slug}.${ROOT}`, email: t.viewers[0], m: "magic", pv: acc.policyVersion, jti: `jti-${uniq()}-padding`, exp: now + 60 };
    return { t, payload };
  }
  const use = (slug: string, token: string) => SELF.fetch(siteUrl(slug, `/.omee/session?t=${token}`), { redirect: "manual" });

  it("accepts a valid token exactly once", async () => {
    const { t, payload } = await setup();
    const tok = await signToken(SECRET, payload);
    const ok = await use(t.slug, tok);
    expect(ok.status).toBe(302);
    expect(ok.headers.get("set-cookie")).toMatch(/^omee_s=.+; HttpOnly; SameSite=Lax; Path=\//);
    expect(ok.headers.get("set-cookie")).not.toContain("Domain=");
    expect((await use(t.slug, tok)).status).toBe(400); // replay
  });
  it("rejects wrong host, wrong slug, expired, wrong type, bad signature, stale policy", async () => {
    const { t, payload } = await setup();
    const cases: [string, object][] = [
      ["host", { ...payload, host: `other.${ROOT}` }],
      ["slug", { ...payload, slug: "someone-else" }],
      ["expired", { ...payload, exp: Math.floor(Date.now() / 1000) - 5, jti: `jti-${uniq()}-padding` }],
      ["type", { ...payload, typ: "session", jti: `jti-${uniq()}-padding` }],
      ["policy", { ...payload, pv: payload.pv + 1, jti: `jti-${uniq()}-padding` }],
    ];
    for (const [name, p] of cases) expect((await use(t.slug, await signToken(SECRET, p))).status, name).toBe(400);

    const good = await signToken(SECRET, { ...payload, jti: `jti-${uniq()}-padding` });
    const [body, sig] = good.split(".");
    const flipped = sig.slice(0, -2) + (sig.endsWith("AA") ? "BB" : "AA");
    expect((await use(t.slug, `${body}.${flipped}`)).status, "tampered signature").toBe(400);
    const forged = await signToken("some-other-secret", { ...payload, jti: `jti-${uniq()}-padding` });
    expect((await use(t.slug, forged)).status, "wrong secret").toBe(400);
    expect((await use(t.slug, "garbage")).status).toBe(400);
  });
  it("only follows a same-site path carried in the token", async () => {
    const { t, payload } = await setup();
    const r = await use(t.slug, await signToken(SECRET, { ...payload, p: "//evil.com/x", jti: `jti-${uniq()}-padding` }));
    expect(r.headers.get("location")).toBe("/");
    const r2 = await use(t.slug, await signToken(SECRET, { ...payload, p: "/inner?a=1", jti: `jti-${uniq()}-padding` }));
    expect(r2.headers.get("location")).toBe("/inner?a=1");
  });
});

describe("6. policy changes invalidate sessions immediately", () => {
  it("removing an email kills that viewer's existing cookie; others keep working", async () => {
    const t = await restrictedSite({}, 2);
    expect((await siteFetch(t.slug, "/", { cookie: t.cookies[0] })).status).toBe(200);
    expect((await siteFetch(t.slug, "/", { cookie: t.cookies[1] })).status).toBe(200);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewers[1]] });
    expect((await siteFetch(t.slug, "/", { cookie: t.cookies[0] })).status).toBe(302);
    // any policy change bumps policy_version, so even the kept viewer must sign in again
    expect((await siteFetch(t.slug, "/", { cookie: t.cookies[1] })).status).toBe(302);
    const again = await signIn(t.slug, t.viewers[1]);
    expect((await siteFetch(t.slug, "/", { cookie: again })).status).toBe(200);
    expect(await signIn(t.slug, t.viewers[0])).toBeNull();
  });
  it("flipping a site back to public serves it to anonymous", async () => {
    const t = await restrictedSite({}, 1);
    await setAccess(t.owner.key, t.slug, { mode: "public" });
    const r = await siteFetch(t.slug, "/");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("public, max-age=60");
  });
  it("validates access input", async () => {
    const t = await restrictedSite({}, 1);
    expect((await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: ["not-an-email"] })).status).toBe(400);
    expect((await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedDomains: ["bad domain"] })).status).toBe(400);
    expect((await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: Array.from({ length: 201 }, (_, i) => `u${i}@x.com`) })).status).toBe(400);
    const ok = await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: ["A@X.com", "a@x.com", " b@x.com "] });
    expect(((await ok.json()) as any).allowedEmails).toEqual(["a@x.com", "b@x.com"]);
  });
});

describe("11. cross-site isolation", () => {
  it("a cookie for site A does not authenticate site B", async () => {
    const a = await restrictedSite({}, 1);
    const owner = await newUser(a.viewers[0]); // same person owns site B
    const b = await publish(owner.key, undefined, { "index.html": "B" });
    await setAccess(owner.key, b.slug, { mode: "restricted", allowedEmails: [a.viewers[0]] });
    expect((await siteFetch(a.slug, "/", { cookie: a.cookies[0] })).status).toBe(200);
    expect((await siteFetch(b.slug, "/", { cookie: a.cookies[0] })).status).toBe(302);
  });
});

describe("12. magic-link rate limit", () => {
  it("stops sending after 5 per hour per email but returns the same page", async () => {
    const t = await restrictedSite({}, 1);
    const results: boolean[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await SELF.fetch(authUrl("/access"), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": randIp() },
        body: new URLSearchParams({ slug: t.slug, email: t.viewers[0], return: siteUrl(t.slug) }),
      });
      expect(r.status).toBe(200);
      results.push(!!((await r.json()) as any).link);
    }
    // restrictedSite() already used one send for this email during setup.
    expect(results.filter(Boolean).length).toBe(4);
    expect(results.slice(-2)).toEqual([false, false]);
    const page = await SELF.fetch(authUrl("/access"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp() },
      body: new URLSearchParams({ slug: t.slug, email: t.viewers[0], return: siteUrl(t.slug) }),
    });
    expect(await page.text()).toContain("Check your email");
  });
  it("stops sending after 20 per hour per IP, across different emails", async () => {
    const t = await restrictedSite({}, 1);
    const ip = randIp();
    const got: boolean[] = [];
    for (let i = 0; i < 23; i++) {
      const r = await SELF.fetch(authUrl("/access"), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": ip },
        body: new URLSearchParams({ slug: t.slug, email: i === 0 ? t.viewers[0] : `${uniq("same")}@example.com`, return: siteUrl(t.slug) }),
      });
      got.push(!!((await r.json()) as any).link);
    }
    // only the allowed address can ever get a link; after 20 hits from this IP, not even that one
    const late = await SELF.fetch(authUrl("/access"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": ip },
      body: new URLSearchParams({ slug: t.slug, email: t.viewers[0], return: siteUrl(t.slug) }),
    });
    expect(got[0]).toBe(true);
    expect(((await late.json()) as any).link).toBeUndefined();
  });
  it("CLI code requests are limited too", async () => {
    const email = `${uniq("rl")}@example.com`;
    const codes: boolean[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await api("/v1/auth/request-code", null, { method: "POST", json: { email } });
      expect(r.status).toBe(200);
      codes.push(!!((await r.json()) as any).code);
    }
    expect(codes.filter(Boolean).length).toBe(5);
  });
  it("CLI code verification is limited to 5 attempts", async () => {
    const email = `${uniq("va")}@example.com`;
    await api("/v1/auth/request-code", null, { method: "POST", json: { email } });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await api("/v1/auth/verify-code", null, { method: "POST", json: { email, code: "000000" } })).status);
    expect(statuses.slice(0, 5).every((s) => s === 400)).toBe(true);
    expect(statuses.slice(5)).toEqual([429, 429]);
  });
});
