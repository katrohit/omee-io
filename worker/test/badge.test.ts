import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { api, apiUrl, newUser, noBadge, publish, randIp, restrictedSite, sha256, siteFetch, uniq } from "./helpers";
import { dash, dashLogin, ownerWithSite, post } from "./dash-helpers";

const e = env as any;
const BADGE = '<aside id="omee-badge"';
const count = (s: string) => s.split(BADGE).length - 1;

async function makeAnon(files: Record<string, string>) {
  const r = await api("/v1/anonymous/sites", null, { method: "POST", json: {}, headers: { "cf-connecting-ip": randIp() } });
  const a = (await r.json()) as { slug: string; claimToken: string };
  const up = `up${uniq("")}${"x".repeat(8)}`;
  const manifest = [];
  for (const [p, content] of Object.entries(files)) {
    const bytes = new TextEncoder().encode(content);
    await SELF.fetch(apiUrl(`/v1/sites/${a.slug}/files/${p}`), {
      method: "PUT",
      headers: { authorization: `Bearer ${a.claimToken}`, "content-type": "text/html", "x-omee-upload": up },
      body: bytes,
    });
    manifest.push({ path: p, size: bytes.byteLength, sha256: await sha256(bytes.buffer as ArrayBuffer), contentType: "text/html" });
  }
  await api(`/v1/sites/${a.slug}/finalize`, a.claimToken, { method: "POST", json: { files: manifest }, headers: { "x-omee-upload": up } });
  return a;
}

describe("Built with omee badge: serving", () => {
  it("is on by default for owned sites, placed once just before </body>, and links home", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "<!doctype html><html><body><main>hi</main></body></html>", "app.css": "body{}" });
    const html = await (await siteFetch(s.slug, "/")).text();
    expect(count(html)).toBe(1);
    expect(html.indexOf(BADGE)).toBeLessThan(html.indexOf("</body>"));
    expect(html.indexOf("<main>hi</main>")).toBeLessThan(html.indexOf(BADGE));
    expect(html).toContain(`href="http://localhost:8787/?ref=badge&amp;site=${s.slug}"`);
    expect(html).toContain("Built with omee</span>");
    expect(noBadge(html)).toBe("<!doctype html><html><body><main>hi</main></body></html>");
    // Non-HTML files are untouched.
    expect(await (await siteFetch(s.slug, "/app.css")).text()).toBe("body{}");
  });

  it("is appended at the end of a page with no body tag, and on a custom 404 page", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "<h1>bare</h1>", "404.html": "<p>lost</p>" });
    const html = await (await siteFetch(s.slug, "/")).text();
    expect(html.startsWith("<h1>bare</h1>")).toBe(true);
    expect(count(html)).toBe(1);
    const nf = await siteFetch(s.slug, "/nope");
    expect(nf.status).toBe(404);
    expect(count(await nf.text())).toBe(1);
  });

  it("gives badged HTML its own etag, and HEAD has no body", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "<p>x</p>" });
    const on = await siteFetch(s.slug, "/");
    await on.text();
    await api(`/v1/sites/${s.slug}`, u.key, { method: "PATCH", json: { badge: false } });
    const off = await siteFetch(s.slug, "/");
    expect(await off.text()).toBe("<p>x</p>");
    expect(on.headers.get("etag")).not.toBe(off.headers.get("etag"));
    const head = await siteFetch(s.slug, "/", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});

