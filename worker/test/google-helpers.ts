import { SELF } from "cloudflare:test";
import { authUrl, randIp, siteUrl } from "./helpers";

export interface GoogleStart {
  /** The mock provider's authorize URL (what Google's would be). */
  authorizeUrl: URL;
  state: string;
  nonce: string;
  challenge: string;
  /** `omee_oauth=...` binding cookie, as a browser would send it back. */
  binding: string;
  status: number;
}

/** GET /oauth/google/start with raw query params; does not follow the redirect. */
export async function googleStart(query: Record<string, string>): Promise<GoogleStart | { status: number; body: string }> {
  const r = await SELF.fetch(authUrl(`/oauth/google/start?${new URLSearchParams(query)}`), { redirect: "manual", headers: { "cf-connecting-ip": randIp() } });
  const loc = r.headers.get("location");
  if (r.status !== 302 || !loc) return { status: r.status, body: await r.text() };
  const u = new URL(loc);
  const binding = (r.headers.get("set-cookie") ?? "").split(";")[0];
  return {
    authorizeUrl: u,
    state: u.searchParams.get("state")!,
    nonce: u.searchParams.get("nonce")!,
    challenge: u.searchParams.get("challenge")!,
    binding,
    status: r.status,
  };
}

/** The mock "consent" step: returns the callback URL Google would redirect to. */
export async function mockAuthorize(s: GoogleStart, email: string, verified = true): Promise<URL> {
  const r = await SELF.fetch(authUrl("/oauth/mock/authorize"), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ state: s.state, nonce: s.nonce, challenge: s.challenge, email, ...(verified ? { verified: "1" } : {}) }),
  });
  return new URL(r.headers.get("location")!);
}

export function callback(url: URL, binding: string | null, extraQuery: Record<string, string> = {}): Promise<Response> {
  const u = new URL(url.toString());
  for (const [k, v] of Object.entries(extraQuery)) u.searchParams.set(k, v);
  const headers: Record<string, string> = { "cf-connecting-ip": randIp() };
  if (binding) headers.cookie = binding;
  return SELF.fetch(u.toString(), { redirect: "manual", headers });
}

/** Complete mock Google sign-in at a site gate. Returns the site session cookie or null. */
export async function googleSignIn(slug: string, email: string, opts: { verified?: boolean; returnTo?: string } = {}): Promise<string | null> {
  const s = await googleStart({ purpose: "site", slug, return: opts.returnTo ?? siteUrl(slug) });
  if (!("state" in s)) return null;
  const cb = await mockAuthorize(s, email, opts.verified ?? true);
  const r = await callback(cb, s.binding);
  const loc = r.headers.get("location");
  if (r.status !== 302 || !loc) return null;
  const sess = await SELF.fetch(loc, { redirect: "manual" });
  const sc = sess.headers.get("set-cookie");
  return sc ? sc.split(";")[0] : null;
}
