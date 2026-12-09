import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { siteFetch, uniq, newUser, api } from "./helpers";
import { countRows, dash, dashLogin, ownerWithSite, post } from "./dash-helpers";

const e = env as any;

describe("dashboard: publish a page", () => {
  it("a site created in the dashboard shows a starter page, not 'nothing published'", async () => {
    const u = await newUser();
    const cookie = await dashLogin(u.email);
    const slug = uniq("starter").replace(/_/g, "-").toLowerCase();
    const r = await post("/sites", cookie, { slug });
    expect(r.status).toBe(303);
    const live = await siteFetch(slug, "/");
    expect(live.status).toBe(200);
    expect(live.headers.get("content-type")).toContain("text/html");
    const html = await live.text();
    expect(html).toContain(slug);
    expect(html).not.toContain("<script");
  });

  it("an API-created site stays empty; the overview offers the paste box", async () => {
    const u = await newUser();
    const created = await api("/v1/sites", u.key, { method: "POST", json: {} });
    const { slug } = (await created.json()) as { slug: string };
    expect((await siteFetch(slug, "/")).status).toBe(404);
    const cookie = await dashLogin(u.email);
    const page = await (await dash(`/sites/${slug}`, cookie)).text();
    expect(page).toContain('name="html"');
    expect(page).toContain(`/sites/${slug}/publish`);
  });

  it("pasting HTML publishes it as index.html and keeps the old version restorable", async () => {
    const o = await ownerWithSite({ "index.html": "<h1>old</h1>", "extra.txt": "x" });
    const r = await post(`/sites/${o.slug}/publish`, o.cookie, { html: "<!doctype html><h1>pasted</h1>" });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toContain("published=1");
    const live = await siteFetch(o.slug, "/");
    expect(await live.text()).toContain("pasted");
    expect((await siteFetch(o.slug, "/extra.txt")).status).toBe(404); // replaces the whole site
    expect(await countRows("SELECT COUNT(*) AS c FROM versions WHERE slug = ? AND finalized_at IS NOT NULL", o.slug)).toBe(2);
    const ok = await (await dash(`/sites/${o.slug}?published=1`, o.cookie)).text();
    expect(ok).toContain("Published");
  });

  it("rejects empty and oversized input without changing the site", async () => {
    const o = await ownerWithSite();
    const cur = async () => (await e.DB.prepare("SELECT current_version AS v FROM sites WHERE slug = ?").bind(o.slug).first()).v;
    const before = await cur();
    expect((await post(`/sites/${o.slug}/publish`, o.cookie, { html: "   " })).status).toBe(400);
    expect((await post(`/sites/${o.slug}/publish`, o.cookie, { html: "a".repeat(600 * 1024) })).status).toBe(413);
    expect(await cur()).toBe(before);
  });

  it("needs the CSRF token and ownership", async () => {
    const o = await ownerWithSite();
    const path = `/sites/${o.slug}/publish`;
    expect((await post(path, o.cookie, { html: "<p>x</p>" }, { csrf: null })).status).toBe(403);
    expect((await post(path, o.cookie, { html: "<p>x</p>" }, { origin: "http://evil.example" })).status).toBe(403);
    const other = await dashLogin(`${uniq("b")}@example.com`);
    expect((await post(path, other, { html: "<p>hijack</p>" })).status).toBe(404);
    expect(await (await siteFetch(o.slug, "/")).text()).toContain("hi");
  });
});
