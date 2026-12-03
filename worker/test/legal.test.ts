import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const root = "http://localhost:8787";

describe("legal pages", () => {
  for (const [path, needle] of [["/terms", "Terms of Service"], ["/abuse", "abuse@omee.io"]] as const) {
    it(`serves ${path}`, async () => {
      const r = await SELF.fetch(`${root}${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("text/html");
      expect(await r.text()).toContain(needle);
    });
  }
  it("home links to both", async () => {
    const t = await (await SELF.fetch(`${root}/`)).text();
    expect(t).toContain('href="/terms"');
    expect(t).toContain('href="/abuse"');
  });
});
