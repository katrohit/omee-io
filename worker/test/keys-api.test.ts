import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ulid } from "../src/crypto";
import { createKey } from "../src/services";
import { api, newUser, sha256, uniq } from "./helpers";

const e = env as any;

async function addKeys(email: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await e.DB
      .prepare("INSERT INTO api_keys (id, email, key_hash, created_at, label, prefix) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(ulid(), email, await sha256(`filler-${uniq()}-${i}`), Math.floor(Date.now() / 1000), `filler-${i}`, "abcdefgh")
      .run();
  }
}

describe("19. API keys", () => {
  it("creates a key shown once; the list shows only label and prefix", async () => {
    const u = await newUser();
    const r = await api("/v1/keys", u.key, { method: "POST", json: { label: "laptop" } });
    expect(r.status).toBe(201);
    const k = (await r.json()) as any;
    expect(k.apiKey).toMatch(/^omee_/);
    expect(k.prefix).toBe(k.apiKey.slice("omee_".length, "omee_".length + 8));
    expect(k.label).toBe("laptop");

    const list = await api("/v1/keys", u.key);
    const text = await list.text();
    expect(text).not.toContain(k.apiKey);
    expect(text).not.toContain(await sha256(k.apiKey));
    const keys = (JSON.parse(text) as any).keys as any[];
    const mine = keys.find((x) => x.id === k.id);
    expect(mine).toMatchObject({ label: "laptop", prefix: k.prefix, status: "active" });
    expect(Object.keys(mine).sort()).toEqual(["createdAt", "id", "label", "lastUsedAt", "prefix", "status"]);
    // The login key shows up as 'cli'.
    expect(keys.some((x) => x.label === "cli")).toBe(true);
    // The new key works.
    expect((await api("/v1/whoami", k.apiKey)).status).toBe(200);
  });

  it("a revoked key fails on the next API call; others keep working; revoke is scoped to the owner", async () => {
    const u = await newUser();
    const other = await newUser();
    const k = (await (await api("/v1/keys", u.key, { method: "POST", json: { label: "temp" } })).json()) as any;
    expect((await api("/v1/whoami", k.apiKey)).status).toBe(200);

    // Someone else cannot revoke it.
    expect((await api(`/v1/keys/${k.id}`, other.key, { method: "DELETE" })).status).toBe(404);
    expect((await api("/v1/whoami", k.apiKey)).status).toBe(200);

    expect((await api(`/v1/keys/${k.id}`, u.key, { method: "DELETE" })).status).toBe(200);
    expect((await api("/v1/whoami", k.apiKey)).status).toBe(403);
    expect((await api("/v1/whoami", u.key)).status).toBe(200);
    const listed = (((await (await api("/v1/keys", u.key)).json()) as any).keys as any[]).find((x) => x.id === k.id);
    expect(listed.status).toBe("revoked");
    // Revoking again is harmless; an unknown id is a 404.
    expect((await api(`/v1/keys/${k.id}`, u.key, { method: "DELETE" })).status).toBe(200);
    expect((await api(`/v1/keys/${ulid()}`, u.key, { method: "DELETE" })).status).toBe(404);

    // A key can revoke itself.
    expect((await api(`/v1/keys/${(await keyIdOf(u.email, u.key))}`, u.key, { method: "DELETE" })).status).toBe(200);
    expect((await api("/v1/whoami", u.key)).status).toBe(403);
  });

  it("a revoked key cannot create or list keys, and cookies cannot manage keys at all", async () => {
    const u = await newUser();
    expect((await api("/v1/keys", null)).status).toBe(403);
    expect((await api("/v1/keys", null, { method: "POST", json: { label: "x" }, headers: { cookie: "omee_a=abc; omee_s=abc" } })).status).toBe(403);
    const k = (await (await api("/v1/keys", u.key, { method: "POST", json: { label: "gone" } })).json()) as any;
    await api(`/v1/keys/${k.id}`, u.key, { method: "DELETE" });
    expect((await api("/v1/keys", k.apiKey)).status).toBe(403);
    expect((await api("/v1/keys", k.apiKey, { method: "POST", json: { label: "x" } })).status).toBe(403);
  });

  it("the 21st active key is refused with quota_exceeded", async () => {
    const u = await newUser(); // 1 active (cli)
    await addKeys(u.email, 18); // 19 active
    const twentieth = await api("/v1/keys", u.key, { method: "POST", json: { label: "twentieth" } });
    expect(twentieth.status).toBe(201);
    const twentyFirst = await api("/v1/keys", u.key, { method: "POST", json: { label: "twenty-first" } });
    expect(twentyFirst.status).toBe(403);
    expect(((await twentyFirst.json()) as any).error.code).toBe("quota_exceeded");
    // Revoking one frees a slot.
    const k = (await (await api("/v1/keys", u.key)).json()) as any;
    const victim = k.keys.find((x: any) => x.label === "filler-0");
    await api(`/v1/keys/${victim.id}`, u.key, { method: "DELETE" });
    expect((await api("/v1/keys", u.key, { method: "POST", json: { label: "again" } })).status).toBe(201);
  });

  it("login never fails on the quota: the oldest key is retired instead", async () => {
    const u = await newUser();
    await addKeys(u.email, 19); // 20 active
    const r = await createKey(e, u.email, "cli", { explicit: false });
    expect(r.ok).toBe(true);
    const active = ((await e.DB.prepare("SELECT COUNT(*) AS c FROM api_keys WHERE email = ? AND revoked_at IS NULL").bind(u.email).first()) as any).c;
    expect(active).toBe(20);
  });

  it("validates the label and rate limits key creation (10 per hour per user)", async () => {
    const u = await newUser();
    for (const label of ["", "   ", "x".repeat(41)]) expect((await api("/v1/keys", u.key, { method: "POST", json: { label } })).status, JSON.stringify(label)).toBe(400);
    expect((await api("/v1/keys", u.key, { method: "POST", json: {} })).status).toBe(400);
    expect((await api("/v1/keys", u.key, { method: "POST", json: { label: "x".repeat(40) } })).status).toBe(201);
    await e.DB.prepare("DELETE FROM rate_events WHERE key = ?").bind(`key:create:${u.email}`).run();
    let last = 0;
    const v = await newUser();
    for (let i = 0; i < 12; i++) last = (await api("/v1/keys", v.key, { method: "POST", json: { label: `k${i}` } })).status;
    expect(last).toBe(429);
  });

  it("legacy keys without a label still authenticate", async () => {
    const u = await newUser();
    const legacy = `omee_legacy${uniq("x")}${"0".repeat(30)}`;
    await e.DB.prepare("INSERT INTO api_keys (id, email, key_hash, created_at) VALUES (?, ?, ?, ?)").bind(ulid(), u.email, await sha256(legacy), 1).run();
    expect((await api("/v1/whoami", legacy)).status).toBe(200);
  });
});

