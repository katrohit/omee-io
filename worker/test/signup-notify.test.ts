import { afterEach, describe, expect, it, vi } from "vitest";
import { api, newUser, uniq } from "./helpers";

// vitest.config.ts sets ADMIN_EMAIL = admin@example.com; the ConsoleSender logs "[email] to=... subject=...".
const adminLines = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => String(c[0])).filter((l: string) => l.startsWith("[email] to=admin@example.com"));

afterEach(() => vi.restoreAllMocks());

describe("admin signup notification", () => {
  it("emails the admin once when a new account is created, and not on repeat logins", async () => {
    const spy = vi.spyOn(console, "log");
    const email = `${uniq("s")}@example.com`;
    await newUser(email);
    await vi.waitFor(() => expect(adminLines(spy)).toHaveLength(1));
    expect(adminLines(spy)[0]).toContain(`subject=New omee signup: ${email}`);
    expect(adminLines(spy)[0]).not.toMatch(/omee_[A-Za-z0-9_-]{20,}/); // never leaks the API key

    await newUser(email); // second login for the same email: not a signup
    await new Promise((r) => setTimeout(r, 100));
    expect(adminLines(spy)).toHaveLength(1);
  });

  it("does not notify when the code is wrong (no account created)", async () => {
    const spy = vi.spyOn(console, "log");
    const email = `${uniq("s")}@example.com`;
    await api("/v1/auth/request-code", null, { method: "POST", json: { email } });
    const r = await api("/v1/auth/verify-code", null, { method: "POST", json: { email, code: "000000" } });
    expect(r.status).toBeGreaterThanOrEqual(400);
    await new Promise((r) => setTimeout(r, 100));
    expect(adminLines(spy)).toHaveLength(0);
  });
});
