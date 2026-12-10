import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { safePath } from "../src/api";
import { api, newUser, publish, siteFetch, noBadge } from "./helpers";

describe("1. publish", () => {
  it("publishes a 2-file site, serves / and a nested path, dedupes identical republish, restores an older version", async () => {
    const u = await newUser();
    const v1 = await publish(u.key, undefined, { "index.html": "<h1>one</h1>", "docs/guide.html": "<p>guide</p>" });
    expect(v1.status).toBe(200);
    expect(v1.unchanged).toBe(false);

    const root = await siteFetch(v1.slug, "/");
    expect(root.status).toBe(200);
    expect(noBadge(await root.text())).toBe("<h1>one</h1>");
    expect(root.headers.get("content-type")).toContain("text/html");
    expect(root.headers.get("x-content-type-options")).toBe("nosniff");
    expect(root.headers.get("cache-control")).toBe("public, max-age=60");
    const nested = await siteFetch(v1.slug, "/docs/guide.html");
    expect(noBadge(await nested.text())).toBe("<p>guide</p>");

    // identical files => unchanged
    const again = await publish(u.key, v1.slug, { "index.html": "<h1>one</h1>", "docs/guide.html": "<p>guide</p>" });
    expect(again.unchanged).toBe(true);
    expect(again.versionId).toBe(v1.versionId);

    // new content => new version
    const v2 = await publish(u.key, v1.slug, { "index.html": "<h1>two</h1>", "docs/guide.html": "<p>guide</p>" });
    expect(v2.unchanged).toBe(false);
    expect(noBadge(await (await siteFetch(v1.slug, "/")).text())).toBe("<h1>two</h1>");

    const list = (await (await api(`/v1/sites/${v1.slug}/versions`, u.key)).json()) as { versions: { id: string; current: boolean }[] };
    expect(list.versions).toHaveLength(2);

    const restored = await api(`/v1/sites/${v1.slug}/versions/${v1.versionId}/restore`, u.key, { method: "POST" });
    expect(restored.status).toBe(200);
    expect(noBadge(await (await siteFetch(v1.slug, "/")).text())).toBe("<h1>one</h1>");
  });

  it("serves path/index.html for extensionless paths and 404.html when missing", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "home", "blog/index.html": "blog", "404.html": "custom 404" });
    expect(noBadge(await (await siteFetch(s.slug, "/blog")).text())).toBe("blog");
    const missing = await siteFetch(s.slug, "/nope");
    expect(missing.status).toBe(404);
    expect(noBadge(await missing.text())).toBe("custom 404");
  });

  it("never serves /.omee/* from R2 and rejects path traversal at upload", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "x", ".omee/app.json": JSON.stringify({ collections: {} }) });
    const r = await siteFetch(s.slug, "/.omee/app.json");
    expect(r.status).toBe(404);
    expect(await r.text()).not.toContain("collections");

    // fetch() normalizes literal "../" client-side, so test the validator directly and
    // exercise the server with encoded separators that survive URL parsing.
    for (const bad of ["../x", "a/../b", "a//b", "/abs", "a\\b", "a\0b", "./x", ""]) expect(safePath(bad), JSON.stringify(bad)).toBeNull();
    expect(safePath("a/b.html")).toBe("a/b.html");
    for (const bad of ["a%2F..%2Fb", "..%2Fx.html", "a%5Cb", "a%2F%2Fb", "%00x"]) {
      const put = await SELF.fetch(`http://api.localhost:8787/v1/sites/${s.slug}/files/${bad}`, {
        method: "PUT",
        headers: { authorization: `Bearer ${u.key}` },
        body: "x",
      });
      expect(put.status, bad).toBe(400);
    }
  });

  it("rejects finalize when a file is missing or its hash is wrong, and invalid rules abort the whole publish", async () => {
    const u = await newUser();
    const c = (await (await api("/v1/sites", u.key, { method: "POST", json: {} })).json()) as { slug: string };
    const wrongHash = await api(`/v1/sites/${c.slug}/finalize`, u.key, {
      method: "POST",
      headers: { "x-omee-upload": "upload-doesnt-exist" },
      json: { files: [{ path: "index.html", size: 1, sha256: "0".repeat(64), contentType: "text/html" }] },
    });
    expect(wrongHash.status).toBe(400);

    const bad = await publish(u.key, c.slug, { "index.html": "x", ".omee/app.json": JSON.stringify({ collections: { Bad: {} } }) });
    expect(bad.status).toBe(400);
    expect((await siteFetch(c.slug, "/")).status).toBe(404); // nothing went live
  });

  it("only the owner can see or change a site; slugs are validated", async () => {
    const a = await newUser();
    const b = await newUser();
    const s = await publish(a.key, undefined, { "index.html": "x" });
    expect((await api(`/v1/sites/${s.slug}`, b.key)).status).toBe(404);
    expect((await api(`/v1/sites/${s.slug}`, null)).status).toBe(403);
    for (const slug of ["api", "auth", "www", "ab", "Bad_Slug", "1abc"]) {
      expect((await api("/v1/sites", a.key, { method: "POST", json: { slug } })).status, slug).toBe(400);
    }
    expect((await api("/v1/sites", a.key, { method: "POST", json: { slug: s.slug } })).status).toBe(409);
  });

  it("deleting a site removes it", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "x" });
    expect((await api(`/v1/sites/${s.slug}`, u.key, { method: "DELETE" })).status).toBe(200);
    expect((await siteFetch(s.slug, "/")).status).toBe(404);
  });

  it("the root host serves a plain home page and /llms.txt", async () => {
    const home = await SELF.fetch("http://localhost:8787/");
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("publish");
    const llms = await SELF.fetch("http://localhost:8787/llms.txt");
    expect(await llms.text()).toContain("omee publish");
  });
});
