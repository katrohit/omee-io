import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { signToken } from "../src/crypto";
import { ROOT, SECRET, api, authUrl, newUser, publish, randIp, setAccess, signIn, siteFetch, siteUrl, uniq } from "./helpers";

const form = (path: string, fields: Record<string, string>, ip = randIp()) =>
  SELF.fetch(authUrl(path), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": ip },
    body: new URLSearchParams(fields),
  });

/** Follows a handoff URL to the site and returns the session cookie. */
async function cookieFrom(handoff: string): Promise<string> {
  const s = await SELF.fetch(handoff, { redirect: "manual" });
  const c = s.headers.get("set-cookie");
  if (!c) throw new Error("no session cookie");
  return c.split(";")[0];
}

async function setup(methods: string[], password?: string) {
  const owner = await newUser();
  const viewer = `${uniq("v")}@example.com`;
  const s = await publish(owner.key, undefined, { "index.html": "<h1>private</h1>" });
  const acc = await setAccess(owner.key, s.slug, { mode: "restricted", allowedEmails: [viewer], methods, ...(password ? { password } : {}) });
  expect(acc.status).toBe(200);
  const ret = siteUrl(s.slug);
  const ask = async (email: string) => ((await (await form("/access/code", { slug: s.slug, email, return: ret })).json()) as { code?: string }).code;
  const verify = (email: string, code: string, ip?: string) => form("/access/code/verify", { slug: s.slug, email, code, return: ret }, ip);
  const login = (email: string, pw: string, ip?: string) => form("/access/password", { slug: s.slug, email, password: pw, return: ret }, ip);
  return { owner, viewer, slug: s.slug, ret, ask, verify, login };
}

const meMethod = async (slug: string, cookie: string) => ((await (await siteFetch(slug, "/.omee/me", { cookie })).json()) as { email: string; method: string });

describe("access settings for password", () => {
  it("needs a password (8 to 200 characters) to turn the method on, and reports hasPassword", async () => {
    const owner = await newUser();
    const s = await publish(owner.key, undefined, { "index.html": "x" });
    const none = await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["password"] });
    expect(none.status).toBe(400);
    expect(JSON.stringify(await none.json())).toContain("set a password");
    const short = await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["password"], password: "short" });
    expect(short.status).toBe(400);
    const good = await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["magic", "password"], password: "correct horse" });
    expect(good.status).toBe(200);
    const body = (await good.json()) as { methods: string[]; hasPassword: boolean };
    expect(body.methods).toEqual(["magic", "password"]);
    expect(body.hasPassword).toBe(true);
    // Leaving the password out keeps it; turning the method off forgets it.
    const keep = (await (await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["password"] })).json()) as { hasPassword: boolean };
    expect(keep.hasPassword).toBe(true);
    const off = (await (await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["magic"] })).json()) as { hasPassword: boolean };
    expect(off.hasPassword).toBe(false);
    expect((await setAccess(owner.key, s.slug, { mode: "restricted", methods: ["magic", "otp", "password", "google"], password: "another one" })).status).toBe(200);
  });

  it("the gate lists exactly the methods the site allows", async () => {
    const t = await setup(["magic", "otp", "password"], "correct horse");
    const html = await (await SELF.fetch(authUrl(`/access?slug=${t.slug}`))).text();
    expect(html).toContain("Email me a link");
    expect(html).toContain("Email me a code");
    expect(html).toContain("Sign in with password");
    const only = await setup(["otp"]);
    const h2 = await (await SELF.fetch(authUrl(`/access?slug=${only.slug}`))).text();
    expect(h2).toContain("Email me a code");
    expect(h2).not.toContain("Email me a link");
    expect(h2).not.toContain("Sign in with password");
  });
});

describe("email code sign-in", () => {
  it("signs an invited viewer in, and the code works once", async () => {
    const t = await setup(["otp"]);
    const code = await t.ask(t.viewer);
    expect(code).toMatch(/^\d{6}$/);
    const v = await t.verify(t.viewer, code!);
    expect(v.status).toBe(200);
    const { handoff } = (await v.json()) as { handoff: string };
    const cookie = await cookieFrom(handoff);
    const me = await meMethod(t.slug, cookie);
    expect(me.email).toBe(t.viewer);
    expect(me.method).toBe("otp");
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(200);
    expect((await t.verify(t.viewer, code!)).status).toBe(400); // already used
  });

  it("issues no code to an address that is not invited, or when the method is off", async () => {
    const t = await setup(["otp"]);
    expect(await t.ask(`${uniq("x")}@example.com`)).toBeUndefined();
    const off = await setup(["magic"]);
    expect(await off.ask(off.viewer)).toBeUndefined();
  });

  it("a wrong code fails, and five wrong guesses kill the code even if the next one is right", async () => {
    const t = await setup(["otp"]);
    const code = (await t.ask(t.viewer))!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await t.verify(t.viewer, wrong)).status).toBe(400);
    expect((await t.verify(t.viewer, code)).status).toBe(400);
    // Asking again replaces it and resets the count.
    const fresh = (await t.ask(t.viewer))!;
    expect((await t.verify(t.viewer, fresh)).status).toBe(200);
  });

  it("a code is not valid for another address or another site, and policy changes sign people out", async () => {
    const t = await setup(["otp"]);
    const code = (await t.ask(t.viewer))!;
    expect((await t.verify(`${uniq("x")}@example.com`, code)).status).toBe(400);
    const v = await t.verify(t.viewer, code);
    const cookie = await cookieFrom(((await v.json()) as { handoff: string }).handoff);
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(200);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewer], methods: ["magic"] });
    expect((await siteFetch(t.slug, "/", { cookie })).status).not.toBe(200);
  });

  it("browsers get the code form, not JSON, and a wrong code re-shows it with a plain message", async () => {
    const t = await setup(["otp"]);
    const r = await SELF.fetch(authUrl("/access/code"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp() },
      body: new URLSearchParams({ slug: t.slug, email: t.viewer, return: t.ret }),
    });
    expect(await r.text()).toContain("6-digit code");
    const bad = await SELF.fetch(authUrl("/access/code/verify"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp() },
      body: new URLSearchParams({ slug: t.slug, email: t.viewer, code: "123456", return: t.ret }),
    });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("wrong or has expired");
  });
});

