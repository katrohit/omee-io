import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api, newUser, publish } from "./helpers";

// vitest.config.ts sets ACCOUNT_QUOTA_BYTES = 20000 for tests.
const big = (n: number, ch = "x") => ch.repeat(n);

describe("per-email storage quota", () => {
  it("counts live files across all of an email's sites and rejects the publish that would exceed it", async () => {
    const u = await newUser();
    const a = await publish(u.key, undefined, { "index.html": big(12000) });
    expect(a.status).toBe(200);

    const b = await publish(u.key, undefined, { "index.html": big(9000) }); // 12000 + 9000 > 20000
    expect(b.status).toBe(413);
    expect(b.body.error.code).toBe("too_large");
    expect(b.body.error.message).toContain("storage limit");

    const fits = await publish(u.key, undefined, { "index.html": big(8000) }); // exactly 20000
    expect(fits.status).toBe(200);
    const over = await publish(u.key, undefined, { "index.html": big(1) });
    expect(over.status).toBe(413);
  });

  it("republishing a site replaces its own usage instead of adding to it", async () => {
    const u = await newUser();
    const a = await publish(u.key, undefined, { "index.html": big(15000) });
    const again = await publish(u.key, a.slug, { "index.html": big(19000, "y") });
    expect(again.status).toBe(200);
    const tooBig = await publish(u.key, a.slug, { "index.html": big(20001, "z") });
    expect(tooBig.status).toBe(413);
    // the rejected publish left the live site untouched
    expect(((await (await api("/v1/usage", u.key)).json()) as any).usedBytes).toBe(19000);
  });

  it("is per email: another account is unaffected", async () => {
    const a = await newUser();
    const b = await newUser();
    expect((await publish(a.key, undefined, { "index.html": big(20000) })).status).toBe(200);
    expect((await publish(b.key, undefined, { "index.html": big(20000) })).status).toBe(200);
  });

  it("rejects oversized files while staging, before finalize, and reports usage", async () => {
    const u = await newUser();
    const c = (await (await api("/v1/sites", u.key, { method: "POST", json: {} })).json()) as { slug: string };
    const put = await api(`/v1/sites/${c.slug}/files/index.html`, u.key, { method: "PUT", body: big(20001), headers: { "x-omee-upload": "upload-staging-1" } });
    expect(put.status).toBe(413);
    // two files that are each fine but together exceed the cap
    const ok1 = await api(`/v1/sites/${c.slug}/files/a.txt`, u.key, { method: "PUT", body: big(12000), headers: { "x-omee-upload": "upload-staging-2" } });
    expect(ok1.status).toBe(200);
    const no2 = await api(`/v1/sites/${c.slug}/files/b.txt`, u.key, { method: "PUT", body: big(9000), headers: { "x-omee-upload": "upload-staging-2" } });
    expect(no2.status).toBe(413);

    const s = await publish(u.key, undefined, { "index.html": big(500), "x.txt": big(700) });
    const usage = (await (await api("/v1/usage", u.key)).json()) as any;
    expect(usage.limitBytes).toBe(20000);
    expect(usage.usedBytes).toBe(1200);
    expect(usage.sites).toEqual([{ slug: s.slug, bytes: 1200 }]);
  });

  it("refuses to restore a version that no longer fits next to the owner's other sites", async () => {
    const u = await newUser();
    const a = await publish(u.key, undefined, { "index.html": big(15000) });
    await publish(u.key, a.slug, { "index.html": big(100, "s") }); // A is now small
    expect((await publish(u.key, undefined, { "index.html": big(15000) })).status).toBe(200); // B takes the room
    const r = await api(`/v1/sites/${a.slug}/versions/${a.versionId}/restore`, u.key, { method: "POST" });
    expect(r.status).toBe(413);
  });

  it("keeps only the live version plus the newest others, and deletes pruned files", async () => {
    const u = await newUser();
    let slug: string | undefined;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await publish(u.key, slug, { "index.html": `version ${i}` });
      expect(p.status).toBe(200);
      slug = p.slug;
      ids.push(p.versionId);
    }
    const list = (await (await api(`/v1/sites/${slug}/versions`, u.key)).json()) as { versions: { id: string; current: boolean }[] };
    expect(list.versions.map((v) => v.id)).toEqual([ids[4], ids[3], ids[2]]);
    expect(list.versions[0].current).toBe(true);
    // pruned versions' files are gone from storage, kept ones remain
    expect((await env.SITES.list({ prefix: `sites/${slug}/${ids[0]}/` })).objects).toHaveLength(0);
    expect((await env.SITES.list({ prefix: `sites/${slug}/${ids[1]}/` })).objects).toHaveLength(0);
    expect((await env.SITES.list({ prefix: `sites/${slug}/${ids[2]}/` })).objects).toHaveLength(1);
    // restoring an older kept version works, and the live version is never pruned
    expect((await api(`/v1/sites/${slug}/versions/${ids[2]}/restore`, u.key, { method: "POST" })).status).toBe(200);
    const next = await publish(u.key, slug, { "index.html": "version 5" });
    const after = (await (await api(`/v1/sites/${slug}/versions`, u.key)).json()) as { versions: { id: string }[] };
    expect(after.versions.map((v) => v.id)).toContain(next.versionId);
    expect(after.versions.length).toBeLessThanOrEqual(3);
  });
});
