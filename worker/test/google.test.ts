import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { authApp } from "../src/auth";
import { callback, googleSignIn, googleStart, mockAuthorize } from "./google-helpers";
import { ROOT, authUrl, newUser, publish, randIp, restrictedSite, setAccess, signIn, siteFetch, siteUrl, uniq, api } from "./helpers";

const e = env as any;
const ctx = { waitUntil() {}, passThroughOnException() {} } as any;

describe("google at the gate: acceptance 1-4", () => {
  it("1. allowlisted email signs in, /.omee/me says google; the owner works even when only magic is allowed", async () => {
    const t = await restrictedSite({}, 1);
    const cookie = await googleSignIn(t.slug, t.viewers[0]);
    expect(cookie).toMatch(/^omee_s=/);
    const me = (await (await siteFetch(t.slug, "/.omee/me", { cookie })).json()) as any;
    expect(me).toEqual({ email: t.viewers[0], level: "viewer", method: "google" });
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(200);

    // The viewer's own email is case-insensitive.
    expect(await googleSignIn(t.slug, t.viewers[0].toUpperCase())).toMatch(/^omee_s=/);

    // Start two flows while Google is allowed, then restrict the site to magic links before they finish.
    const ownerFlow = (await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug) })) as any;
    const viewerFlow = (await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug) })) as any;
    const acc = await e.DB.prepare("UPDATE sites SET auth_methods = '[\"magic\"]' WHERE slug = ?").bind(t.slug).run();
    expect(acc.meta.changes).toBe(1);
    // The owner passes the same evaluation regardless of methods; a viewer does not.
    const ownerCb = await callback(await mockAuthorize(ownerFlow, t.owner.email), ownerFlow.binding);
    expect(ownerCb.status).toBe(302);
    const ownerCookie = (await (await SELF.fetch(ownerCb.headers.get("location")!, { redirect: "manual" })).headers.get("set-cookie"))!.split(";")[0];
    const ownerMe = (await (await siteFetch(t.slug, "/.omee/me", { cookie: ownerCookie })).json()) as any;
    expect(ownerMe).toMatchObject({ email: t.owner.email, level: "owner", method: "google" });
    const viewerCb = await callback(await mockAuthorize(viewerFlow, t.viewers[0]), viewerFlow.binding);
    expect(viewerCb.status).toBe(403);
    // And the owner can always use the other method.
    expect(await signIn(t.slug, t.owner.email)).toMatch(/^omee_s=/);
  });

  it("2. a non-allowlisted email sees No access naming its own address and nothing is created", async () => {
    const t = await restrictedSite({}, 1);
    const stranger = `${uniq("stranger")}@example.com`;
    const s = (await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug) })) as any;
    const r = await callback(await mockAuthorize(s, stranger), s.binding);
    expect(r.status).toBe(403);
    expect(r.headers.get("location")).toBeNull();
    const html = await r.text();
    expect(html).toContain("No access");
    expect(html).toContain(`<span class="mono">${stranger}</span> doesn't have access to this site`);
    expect(html).toContain("Try a different Google account");
    expect(html).toContain("Use email link instead");
    for (const q of [
      ["SELECT COUNT(*) AS c FROM users WHERE email = ?1", stranger],
      ["SELECT COUNT(*) AS c FROM api_keys WHERE email = ?1", stranger],
      ["SELECT COUNT(*) AS c FROM account_sessions WHERE email = ?1", stranger],
      ["SELECT COUNT(*) AS c FROM magic_links WHERE email = ?1", stranger],
    ]) {
      expect(((await e.DB.prepare(q[0]).bind(q[1]).first()) as any).c, q[0]).toBe(0);
    }
    expect(await googleSignIn(t.slug, stranger)).toBeNull();
  });

  it("an unverified Google email is rejected even if it is on the allowlist", async () => {
    const t = await restrictedSite({}, 1);
    expect(await googleSignIn(t.slug, t.viewers[0], { verified: false })).toBeNull();
  });

  it("3. missing, wrong or reused state fails; a wrong or absent binding cookie fails; an expired state fails", async () => {
    const t = await restrictedSite({}, 1);
    const start = async () => (await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug) })) as any;

    const s = await start();
    const cb = await mockAuthorize(s, t.viewers[0]);

    const noState = new URL(cb);
    noState.searchParams.delete("state");
    expect((await callback(noState, s.binding)).status).toBe(400);
    const wrongState = new URL(cb);
    wrongState.searchParams.set("state", "x".repeat(43));
    expect((await callback(wrongState, s.binding)).status).toBe(400);

    // Valid state, but the cookie is absent or belongs to another browser.
    expect((await callback(cb, null)).status).toBe(400);
    const other = await start();
    expect((await callback(cb, other.binding)).status).toBe(400);

    // The right state with the right cookie still works afterwards (failures did not burn it)...
    const ok = await callback(cb, s.binding);
    expect(ok.status).toBe(302);
    // ...once.
    expect((await callback(cb, s.binding)).status).toBe(400);

    // Expired.
    const old = await start();
    await e.DB.prepare("UPDATE oauth_states SET expires_at = ? WHERE state_hash = ?").bind(1, await sha(old.state)).run();
    expect((await callback(await mockAuthorize(old, t.viewers[0]), old.binding)).status).toBe(400);
  });

  it("clears the binding cookie in every outcome and never leaks details", async () => {
    const t = await restrictedSite({}, 1);
    const s = (await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug) })) as any;
    const bad = await callback(new URL(`http://auth.${ROOT}/oauth/google/callback?code=zzz&state=${"y".repeat(43)}`), s.binding);
    expect(bad.headers.get("set-cookie")).toContain("omee_oauth=; ");
    expect(bad.headers.get("set-cookie")).toContain("Max-Age=0");
    const good = await callback(await mockAuthorize(s, t.viewers[0]), s.binding);
    expect(good.headers.get("set-cookie")).toContain("Max-Age=0");
    const cancelled = await SELF.fetch(authUrl("/oauth/google/callback?error=access_denied"), { headers: { "cf-connecting-ip": randIp() } });
    expect(await cancelled.text()).toContain("Sign-in was cancelled");
  });

  it("4. the callback ignores return, slug and next in its own query; the target comes from stored state", async () => {
    const t = await restrictedSite({}, 1);
    const other = await restrictedSite({}, 1);
    const s = (await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug, "/deep/page?x=1") })) as any;
    const cb = await mockAuthorize(s, t.viewers[0]);
    const r = await callback(cb, s.binding, { return: "http://evil.com/", slug: other.slug, next: "/steal", purpose: "account" });
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get("location")!);
    expect(loc.host).toBe(`${t.slug}.${ROOT}`);
    expect(loc.pathname).toBe("/.omee/session");
    const sess = await SELF.fetch(loc.toString(), { redirect: "manual" });
    expect(sess.headers.get("location")).toBe("/deep/page?x=1");
  });

  it("start sanitises the return target and rejects unknown sites and unknown purposes", async () => {
    const t = await restrictedSite({}, 1);
    const s = (await googleStart({ purpose: "site", slug: t.slug, return: "http://evil.com/" })) as any;
    const r = await callback(await mockAuthorize(s, t.viewers[0]), s.binding);
    const sess = await SELF.fetch(r.headers.get("location")!, { redirect: "manual" });
    expect(sess.headers.get("location")).toBe("/");
    expect((await googleStart({ purpose: "site", slug: "no-such-site-zz", return: "x" })).status).toBe(404);
    expect((await googleStart({ purpose: "bogus" })).status).toBe(404);
  });
});

