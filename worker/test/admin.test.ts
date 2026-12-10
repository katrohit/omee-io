import { describe, expect, it } from "vitest";
import { api, newUser, publish, randIp, uniq } from "./helpers";
import { isAdmin } from "../src/admin";
import { dash, dashLogin } from "./dash-helpers";

// vitest.config.ts: ADMIN_EMAIL (notifications only) = admin@example.com, ADMIN_LOGINS (panel access) = owner@example.com.
const adminCookie = async () => {
  await newUser("owner@example.com");
  return dashLogin("owner@example.com");
};

describe("admin panel", () => {
  it("uses ADMIN_LOGINS, falling back to ADMIN_EMAIL when unset", async () => {
    expect(isAdmin({ ADMIN_LOGINS: "A@x.com, b@x.com", ADMIN_EMAIL: "n@x.com" } as any, "a@x.com")).toBe(true);
    expect(isAdmin({ ADMIN_LOGINS: "a@x.com", ADMIN_EMAIL: "n@x.com" } as any, "n@x.com")).toBe(false);
    expect(isAdmin({ ADMIN_EMAIL: "n@x.com" } as any, "n@x.com")).toBe(true);
    expect(isAdmin({} as any, "n@x.com")).toBe(false);
  });

  it("does not grant access to the notification-only ADMIN_EMAIL when ADMIN_LOGINS is set", async () => {
    await newUser("admin@example.com");
    expect((await dash("/admin", await dashLogin("admin@example.com"))).status).toBe(404);
  });

  it("is invisible to non-admins and signed-out visitors", async () => {
    const u = await newUser();
    const cookie = await dashLogin(u.email);
    expect((await dash("/admin", cookie)).status).toBe(404);
    expect((await dash("/admin/sites", cookie)).status).toBe(404);
    const out = await dash("/admin", null);
    expect(out.status).toBe(302);
    expect(out.headers.get("location")).toContain("/login");
  });

  it("shows users with their site counts and storage, and drills into a site", async () => {
    const cookie = await adminCookie();
    const u = await newUser();
    const { slug } = await publish(u.key, undefined, { "index.html": "<h1>hello admin</h1>" });
    const page = await (await dash("/admin", cookie)).text();
    expect(page).toContain(u.email);
    const detail = await dash(`/admin/users/${encodeURIComponent(u.email)}`, cookie);
    expect(detail.status).toBe(200);
    expect(await detail.text()).toContain(slug);
    const site = await dash(`/admin/sites/${slug}`, cookie);
    expect(site.status).toBe(200);
    const html = await site.text();
    expect(html).toContain("index.html");
    expect(html).toContain(u.email);
    expect((await dash("/admin/sites/nope-nope", cookie)).status).toBe(404);
  });

  it("lists anonymous sites by IP", async () => {
    const cookie = await adminCookie();
    const ip = randIp();
    const r = await api("/v1/anonymous/sites", null, { method: "POST", json: {}, headers: { "cf-connecting-ip": ip } });
    const { slug } = (await r.json()) as { slug: string };
    const list = await (await dash("/admin/anonymous", cookie)).text();
    expect(list).toContain(ip);
    const per = await (await dash(`/admin/anonymous/${ip}`, cookie)).text();
    expect(per).toContain(slug);
    const site = await (await dash(`/admin/sites/${slug}`, cookie)).text();
    expect(site).toContain(ip);
    const filtered = await (await dash(`/admin/sites?q=${ip}`, cookie)).text();
    expect(filtered).toContain(slug);
  });
});
