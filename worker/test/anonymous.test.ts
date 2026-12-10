import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { sweepExpired } from "../src/services";
import { api, apiUrl, newUser, randIp, sha256, siteFetch, uniq, noBadge } from "./helpers";
import { dash, dashLogin, post } from "./dash-helpers";

const e = env as any;

interface Anon {
  slug: string;
  url: string;
  claimToken: string;
  claimUrl: string;
  expiresAt: number;
}
const makeAnon = async (ip = randIp()): Promise<Anon> => {
  const r = await api("/v1/anonymous/sites", null, { method: "POST", json: {}, headers: { "cf-connecting-ip": ip } });
  expect(r.status).toBe(201);
  return (await r.json()) as Anon;
};

async function publishAnon(a: Anon, files: Record<string, string>) {
  const up = `up${uniq("")}${"x".repeat(8)}`;
  const manifest = [];
  for (const [p, content] of Object.entries(files)) {
    const bytes = new TextEncoder().encode(content);
    const r = await SELF.fetch(apiUrl(`/v1/sites/${a.slug}/files/${p}`), {
      method: "PUT",
      headers: { authorization: `Bearer ${a.claimToken}`, "content-type": "text/html", "x-omee-upload": up },
      body: bytes,
    });
    if (r.status !== 200) return r;
    manifest.push({ path: p, size: bytes.byteLength, sha256: await sha256(bytes.buffer as ArrayBuffer), contentType: "text/html" });
  }
  return api(`/v1/sites/${a.slug}/finalize`, a.claimToken, { method: "POST", json: { files: manifest }, headers: { "x-omee-upload": up } });
}

