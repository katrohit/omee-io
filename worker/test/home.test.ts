import { SELF, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { newUser, publish, siteUrl } from "./helpers";

const root = "http://localhost:8787";

describe("home page", () => {
  it("is light: one small HTML document, no external requests", async () => {
    const r = await SELF.fetch(`${root}/`);
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(t.length).toBeLessThan(15000);
    expect(t).not.toMatch(/<(link|img|iframe)\b/);
    expect(t).not.toMatch(/<script[^>]*\bsrc=/);
    expect(t).toContain("Copy prompt for your agent");
    expect(t).toContain(`Read ${root}/llms.txt, then publish what you just made to omee and send me the link.`);
  });

  it("states the real limits", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    expect(t).toContain("24 hours");
    expect(t).toContain("2 MB");
    expect(t).toContain("5 MB");
  });

  it("every same-origin link resolves (no 4xx/5xx)", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    const hrefs = [...t.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(5);
    const targets = new Set<string>();
    for (const h of hrefs) {
      expect(h, "no placeholder links").not.toMatch(/^#?$/);
      if (h.startsWith("#")) {
        expect(t).toContain(`id="${h.slice(1)}"`);
        continue;
      }
      const u = new URL(h, root + "/");
      if (u.origin !== root) continue;
      targets.add(u.pathname + u.search);
    }
    expect(targets.size).toBeGreaterThan(5);
    for (const p of targets) {
      const r = await SELF.fetch(`${root}${p}`, { redirect: "manual" });
      expect(r.status, p).toBeLessThan(400);
    }
  });
});

// The worker is called directly so GTM_CONTAINER_ID can be varied per request.
async function withGtm(ga: string | undefined, url: string): Promise<Response> {
  const e = { ...(env as any), GTM_CONTAINER_ID: ga };
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(url), e, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
const GA = "GTM-TEST123";

describe("home page analytics (Google Tag Manager)", () => {
  it("unset or empty: no analytics code, zero external resources", async () => {
    for (const v of [undefined, "", "   "]) {
      const t = await (await withGtm(v, `${root}/`)).text();
      expect(t).not.toMatch(/googletagmanager|google-analytics|gtag|dataLayer|GTM-/i);
      expect(t).not.toMatch(/<(link|img|iframe)\b/);
      expect(t).not.toMatch(/<script[^>]*\bsrc=/);
      expect(t).toContain("The only script is the copy button.");
    }
  });

  it("invalid ids are ignored", async () => {
    const bad = ["GTM-abc12345", "G-TEST123456", "GTM-ABC", "GTM-ABCDEFGHIJKLM", 'GTM-TEST1";alert(1)//', "GTM-TEST12</script><script>x", "GTM-TEST 123", "gtm-TEST123", "UA-12345-1"];
    for (const v of bad) {
      const t = await (await withGtm(v, `${root}/`)).text();
      expect(t, v).not.toMatch(/googletagmanager|dataLayer|alert\(1\)/i);
      const p = await (await withGtm(v, `${root}/privacy`)).text();
      expect(p, v).not.toMatch(/Google Analytics/);
    }
  });

  it("valid id: one inline snippet that loads only the gtm.js loader, after the page content", async () => {
    const r = await withGtm(GA, `${root}/`);
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(t.match(/googletagmanager\.com\/gtm\.js/g)?.length).toBe(1);
    expect(t.match(new RegExp(GA, "g"))?.length).toBe(1);
    expect(t).toContain(`"dataLayer",${JSON.stringify(GA)})`);
    expect(t).toContain('"gtm.start":new Date().getTime(),event:"gtm.js"');
    expect(t).not.toMatch(/gtag|<noscript/);
    expect(t).toContain('doNotTrack==="1"');
    expect(t).toContain("globalPrivacyControl");
    expect(t).not.toMatch(/g\(\s*["']event/);
    expect(t).not.toMatch(/<(link|img|iframe)\b/);
    expect(t).not.toMatch(/<script[^>]*\bsrc=/);
    // the only external URL anywhere in the document is the gtm.js loader (plain <a> links to our own devtools.omee.io example site are navigation, not loads)
    const urls = [...t.matchAll(/https?:\/\/(?![a-z.]*localhost)(?!devtools\.omee\.io)[^"'\s)<]+/gi)].map((m) => m[0]);
    expect(urls).toEqual(["https://www.googletagmanager.com/gtm.js?id="]);
    expect(t.lastIndexOf("</main>")).toBeLessThan(t.indexOf("googletagmanager"));
    expect(t.length).toBeLessThan(15000);
    expect(r.headers.get("content-security-policy")).toBeNull();
  });

  it("the snippet is valid JS and the id is JSON-encoded", async () => {
    const t = await (await withGtm(GA, `${root}/`)).text();
    const js = t.match(/<script>(\(function\(w,d,s,l,i\)\{[\s\S]*?)<\/script>/)![1];
    expect(() => new Function(js)).not.toThrow();
    expect(js).toContain(JSON.stringify(GA));
  });

  it("is on / only: absent on every other page, host and site", async () => {
    for (const p of ["/terms", "/privacy", "/abuse", "/login", "/example", "/llms.txt", "/install.sh", "/omee.mjs", "/keys", "/admin"]) {
      const t = await (await withGtm(GA, `${root}${p}`)).text();
      expect(t, p).not.toMatch(/googletagmanager|google-analytics|GTM-TEST123/);
    }
    for (const h of ["http://auth.localhost:8787/", "http://api.localhost:8787/v1/whoami"]) {
      expect(await (await withGtm(GA, h)).text(), h).not.toMatch(/googletagmanager|GTM-TEST123/);
    }
    const u = await newUser();
    const slug = (await publish(u.key, undefined, { "index.html": "<!doctype html><html><body><h1>hi</h1></body></html>" })).slug;
    const site = await withGtm(GA, siteUrl(slug));
    expect(site.status).toBe(200);
    const st = await site.text();
    expect(st).toContain("<h1>hi</h1>");
    expect(st).toContain("Built with omee");
    expect(st).not.toMatch(/googletagmanager|google-analytics|GTM-TEST123|dataLayer/);
  });

  it("privacy page tells the truth in both states", async () => {
    const off = await (await withGtm(undefined, `${root}/privacy`)).text();
    expect(off).toContain("We do not run advertising, analytics or tracking scripts");
    expect(off).not.toContain("Google Analytics");
    const on = await (await withGtm(GA, `${root}/privacy`)).text();
    expect(on).toContain("Google Analytics");
    expect(on).toContain("home page");
    expect(on).toContain("Do Not Track");
    expect(on).toContain("Global Privacy Control");
    expect(on).toContain("gaoptout");
    expect(on).toContain("not loaded on hosted sites");
    expect(on).not.toContain("We do not run advertising, analytics or tracking scripts");
    expect(on).not.toContain("nothing for tracking");
  });
});