describe("password sign-in", () => {
  const PW = "correct horse";

  it("signs an invited viewer in with the shared password", async () => {
    const t = await setup(["password"], PW);
    const r = await t.login(t.viewer, PW);
    expect(r.status).toBe(200);
    const cookie = await cookieFrom(((await r.json()) as { handoff: string }).handoff);
    const me = await meMethod(t.slug, cookie);
    expect(me.email).toBe(t.viewer);
    expect(me.method).toBe("password");
  });

  it("rejects a wrong password, and the right password for an address that is not invited", async () => {
    const t = await setup(["password"], PW);
    expect((await t.login(t.viewer, "wrong password")).status).toBe(401);
    expect((await t.login(`${uniq("x")}@example.com`, PW)).status).toBe(401);
  });

  it("never signs anyone in as the owner: the password says nothing about whose address was typed", async () => {
    const t = await setup(["password", "magic"], PW);
    const r = await t.login(t.owner.email, PW);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ ok: false }); // the same answer as a wrong password
    // Listing the owner's own address, or their whole domain, does not open it either.
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewer, t.owner.email], allowedDomains: ["example.com"], methods: ["password", "magic"] });
    expect((await t.login(t.owner.email, PW)).status).toBe(401);
    expect((await t.login(t.viewer, PW)).status).toBe(200);
    // The owner still gets in by any method that proves the address, even one the site does not offer viewers.
    expect(await signIn(t.slug, t.owner.email)).toMatch(/^omee_s=/);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewer], methods: ["password"] });
    expect(await signIn(t.slug, t.owner.email)).toMatch(/^omee_s=/);
  });

  it("an owner session or sign-in token already issued for the password method stops working", async () => {
    const t = await setup(["password"], PW);
    const pv = ((await (await api(`/v1/sites/${t.slug}/access`, t.owner.key)).json()) as { policyVersion: number }).policyVersion;
    const exp = Math.floor(Date.now() / 1000) + 50;
    const session = await signToken(SECRET, { typ: "session", slug: t.slug, email: t.owner.email, m: "password", pv, iat: exp - 60, exp });
    expect((await siteFetch(t.slug, "/", { cookie: `omee_s=${session}` })).status).toBe(302);
    const handoff = await signToken(SECRET, { typ: "handoff", slug: t.slug, host: new URL(siteUrl(t.slug)).host, email: t.owner.email, m: "password", pv, jti: uniq("jti-padding-"), exp, p: "/" });
    expect((await siteFetch(t.slug, `/.omee/session?t=${encodeURIComponent(handoff)}`)).status).toBe(400);
  });

  it("the gate tells owners where to sign in, without saying who the owner is", async () => {
    const t = await setup(["password"], PW);
    const html = await (await SELF.fetch(authUrl(`/access?slug=${t.slug}`))).text();
    expect(html).toContain(`href="http://${ROOT}/login?next=%2Fsites%2F${t.slug}"`);
    expect(html).not.toContain(t.owner.email);
    const magic = await setup(["magic"]);
    expect(await (await SELF.fetch(authUrl(`/access?slug=${magic.slug}`))).text()).not.toContain("/login?next=");
  });

  it("changing the password signs everyone out and retires the old one; turning it off retires it entirely", async () => {
    const t = await setup(["password"], PW);
    const cookie = await cookieFrom(((await (await t.login(t.viewer, PW)).json()) as { handoff: string }).handoff);
    expect((await siteFetch(t.slug, "/", { cookie })).status).toBe(200);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewer], methods: ["password"], password: "a brand new one" });
    expect((await siteFetch(t.slug, "/", { cookie })).status).not.toBe(200);
    expect((await t.login(t.viewer, PW)).status).toBe(401);
    expect((await t.login(t.viewer, "a brand new one")).status).toBe(200);
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewer], methods: ["magic"] });
    expect((await t.login(t.viewer, "a brand new one")).status).toBe(401);
  });

  it("stores only a salted hash, never the password", async () => {
    const t = await setup(["password"], PW);
    const { env } = await import("cloudflare:workers");
    const row = await env.DB.prepare("SELECT password_hash, password_salt FROM sites WHERE slug = ?").bind(t.slug).first<{ password_hash: string; password_salt: string }>();
    expect(row!.password_hash).toBeTruthy();
    expect(row!.password_salt).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain(PW);
  });

  it("slows guessing: too many tries for one address are refused even with the right password", async () => {
    const t = await setup(["password"], PW);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await t.login(t.viewer, `guess number ${i}`)).status;
    expect(last).toBe(429);
    expect((await t.login(t.viewer, PW)).status).toBe(429);
  });

  it("the browser form shows a plain message on a wrong password", async () => {
    const t = await setup(["password"], PW);
    const r = await SELF.fetch(authUrl("/access/password"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp() },
      body: new URLSearchParams({ slug: t.slug, email: t.viewer, password: "nope nope nope", return: t.ret }),
    });
    expect(r.status).toBe(401);
    expect(await r.text()).toContain("That email or password is not right.");
  });
});
