import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { csrfToken } from "../src/account";
import { verifyToken } from "../src/crypto";
import { ROOT, SECRET, authUrl, newUser, publish, randIp, uniq } from "./helpers";

export const ROOT_ORIGIN = `http://${ROOT}`;
export const rootUrl = (p: string) => `${ROOT_ORIGIN}${p}`;
const e = env as any;

const encPath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

/** GET a dashboard page (no redirects followed). */
export function dash(path: string, cookie: string | null, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", randIp());
  return SELF.fetch(rootUrl(path), { redirect: "manual", ...init, headers });
}

/** Follows the account handoff `location` and returns the omee_a cookie ("omee_a=..."), or null. */
async function takeHandoff(location: string | null): Promise<string | null> {
  if (!location) return null;
  const s = await SELF.fetch(location, { redirect: "manual", headers: { "cf-connecting-ip": randIp() } });
  const sc = s.headers.get("set-cookie");
  return sc && sc.startsWith("omee_a=") ? sc.split(";")[0] : null;
}

/** Owner login by emailed link (local dev returns the link in JSON). Returns the omee_a cookie. */
export async function dashLogin(email: string, next?: string): Promise<string> {
  const r = await SELF.fetch(rootUrl("/login"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": randIp() },
    body: new URLSearchParams({ email, ...(next ? { next } : {}) }),
  });
  const j = (await r.json()) as { link?: string };
  if (!j.link) throw new Error("no login link issued");
  const token = new URL(j.link).searchParams.get("token")!;
  const v = await SELF.fetch(authUrl("/verify"), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  const cookie = await takeHandoff(v.headers.get("location"));
  if (!cookie) throw new Error("no account cookie");
  return cookie;
}

/** Owner login through the mock Google provider. Returns the omee_a cookie. */
export async function mockGoogleLogin(email: string, next = "/sites"): Promise<string> {
  const ip = randIp();
  const start = await SELF.fetch(authUrl(`/oauth/google/start?purpose=account&next=${encodeURIComponent(next)}`), { redirect: "manual", headers: { "cf-connecting-ip": ip } });
  const binding = start.headers.get("set-cookie")!.split(";")[0];
  const mock = new URL(start.headers.get("location")!);
  const auth = await SELF.fetch(authUrl("/oauth/mock/authorize"), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      state: mock.searchParams.get("state")!,
      nonce: mock.searchParams.get("nonce")!,
      challenge: mock.searchParams.get("challenge")!,
      email,
      verified: "1",
    }),
  });
  const cb = await SELF.fetch(auth.headers.get("location")!, { redirect: "manual", headers: { cookie: binding, "cf-connecting-ip": ip } });
  const cookie = await takeHandoff(cb.headers.get("location"));
  if (!cookie) throw new Error("no account cookie from google login");
  return cookie;
}

/** The form token the dashboard would embed for `path` (logical, decoded path) in this session. */
export async function csrfFor(cookie: string, path: string): Promise<string> {
  const p = await verifyToken<{ sid: string }>(SECRET, cookie.slice("omee_a=".length));
  const row = await e.DB.prepare("SELECT csrf_secret FROM account_sessions WHERE sid = ?").bind(p!.sid).first();
  return csrfToken({ sid: p!.sid, csrfSecret: row.csrf_secret }, path);
}

type Fields = Record<string, string> | [string, string][];

/**
 * POST a dashboard form. `csrf`: undefined = the correct token, null = omit it, string = send that.
 * `origin`: undefined = the dashboard's own origin, null = omit, string = send that.
 */
export async function post(
  path: string,
  cookie: string | null,
  fields: Fields = {},
  opts: { csrf?: string | null; origin?: string | null } = {},
): Promise<Response> {
  const body = new URLSearchParams(Array.isArray(fields) ? fields : Object.entries(fields));
  const token = opts.csrf === undefined ? (cookie ? await csrfFor(cookie, path) : null) : opts.csrf;
  if (token) body.set("csrf", token);
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": randIp() });
  if (cookie) headers.set("cookie", cookie);
  const origin = opts.origin === undefined ? ROOT_ORIGIN : opts.origin;
  if (origin) headers.set("origin", origin);
  return SELF.fetch(rootUrl(encPath(path)), { method: "POST", redirect: "manual", headers, body });
}

export const text = (r: Response) => r.text();

/** A user with an API key, a published site, and a dashboard session (same email). */
export async function ownerWithSite(files: Record<string, string> = { "index.html": "<h1>hi</h1>" }) {
  const u = await newUser();
  const s = await publish(u.key, undefined, files);
  if (s.status !== 200) throw new Error(`publish failed: ${JSON.stringify(s.body)}`);
  const cookie = await dashLogin(u.email);
  return { ...u, slug: s.slug, cookie };
}

export const countRows = async (sql: string, ...binds: unknown[]): Promise<number> =>
  ((await e.DB.prepare(sql).bind(...binds).first()) as { c: number }).c;

export const NOTES_RULES = {
  collections: { notes: { read: "viewer", create: "viewer", update: "own", delete: "owner", fields: { text: { type: "string", maxLength: 200 } } } },
};
export { uniq };