async function keyIdOf(email: string, key: string): Promise<string> {
  const r = (await e.DB.prepare("SELECT id FROM api_keys WHERE key_hash = ?").bind(await sha256(key)).first()) as any;
  return r.id;
}

describe("20. site quota through the API", () => {
  it("refuses site 21 with 403 quota_exceeded, and deleting one frees a slot", async () => {
    const u = await newUser();
    for (let i = 0; i < 20; i++) {
      await e.DB.prepare("INSERT INTO sites (slug, owner_email, created_at, updated_at) VALUES (?, ?, 1, 1)").bind(`quota-${uniq("s")}${i}`, u.email).run();
    }
    const r = await api("/v1/sites", u.key, { method: "POST", json: {} });
    expect(r.status).toBe(403);
    expect(((await r.json()) as any).error.code).toBe("quota_exceeded");
    const named = await api("/v1/sites", u.key, { method: "POST", json: { slug: `named-${uniq("n")}` } });
    expect(named.status).toBe(403);

    const first = (await e.DB.prepare("SELECT slug FROM sites WHERE owner_email = ? LIMIT 1").bind(u.email).first()) as any;
    expect((await api(`/v1/sites/${first.slug}`, u.key, { method: "DELETE" })).status).toBe(200);
    expect((await api("/v1/sites", u.key, { method: "POST", json: {} })).status).toBe(201);
  });

  it("limits site creation to 20 per hour per user", async () => {
    const u = await newUser();
    const results: number[] = [];
    for (let i = 0; i < 3; i++) results.push((await api("/v1/sites", u.key, { method: "POST", json: {} })).status);
    expect(results).toEqual([201, 201, 201]);
    // Fill the hourly window, then the next attempt is rate limited rather than quota-refused.
    for (let i = 0; i < 20; i++) await e.DB.prepare("INSERT INTO rate_events (key, at) VALUES (?, ?)").bind(`site:create:${u.email}`, Date.now()).run();
    const r = await api("/v1/sites", u.key, { method: "POST", json: {} });
    expect(r.status).toBe(429);
  });
});