describe("Built with omee badge: design", () => {
  it("public pages get the collapsed pill and the details card with only real data, no script or external requests", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "<p>design</p>" });
    const html = await (await siteFetch(s.slug, "/")).text();
    expect(html).toContain("Built with omee</span>");
    expect(html).toContain("Published by an agent on omee");
    expect(html).toContain(`${s.slug}.`);
    expect(html).toContain('class="d"></span>Live');
    expect(html).toMatch(/class="v">v[0-9a-z]{6}</);
    expect(html).toContain("Publish your own");
    expect(html).toContain(":focus-within");
    expect(html).toContain("prefers-reduced-motion");
    expect(html).toContain("safe-area-inset-bottom");
    expect(html).toContain("cursor:pointer!important");
    expect(html).not.toContain("Sign out");
    expect(html).not.toContain("Invite-only");
    expect(html).not.toContain("Dismiss");
    const badge = html.slice(html.indexOf("<style>#omee-badge"));
    expect(badge).not.toContain("<script");
    expect(badge).not.toContain("@import");
    expect(badge).not.toContain("fonts.googleapis");
  });

  it("anonymous sites show the same card", async () => {
    const a = await makeAnon({ "index.html": "<p>a</p>" });
    const html = await (await siteFetch(a.slug, "/")).text();
    expect(html).toContain("Published by an agent on omee");
    expect(html).toContain("Live");
  });

  it("invite-only pages show the signed-in viewer's email and a Sign out link, and no pitch", async () => {
    const v = await restrictedSite({}, 1);
    const res = await siteFetch(v.slug, "/", { cookie: v.cookies[0] });
    expect(res.headers.get("cache-control")).toContain("no-store");
    const html = await res.text();
    expect(count(html)).toBe(1);
    expect(html).toContain("Invite-only");
    expect(html).toContain(`>${v.viewers[0]}</span>`);
    expect(html).toContain('href="/.omee/logout"');
    expect(html).not.toContain("Publish your own");
    expect(html).not.toContain("Published by an agent");
  });

  it("escapes a hostile viewer email", async () => {
    const { badgeHtml } = await import("../src/badge");
    const html = badgeHtml(e, { slug: "x", version: "01ABCDEF", viewer: "<img src=x onerror=alert(1)>\"'" });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("Built with omee badge: API", () => {
  it("PATCH /v1/sites/{slug} hides and shows it immediately, no republish", async () => {
    const u = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "<p>y</p>" });
    expect(((await (await api(`/v1/sites/${s.slug}`, u.key)).json()) as any).badge).toBe(true);

    const off = await api(`/v1/sites/${s.slug}`, u.key, { method: "PATCH", json: { badge: false } });
    expect(off.status).toBe(200);
    expect(((await off.json()) as any).badge).toBe(false);
    expect(await (await siteFetch(s.slug, "/")).text()).toBe("<p>y</p>");
    expect(((await (await api("/v1/sites", u.key)).json()) as any).sites[0].badge).toBe(false);

    const on = await api(`/v1/sites/${s.slug}`, u.key, { method: "PATCH", json: { badge: true } });
    expect(((await on.json()) as any).badge).toBe(true);
    expect(count(await (await siteFetch(s.slug, "/")).text())).toBe(1);
  });

  it("rejects bad input and other people's sites", async () => {
    const u = await newUser();
    const other = await newUser();
    const s = await publish(u.key, undefined, { "index.html": "<p>z</p>" });
    expect((await api(`/v1/sites/${s.slug}`, u.key, { method: "PATCH", json: { badge: "no" } })).status).toBe(400);
    expect((await api(`/v1/sites/${s.slug}`, u.key, { method: "PATCH", json: {} })).status).toBe(400);
    expect((await api(`/v1/sites/${s.slug}`, other.key, { method: "PATCH", json: { badge: false } })).status).toBe(404);
  });

  it("anonymous sites always show it; the claim token cannot turn it off; claiming unlocks the setting", async () => {
    const a = await makeAnon({ "index.html": "<p>anon</p>" });
    expect(count(await (await siteFetch(a.slug, "/")).text())).toBe(1);
    expect(((await (await api(`/v1/sites/${a.slug}`, a.claimToken)).json()) as any).badge).toBe(true);
    const denied = await api(`/v1/sites/${a.slug}`, a.claimToken, { method: "PATCH", json: { badge: false } });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as any).error.message).toContain("claim");
    // Even a stored 0 does not hide it while the site is unclaimed.
    await e.DB.prepare("UPDATE sites SET badge = 0 WHERE slug = ?").bind(a.slug).run();
    expect(count(await (await siteFetch(a.slug, "/")).text())).toBe(1);
    await e.DB.prepare("UPDATE sites SET badge = 1 WHERE slug = ?").bind(a.slug).run();

    const u = await newUser();
    expect((await api(`/v1/sites/${a.slug}/claim`, u.key, { method: "POST", json: { claimToken: a.claimToken } })).status).toBe(200);
    expect(count(await (await siteFetch(a.slug, "/")).text())).toBe(1); // still on after claiming
    expect((await api(`/v1/sites/${a.slug}`, u.key, { method: "PATCH", json: { badge: false } })).status).toBe(200);
    expect(await (await siteFetch(a.slug, "/")).text()).toBe("<p>anon</p>");
  });
});

describe("Built with omee badge: dashboard", () => {
  it("Settings shows the card; the toggle needs the form token and flips the live page", async () => {
    const o = await ownerWithSite({ "index.html": "<p>d</p>" });
    const settings = await (await dash(`/sites/${o.slug}/settings`, o.cookie)).text();
    expect(settings).toContain("omee badge");
    expect(settings).toContain(">Hide</button>");
    expect(await (await dash(`/sites/${o.slug}`, o.cookie)).text()).toContain("Shown");

    expect((await post(`/sites/${o.slug}/badge`, o.cookie, { badge: "off" }, { csrf: "bad" })).status).toBe(403);
    expect(count(await (await siteFetch(o.slug, "/")).text())).toBe(1);

    const r = await post(`/sites/${o.slug}/badge`, o.cookie, { badge: "off" });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/sites/${o.slug}/settings?badge=off#badge`);
    expect(await (await siteFetch(o.slug, "/")).text()).toBe("<p>d</p>");
    const after = await (await dash(`/sites/${o.slug}/settings?badge=off`, o.cookie)).text();
    expect(after).toContain("Badge hidden");
    expect(after).toContain(">Show</button>");

    expect((await post(`/sites/${o.slug}/badge`, o.cookie, { badge: "on" })).status).toBe(303);
    expect(count(await (await siteFetch(o.slug, "/")).text())).toBe(1);
  });

  it("the claim page says the badge can be hidden after claiming", async () => {
    const a = await makeAnon({ "index.html": "<p>c</p>" });
    const cookie = await dashLogin(`${uniq("c")}@example.com`);
    expect(await (await dash(`/claim/${a.claimToken}`, cookie)).text()).toContain("Built with omee");
  });
});