async function sha(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("methods: acceptance 6-8", () => {
  it("6. ['magic'] hides the Google button, blocks start, and invalidates Google sessions for non-owners", async () => {
    const t = await restrictedSite({}, 1);
    const gate = await (await SELF.fetch(authUrl(`/access?slug=${t.slug}`))).text();
    expect(gate).toContain("Continue with Google");
    expect(gate).toContain('type="email"');

    const cookie = (await googleSignIn(t.slug, t.viewers[0]))!;
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(200);
    const magicCookie = (await signIn(t.slug, t.viewers[0]))!;

    // Changing methods bumps policy_version, which signs everyone out; the rule is also checked directly below.
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: t.viewers, methods: ["magic"] });
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(302);
    const gate2 = await (await SELF.fetch(authUrl(`/access?slug=${t.slug}`))).text();
    expect(gate2).not.toContain("Continue with Google");
    expect(gate2).toContain('type="email"');
    expect((await googleStart({ purpose: "site", slug: t.slug, return: siteUrl(t.slug) })).status).toBe(404);
    // A fresh magic sign-in works; a Google session minted under the old methods stays dead even with a matching pv.
    expect(await signIn(t.slug, t.viewers[0])).toMatch(/^omee_s=/);
    void magicCookie;
  });

  it("6. a session whose method is no longer allowed is rejected for non-owners even at the same policy version", async () => {
    const t = await restrictedSite({}, 1);
    const cookie = (await googleSignIn(t.slug, t.viewers[0]))!;
    // Flip the methods directly in D1, leaving policy_version alone.
    await e.DB.prepare("UPDATE sites SET auth_methods = '[\"magic\"]' WHERE slug = ?").bind(t.slug).run();
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(302);
    // The owner is exempt.
    const ownerCookie = (await signIn(t.slug, t.owner.email))!;
    expect((await siteFetch(t.slug, "/", { cookie: ownerCookie })).status).toBe(200);
  });

  it("6. ['google'] makes the email form send nothing (except for the owner), and the gate shows only Google", async () => {
    const t = await restrictedSite({}, 1);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: t.viewers, methods: ["google"] });
    const gate = await (await SELF.fetch(authUrl(`/access?slug=${t.slug}`))).text();
    expect(gate).toContain("Continue with Google");
    expect(gate).not.toContain('type="email"');
    const count = async () => ((await e.DB.prepare("SELECT COUNT(*) AS c FROM magic_links WHERE email = ?").bind(t.viewers[0]).first()) as any).c;
    const before = await count();
    expect(await signIn(t.slug, t.viewers[0])).toBeNull();
    expect(await count()).toBe(before);
    expect(await signIn(t.slug, t.owner.email)).toMatch(/^omee_s=/); // owner can always use either method
    expect(await googleSignIn(t.slug, t.viewers[0])).toMatch(/^omee_s=/);
  });

  it("methods validation and API round trip", async () => {
    const owner = await newUser();
    const s = await publish(owner.key, undefined, { "index.html": "x" });
    const get = async () => (await (await api(`/v1/sites/${s.slug}/access`, owner.key)).json()) as any;
    expect((await get()).methods).toEqual(["magic", "google"]);
    const pv = (await get()).policyVersion;
    expect((await setAccess(owner.key, s.slug, { mode: "restricted", methods: [] })).status).toBe(400);
    expect((await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["github"] })).status).toBe(400);
    const ok = await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["google", "google"] });
    expect(ok.status).toBe(200);
    const after = await get();
    expect(after.methods).toEqual(["google"]);
    expect(after.policyVersion).toBe(pv + 1);
    // Omitting methods keeps them.
    await setAccess(owner.key, s.slug, { mode: "restricted" });
    expect((await get()).methods).toEqual(["google"]);
  });

  it("7. the same email via magic link and via Google is the same principal (own documents cross over)", async () => {
    const t = await restrictedSite({ collections: { notes: { read: "viewer", create: "viewer", update: "own", delete: "own" } } }, 1);
    const viaMagic = (await signIn(t.slug, t.viewers[0]))!;
    const viaGoogle = (await googleSignIn(t.slug, t.viewers[0]))!;
    const created = await siteFetch(t.slug, "/.omee/data/notes", { method: "POST", cookie: viaMagic, json: { data: { t: "mine" } } });
    expect(created.status).toBe(201);
    const doc = (await created.json()) as any;
    const edited = await siteFetch(t.slug, `/.omee/data/notes/${doc.id}`, { method: "PATCH", cookie: viaGoogle, json: { data: { t: "edited via google" } } });
    expect(edited.status).toBe(200);
    expect(doc.createdBy ?? doc.created_by).toBe(t.viewers[0]);
    // A different person cannot edit it.
    const other = `${uniq("o")}@example.com`;
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewers[0], other] });
    const otherCookie = (await googleSignIn(t.slug, other))!;
    const nope = await siteFetch(t.slug, `/.omee/data/notes/${doc.id}`, { method: "PATCH", cookie: otherCookie, json: { data: { t: "no" } } });
    expect(nope.status).toBe(403);
  });

  it("8. mock routes are 404 off localhost even with GOOGLE_MOCK=1; google routes are 404 when unconfigured", async () => {
    const prod = { ...e, ROOT_DOMAIN: "omee.io", GOOGLE_MOCK: "1", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" };
    const authProd = "https://auth.omee.io";
    const get = (path: string, envx: any) => authApp.fetch(new Request(`${authProd}${path}`), envx, ctx);
    expect((await get("/oauth/mock/authorize?state=a&nonce=b&challenge=c", prod)).status).toBe(404);
    const post = await authApp.fetch(
      new Request(`${authProd}/oauth/mock/authorize`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "email=a%40b.com&state=a&nonce=b&challenge=c&verified=1" }),
      prod,
      ctx,
    );
    expect(post.status).toBe(404);
    expect((await get("/oauth/google/start?purpose=account", prod)).status).toBe(404);
    expect((await get("/oauth/google/callback?code=a&state=b", prod)).status).toBe(404);

    // Local host with no mock flag and no credentials: also 404.
    const bare = { ...e, GOOGLE_MOCK: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" };
    expect((await authApp.fetch(new Request(`http://auth.${ROOT}/oauth/google/start?purpose=account`), bare, ctx)).status).toBe(404);
    // With credentials configured (and no mock) production routes exist and redirect to Google.
    const real = { ...e, ROOT_DOMAIN: "omee.io", GOOGLE_MOCK: "" };
    const r = await authApp.fetch(new Request(`${authProd}/oauth/google/start?purpose=account&next=/keys`, { headers: { "cf-connecting-ip": randIp() } }), real, ctx);
    expect(r.status).toBe(302);
    const loc = new URL(r.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(loc.searchParams.get("redirect_uri")).toBe("https://auth.omee.io/oauth/google/callback");
    expect(loc.searchParams.get("scope")).toBe("openid email");
    expect(loc.searchParams.get("prompt")).toBe("select_account");
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(loc.searchParams.get("client_id")).toBe(e.GOOGLE_CLIENT_ID);
    expect(loc.searchParams.has("access_type")).toBe(false);
    expect(loc.searchParams.has("login_hint")).toBe(false);
    expect(loc.toString()).not.toContain(e.GOOGLE_CLIENT_SECRET);
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-omee_oauth=/); // and __Host- needs Path=/
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\/;/);
    expect(cookie).toMatch(/Max-Age=600/);
    expect(cookie).toMatch(/Secure/);
  });
});