describe("anonymous publish", () => {
  it("creates a three-word site that expires in 24h, publishes with the claim token, and serves", async () => {
    const a = await makeAnon();
    expect(a.slug).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
    expect(a.claimToken.startsWith("omee_anon_")).toBe(true);
    expect(a.claimUrl).toBe(`http://localhost:8787/claim/${a.claimToken}`);
    expect(a.expiresAt - Math.floor(Date.now() / 1000)).toBeGreaterThan(24 * 3600 - 30);

    const fin = await publishAnon(a, { "index.html": "<h1>anon</h1>" });
    expect(fin.status).toBe(200);
    expect(noBadge(await (await siteFetch(a.slug, "/")).text())).toBe("<h1>anon</h1>");
  });

  it("the token reaches only its own site and cannot change access or claim", async () => {
    const a = await makeAnon();
    const b = await makeAnon();
    expect((await api(`/v1/sites/${b.slug}`, a.claimToken)).status).toBe(403);
    expect((await api(`/v1/sites/${a.slug}/access`, a.claimToken)).status).toBe(403);
    expect((await api("/v1/sites", a.claimToken)).status).toBe(403);
    expect((await api("/v1/keys", a.claimToken)).status).toBe(403);
    expect((await api(`/v1/sites/${a.slug}`, a.claimToken)).status).toBe(200);
  });

  it("caps a site at the anonymous quota", async () => {
    const a = await makeAnon();
    const r = await publishAnon(a, { "index.html": "x".repeat(2 * 1024 * 1024 + 1) });
    expect(r.status).toBe(413);
  });

  it("rate limits creation per IP", async () => {
    const ip = randIp();
    for (let i = 0; i < 5; i++) await makeAnon(ip);
    const r = await api("/v1/anonymous/sites", null, { method: "POST", json: {}, headers: { "cf-connecting-ip": ip } });
    expect(r.status).toBe(429);
  });

  it("an expired site is gone immediately, and the sweep deletes it and its files", async () => {
    const a = await makeAnon();
    await publishAnon(a, { "index.html": "<p>bye</p>" });
    await e.DB.prepare("UPDATE sites SET expires_at = ? WHERE slug = ?").bind(Math.floor(Date.now() / 1000) - 5, a.slug).run();
    expect((await siteFetch(a.slug, "/")).status).toBe(404);
    expect((await api(`/v1/sites/${a.slug}`, a.claimToken)).status).toBe(403);
    expect((await dash(`/claim/${a.claimToken}`, await dashLogin(`${uniq("c")}@example.com`))).status).toBe(404);

    expect(await sweepExpired(env as any)).toBeGreaterThanOrEqual(1);
    expect(await e.DB.prepare("SELECT slug FROM sites WHERE slug = ?").bind(a.slug).first()).toBeNull();
    expect((await e.SITES.list({ prefix: `sites/${a.slug}/` })).objects).toHaveLength(0);
  });

  it("claiming with an API key makes it permanent and moves ownership; the token stops working", async () => {
    const a = await makeAnon();
    await publishAnon(a, { "index.html": "<p>keep</p>" });
    const u = await newUser();
    expect((await api(`/v1/sites/${a.slug}/claim`, u.key, { method: "POST", json: { claimToken: "omee_anon_wrongwrongwrongwrongwrong" } })).status).toBe(404);
    const r = await api(`/v1/sites/${a.slug}/claim`, u.key, { method: "POST", json: { claimToken: a.claimToken } });
    expect(r.status).toBe(200);
    const row = await e.DB.prepare("SELECT owner_email, expires_at, claim_hash FROM sites WHERE slug = ?").bind(a.slug).first();
    expect(row).toEqual({ owner_email: u.email, expires_at: null, claim_hash: null });
    expect(((await (await api(`/v1/sites/${a.slug}`, u.key)).json()) as any).slug).toBe(a.slug);
    expect((await api(`/v1/sites/${a.slug}`, a.claimToken)).status).toBe(403);
    expect((await api(`/v1/sites/${a.slug}/claim`, u.key, { method: "POST", json: { claimToken: a.claimToken } })).status).toBe(404);
    expect(await sweepExpired(env as any)).toBeGreaterThanOrEqual(0);
    expect((await siteFetch(a.slug, "/")).status).toBe(200);
  });

  it("claim page: sign-in redirect, confirm, then ownership", async () => {
    const a = await makeAnon();
    await publishAnon(a, { "index.html": "<p>hi</p>" });
    const out = await dash(`/claim/${a.claimToken}`, null);
    expect(out.status).toBe(302);
    expect(out.headers.get("location")).toContain("/login?next=");

    const email = `${uniq("c")}@example.com`;
    const cookie = await dashLogin(email);
    const page = await dash(`/claim/${a.claimToken}`, cookie);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(a.slug);
    const done = await post(`/claim/${a.claimToken}`, cookie);
    expect(done.status).toBe(303);
    expect((await e.DB.prepare("SELECT owner_email FROM sites WHERE slug = ?").bind(a.slug).first()).owner_email).toBe(email);
    expect((await dash(`/claim/${a.claimToken}`, cookie)).status).toBe(404);
  });

  it("claim respects the account storage quota", async () => {
    const a = await makeAnon();
    await publishAnon(a, { "index.html": "y".repeat(15000) });
    const u = await newUser();
    // fill the account (quota is 20000 bytes in tests)
    const s = await api("/v1/sites", u.key, { method: "POST", json: {} });
    const slug = ((await s.json()) as any).slug;
    const up = `up${uniq("")}${"x".repeat(8)}`;
    const body = "z".repeat(10000);
    await SELF.fetch(apiUrl(`/v1/sites/${slug}/files/index.html`), { method: "PUT", headers: { authorization: `Bearer ${u.key}`, "content-type": "text/html", "x-omee-upload": up }, body });
    await api(`/v1/sites/${slug}/finalize`, u.key, { method: "POST", headers: { "x-omee-upload": up }, json: { files: [{ path: "index.html", size: 10000, sha256: await sha256(body), contentType: "text/html" }] } });
    const r = await api(`/v1/sites/${a.slug}/claim`, u.key, { method: "POST", json: { claimToken: a.claimToken } });
    expect(r.status).toBe(413);
  });
});
