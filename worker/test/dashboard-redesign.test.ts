import { describe, expect, it } from "vitest";
import { setAccess } from "./helpers";
import { dash, ownerWithSite } from "./dash-helpers";

describe("redesigned shell and pages", () => {
  it("the shell shows a storage meter, the install-prompt button and the owner's initials, with no inline style", async () => {
    const o = await ownerWithSite({ "index.html": "x" });
    const html = await (await dash(`/sites/${o.slug}`, o.cookie)).text();
    expect(html).toContain('<progress class="meter"');
    expect(html).toContain("prompt<span class=\"hide-s\"> for your agent");
    expect(html).toContain('class="avatar"');
    expect(html).toContain("Publish from a terminal");
    expect(/\sstyle\s*=/i.test(html)).toBe(false);
  });

  it("site cards carry a status badge and Open, Copy URL and Manage actions", async () => {
    const o = await ownerWithSite({ "index.html": "x" });
    const html = await (await dash("/sites", o.cookie)).text();
    expect(html).toContain('class="card site"');
    expect(html).toContain("pill ok");
    expect(html).toContain("Copy URL");
    expect(html).toContain(">Manage</a>");
    expect(html).toContain("Quick CLI");
    await setAccess(o.key, o.slug, { mode: "restricted", allowedEmails: ["a@example.com"] });
    expect(await (await dash("/sites", o.cookie)).text()).toContain("pill amber");
  });

  it("the access page uses a Public / Restricted switch that still posts the same mode field", async () => {
    const o = await ownerWithSite({ "index.html": "x" });
    const html = await (await dash(`/sites/${o.slug}/access`, o.cookie)).text();
    expect(html).toContain('type="radio" name="mode" value="public" checked');
    expect(html).toContain('type="radio" name="mode" value="restricted"');
    expect(html).toContain("Invited viewers");
  });

  it("the keys page lists install lines, the agent prompt, usage against the quota and the account email", async () => {
    const o = await ownerWithSite({ "index.html": "x" });
    const html = await (await dash("/keys", o.cookie)).text();
    expect(html).toContain("Install the CLI");
    expect(html).toContain("omee login");
    expect(html).toContain("Prompt for your agent");
    expect(html).toContain("<h2>Usage</h2>");
    expect(html).toContain("3 per site");
    expect(html).toContain("<h2>Account</h2>");
    expect(html).not.toContain(o.key);
  });
});
