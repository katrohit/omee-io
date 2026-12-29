import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index";

const get = async (path: string) => {
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(`https://example.org${path}`), { ...env, ROOT_DOMAIN: "example.org" }, ctx);
  await waitOnExecutionContext(ctx);
  expect(r.status, path).toBe(200);
  return r.text();
};

describe("self-hosted on another domain", () => {
  it("serves a CLI that talks to this deployment", async () => {
    const cli = await get("/omee.mjs");
    expect(cli).toContain('const DEFAULT_API = "https://api.example.org";');
    expect(cli).not.toContain('"https://api.omee.io"');
  });
  it("uses its own domain for contacts and legal pages", async () => {
    for (const path of ["/terms", "/privacy", "/abuse", "/.well-known/security.txt"]) {
      const t = await get(path);
      expect(t, path).toContain("@example.org");
      expect(t, path).not.toContain("@omee.io");
    }
  });
});
