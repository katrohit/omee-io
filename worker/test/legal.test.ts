import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const root = "http://localhost:8787";

describe("legal pages", () => {
  for (const [path, needle] of [["/terms", "Terms of Service"], ["/privacy", "Privacy Policy"], ["/abuse", "abuse@omee.io"]] as const) {
    it(`serves ${path}`, async () => {
      const r = await SELF.fetch(`${root}${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("text/html");
      expect(await r.text()).toContain(needle);
    });
  }
  it("terms lists security@", async () => {
    expect(await (await SELF.fetch(`${root}/terms`)).text()).toContain("mailto:security@omee.io");
  });
  it("serves security.txt", async () => {
    const r = await SELF.fetch(`${root}/.well-known/security.txt`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/plain");
    const t = await r.text();
    expect(t).toContain("Contact: mailto:security@omee.io");
    expect(t).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
  });
  it("privacy states the Google scopes and the Limited Use commitment, and every legal page links to it", async () => {
    const p = await (await SELF.fetch(`${root}/privacy`)).text();
    expect(p).toContain("Google API Services User Data Policy");
    expect(p).toContain("Limited Use");
    expect(p).toContain("<code>openid</code> and <code>email</code>");
    expect(p).toContain("mailto:hello@omee.io");
    for (const path of ["/terms", "/abuse", "/privacy"]) expect(await (await SELF.fetch(`${root}${path}`)).text(), path).toContain('href="/privacy"');
  });
  it("is public: no sign-in redirect on the root host", async () => {
    const r = await SELF.fetch(`${root}/privacy`, { redirect: "manual" });
    expect(r.status).toBe(200);
  });
  it("share the home header and footer, and stay light: no scripts, images or external assets", async () => {
    const home = await (await SELF.fetch(`${root}/`)).text();
    const header = home.match(/<header>[\s\S]*?<\/header>/)![0];
    const footer = home.match(/<footer>[\s\S]*?<\/footer>/)![0];
    for (const path of ["/terms", "/privacy", "/abuse"]) {
      const t = await (await SELF.fetch(`${root}${path}`)).text();
      expect(t, path).toContain(header);
      expect(t, path).toContain(footer);
      expect(t.length, path).toBeLessThan(20000);
      expect(t, path).not.toMatch(/<(script|link|img|iframe)\b/);
      expect(t, path).toContain("--bg:#FAF9F7");
      expect(t, path).toMatch(/<h1>[^<]+<\/h1>/);
    }
  });
  it("every link on each legal page resolves; mailto links are well-formed", async () => {
    for (const path of ["/terms", "/privacy", "/abuse"]) {
      const t = await (await SELF.fetch(`${root}${path}`)).text();
      const hrefs = [...t.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
      expect(hrefs.length, path).toBeGreaterThan(6);
      const targets = new Set<string>();
      for (const h of hrefs) {
        expect(h, "no placeholder links").not.toMatch(/^#?$/);
        if (h.startsWith("#")) {
          expect(t).toContain(`id="${h.slice(1)}"`);
          continue;
        }
        if (h.startsWith("mailto:")) {
          expect(h, path).toMatch(/^mailto:[a-z0-9._-]+@omee\.io$/);
          continue;
        }
        const u = new URL(h, root + "/");
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`${path}: unexpected scheme ${h}`);
        if (u.origin !== root) {
          expect(u.protocol, h).toBe("https:"); // external links are not fetched in tests
          continue;
        }
        targets.add(u.pathname + u.search);
      }
      for (const p of targets) {
        const r = await SELF.fetch(`${root}${p}`, { redirect: "manual" });
        expect(r.status, `${path} -> ${p}`).toBeLessThan(400);
      }
    }
  });
  it("home links to all three", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    expect(t).toContain('href="/terms"');
    expect(t).toContain('href="/privacy"');
    expect(t).toContain('href="/abuse"');
  });
});
