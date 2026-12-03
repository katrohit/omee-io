import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("origin passthrough", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends a listed subdomain to its DNS origin instead of the Worker", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("from the old origin", { status: 200 }));
    const r = await SELF.fetch("http://app.localhost:8787/dashboard?x=1");
    expect(await r.text()).toBe("from the old origin");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(new URL((spy.mock.calls[0][0] as Request).url).host).toBe("app.localhost:8787");
  });

  it("still 404s other reserved names and never passes through site hosts", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("origin"));
    for (const h of ["admin", "static", "mail", "some-site"]) {
      const r = await SELF.fetch(`http://${h}.localhost:8787/`);
      expect(await r.text(), h).not.toBe("origin");
    }
    expect(spy).not.toHaveBeenCalled();
  });
});
