import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { callback, googleStart, mockAuthorize } from "./google-helpers";
import { api, authUrl, randIp, uniq } from "./helpers";

const e = env as any;

interface Device {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

async function createDevice(): Promise<Device> {
  const r = await api("/v1/auth/device", null, { method: "POST", json: {} });
  expect(r.status).toBe(200);
  return (await r.json()) as Device;
}
const poll = async (deviceCode: string): Promise<any> => (await api("/v1/auth/device/poll", null, { method: "POST", json: { deviceCode } })).json();
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** Let the next poll through by pretending the last one was long ago. */
const unthrottle = async (deviceCode: string) => e.DB.prepare("UPDATE cli_devices SET last_poll_at = 0 WHERE device_code_hash = ?").bind(await sha(deviceCode)).run();

async function completeViaMagic(userCode: string, email: string): Promise<void> {
  const r = await SELF.fetch(authUrl("/device"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": randIp() },
    body: new URLSearchParams({ code: userCode, email }),
  });
  const { link } = (await r.json()) as { link?: string };
  expect(link, "device magic link").toBeTruthy();
  const token = new URL(link!).searchParams.get("token")!;
  const v = await SELF.fetch(authUrl("/verify"), { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) });
  expect(v.status).toBe(200);
  expect(await v.text()).toContain("return to your terminal");
}

async function completeViaGoogle(userCode: string, email: string): Promise<Response> {
  const s = (await googleStart({ purpose: "cli", device: userCode })) as any;
  expect(s.state).toBeTruthy();
  return callback(await mockAuthorize(s, email), s.binding);
}

