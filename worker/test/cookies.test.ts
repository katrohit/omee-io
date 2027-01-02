import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { signToken } from "../src/crypto";
import worker from "../src/index";
import { SECRET, restrictedSite, uniq } from "./helpers";

/** A real https domain: the local test domain runs on plain http, where browsers do not allow the __Host- prefix. */
const ROOT = "example.org";
const now = () => Math.floor(Date.now() / 1000);

async function visit(url: string, cookie?: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(url, { redirect: "manual", ...init, headers }), { ...env, ROOT_DOMAIN: ROOT }, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}

const RULES = { collections: { expenses: { read: "viewer", create: "viewer", update: "own", delete: "owner" } } };

async function signedIn(slug: string, email: string, pv: number): Promise<string> {
  const t = await signToken(SECRET, { typ: "handoff", slug, host: `${slug}.${ROOT}`, email, m: "magic", pv, jti: uniq("jti-padding-"), exp: now() + 50, p: "/" });
  return (await visit(`https://${slug}.${ROOT}/.omee/session?t=${encodeURIComponent(t)}`)).headers.get("set-cookie")!;
}

/** What any page on a sibling subdomain can do: same value, set for the whole domain, so without the prefix. */
const planted = (cookie: string) => cookie.replace(/^__Host-/, "");

describe("cookies on a real domain", () => {
  it("every cookie is host-only and __Host- prefixed", async () => {
    const t = await restrictedSite(RULES, 1);
    const email = `${uniq("c")}@example.com`;
    const account = await signToken(SECRET, { typ: "handoff", slug: "_account", host: ROOT, email, m: "magic", jti: uniq("jti-padding-"), exp: now() + 50, p: "/sites" });
    const cookies = {
      omee_s: await signedIn(t.slug, t.viewers[0], 2),
      omee_a: (await visit(`https://${ROOT}/session?t=${encodeURIComponent(account)}`)).headers.get("set-cookie")!,
      omee_oauth: (await visit(`https://auth.${ROOT}/oauth/google/start?purpose=account`)).headers.get("set-cookie")!,
    };
    for (const [name, c] of Object.entries(cookies)) {
      expect(c, name).toMatch(new RegExp(`^__Host-${name}=[^;]+; HttpOnly; SameSite=Lax; Path=/; Max-Age=\\d+; Secure$`));
    }
    // Clearing uses the same name, or signing out would do nothing.
    expect((await visit(`https://${t.slug}.${ROOT}/.omee/logout`)).headers.get("set-cookie")).toMatch(/^__Host-omee_s=; .*Max-Age=0; Secure$/);
  });

  it("a session planted from a sibling site is ignored, so writes keep the right author", async () => {
    const t = await restrictedSite(RULES, 2);
    const [attacker, victim] = t.viewers;
    const own = (await signedIn(t.slug, victim, 2)).split(";")[0];
    const plant = planted((await signedIn(t.slug, attacker, 2)).split(";")[0]);
    const site = `https://${t.slug}.${ROOT}`;
    // Browsers send the cookie with the longer path first, which is what an attacker would pick.
    const r = await visit(`${site}/.omee/data/expenses`, `${plant}; ${own}`, {
      method: "POST",
      headers: { origin: site, "content-type": "application/json" },
      body: JSON.stringify({ data: { amount: 900 } }),
    });
    expect(r.status).toBe(201);
    expect(((await r.json()) as { createdBy: string }).createdBy).toBe(victim);
    // On its own it signs nobody in.
    expect((await visit(`${site}/`, plant)).status).toBe(302);
  });

  it("a planted dashboard session or Google sign-in binding is ignored too", async () => {
    const email = `${uniq("c")}@example.com`;
    const t = await signToken(SECRET, { typ: "handoff", slug: "_account", host: ROOT, email, m: "magic", jti: uniq("jti-padding-"), exp: now() + 50, p: "/sites" });
    const own = (await visit(`https://${ROOT}/session?t=${encodeURIComponent(t)}`)).headers.get("set-cookie")!.split(";")[0];
    expect((await visit(`https://${ROOT}/sites`, own)).status).toBe(200);
    expect((await visit(`https://${ROOT}/sites`, planted(own))).status).toBe(302);

    const start = await visit(`https://auth.${ROOT}/oauth/google/start?purpose=account`);
    const binding = start.headers.get("set-cookie")!.split(";")[0];
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const cancelled = (cookie: string) => visit(`https://auth.${ROOT}/oauth/google/callback?error=access_denied&state=${state}`, cookie).then((r) => r.text());
    expect(await cancelled(binding)).toContain("Go back</a>"); // recognised as the browser that started it
    expect(await cancelled(planted(binding))).not.toContain("Go back</a>");
  });
});
