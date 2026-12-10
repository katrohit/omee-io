import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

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