describe("23. CLI login through the browser", () => {
  it("creates a device code with the documented shape", async () => {
    const d = await createDevice();
    expect(d.userCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(d.verificationUrl).toBe(`http://auth.localhost:8787/device?code=${d.userCode}`);
    expect(d.expiresIn).toBe(600);
    expect(d.interval).toBe(5);
    expect(d.deviceCode.length).toBeGreaterThanOrEqual(40);
    const row = (await e.DB.prepare("SELECT device_code_hash, user_code FROM cli_devices WHERE user_code = ?").bind(d.userCode.replace("-", "")).first()) as any;
    expect(row.device_code_hash).toBe(await sha(d.deviceCode)); // stored hashed
    expect(row.device_code_hash).not.toBe(d.deviceCode);
  });

  it("pending, then done via an emailed link; the key is returned once and works", async () => {
    const d = await createDevice();
    expect((await poll(d.deviceCode)).status).toBe("pending");
    const email = `${uniq("dev")}@example.com`;
    await completeViaMagic(d.userCode, email);
    await unthrottle(d.deviceCode);
    const done = await poll(d.deviceCode);
    expect(done.status).toBe("done");
    expect(done.apiKey).toMatch(/^omee_/);
    const who = (await (await api("/v1/whoami", done.apiKey)).json()) as any;
    expect(who.email).toBe(email);
    // The user row was created by the device flow, and the key is the only artefact of it.
    expect(((await e.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE email = ?").bind(email).first()) as any).c).toBe(1);

    // Replaying the deviceCode never yields a second key.
    await unthrottle(d.deviceCode);
    const again = await poll(d.deviceCode);
    expect(again.status).toBe("expired");
    expect(again.apiKey).toBeUndefined();
    const keys = (await e.DB.prepare("SELECT COUNT(*) AS c FROM api_keys WHERE email = ?").bind(email).first()) as any;
    expect(keys.c).toBe(1);
  });

  it("completing via Google works too, and creates the user", async () => {
    const d = await createDevice();
    const email = `${uniq("gdev")}@example.com`;
    const r = await completeViaGoogle(d.userCode, email);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("return to your terminal");
    await unthrottle(d.deviceCode);
    const done = await poll(d.deviceCode);
    expect(done.status).toBe("done");
    expect(((await (await api("/v1/whoami", done.apiKey)).json()) as any).email).toBe(email);
  });

  it("polling faster than the interval gets slow_down, and hammering never wins", async () => {
    const d = await createDevice();
    expect((await poll(d.deviceCode)).status).toBe("pending");
    expect((await poll(d.deviceCode)).status).toBe("slow_down");
    expect((await poll(d.deviceCode)).status).toBe("slow_down");
    await unthrottle(d.deviceCode);
    expect((await poll(d.deviceCode)).status).toBe("pending");
  });

  it("a code that was never completed never yields a key, however it is polled", async () => {
    const d = await createDevice();
    for (let i = 0; i < 3; i++) {
      await unthrottle(d.deviceCode);
      const p = await poll(d.deviceCode);
      expect(p.status).toBe("pending");
      expect(p.apiKey).toBeUndefined();
    }
  });

  it("an expired code fails, even if sign-in completed before expiry", async () => {
    const a = await createDevice();
    await e.DB.prepare("UPDATE cli_devices SET expires_at = 1 WHERE device_code_hash = ?").bind(await sha(a.deviceCode)).run();
    expect((await poll(a.deviceCode)).status).toBe("expired");
    const page = await SELF.fetch(authUrl(`/device?code=${a.userCode}`));
    expect(page.status).toBe(400);

    const b = await createDevice();
    await completeViaMagic(b.userCode, `${uniq("late")}@example.com`);
    await e.DB.prepare("UPDATE cli_devices SET expires_at = 1 WHERE device_code_hash = ?").bind(await sha(b.deviceCode)).run();
    await unthrottle(b.deviceCode);
    const p = await poll(b.deviceCode);
    expect(p.status).toBe("expired");
    expect(p.apiKey).toBeUndefined();
  });

  it("unknown or malformed device codes are just expired", async () => {
    expect((await poll("nope")).status).toBe("expired");
    expect(((await (await api("/v1/auth/device/poll", null, { method: "POST", json: {} })).json()) as any).status).toBe("expired");
  });

  it("the user code is single use: once signed in, the page and start refuse it", async () => {
    const d = await createDevice();
    await completeViaMagic(d.userCode, `${uniq("once")}@example.com`);
    expect((await SELF.fetch(authUrl(`/device?code=${d.userCode}`))).status).toBe(400);
    expect((await googleStart({ purpose: "cli", device: d.userCode })).status).toBe(400);
    // A second email cannot take over a completed code.
    const r = await SELF.fetch(authUrl("/device"), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": randIp() },
      body: new URLSearchParams({ code: d.userCode, email: "attacker@example.com" }),
    });
    expect(((await r.json()) as any).link).toBeUndefined();
  });

  it("the device page shows the code and both options; user codes are matched loosely", async () => {
    const d = await createDevice();
    const html = await (await SELF.fetch(authUrl(`/device?code=${d.userCode.toLowerCase().replace("-", " ")}`))).text();
    expect(html).toContain(d.userCode);
    expect(html).toContain("Continue with Google");
    expect(html).toContain('type="email"');
  });

  it("a 6-digit CLI code row cannot be used as a device magic link, and vice versa", async () => {
    const email = `${uniq("mix")}@example.com`;
    const r = await api("/v1/auth/request-code", null, { method: "POST", json: { email } });
    const { code } = (await r.json()) as { code: string };
    // The guessable preimage "email:code" must not work at /verify.
    const v = await SELF.fetch(authUrl("/verify"), { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: `${email}:${code}` }) });
    expect(v.status).toBe(400);
    // The code still works normally afterwards.
    const ok = await api("/v1/auth/verify-code", null, { method: "POST", json: { email, code } });
    expect(ok.status).toBe(200);
  });

  it("device creation is rate limited per IP (20 per hour)", async () => {
    const ip = randIp();
    let last = 200;
    for (let i = 0; i < 22; i++) {
      const r = await api("/v1/auth/device", null, { method: "POST", json: {}, headers: { "cf-connecting-ip": ip } });
      last = r.status;
      if (i < 20) expect(r.status, `request ${i}`).toBe(200);
    }
    expect(last).toBe(429);
  });
});
