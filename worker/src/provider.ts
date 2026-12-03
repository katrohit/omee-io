/**
 * Identity providers. A provider only proves an email; everything after (state, binding cookie,
 * access checks, handoffs) is identical for Google and the localhost mock.
 */
import { authOrigin, googleConfigured, mockEnabled, nowSec } from "./config";
import { b64uDecode, pkceChallenge, signToken, verifyToken } from "./crypto";
import { useJti } from "./account";
import type { Env } from "./types";

export interface IdentityProvider {
  authUrl(state: string, nonce: string, challenge: string): string;
  /** `nonce` is the one stored with the state; the provider must reject a token that does not carry it. */
  exchange(code: string, verifier: string, nonce: string): Promise<{ email: string; emailVerified: boolean }>;
}

export const redirectUri = (env: Env): string => `${authOrigin(env)}/oauth/google/callback`;

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const JWKS_MAX_AGE_SEC = 6 * 3600;
const CLOCK_SKEW_SEC = 60;

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
const defaultFetch: FetchFn = (input, init) => fetch(input, init);

export class GoogleProvider implements IdentityProvider {
  constructor(
    private readonly env: Env,
    private readonly deps: { fetch?: FetchFn; now?: () => number } = {},
  ) {}

  authUrl(state: string, nonce: string, challenge: string): string {
    const u = new URL(GOOGLE_AUTH);
    u.searchParams.set("client_id", this.env.GOOGLE_CLIENT_ID!);
    u.searchParams.set("redirect_uri", redirectUri(this.env));
    u.searchParams.set("response_type", "code");
    u.searchParams.set("scope", "openid email");
    u.searchParams.set("state", state);
    u.searchParams.set("nonce", nonce);
    u.searchParams.set("code_challenge", challenge);
    u.searchParams.set("code_challenge_method", "S256");
    u.searchParams.set("prompt", "select_account");
    return u.toString();
  }

  async exchange(code: string, verifier: string, nonce: string): Promise<{ email: string; emailVerified: boolean }> {
    const f = this.deps.fetch ?? defaultFetch;
    const res = await f(GOOGLE_TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: this.env.GOOGLE_CLIENT_ID!,
        client_secret: this.env.GOOGLE_CLIENT_SECRET!,
        code,
        redirect_uri: redirectUri(this.env),
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
    });
    if (!res.ok) throw new Error("token exchange failed");
    const body = (await res.json()) as { id_token?: unknown };
    // The access token is discarded; only the ID token is read, for this one request.
    if (typeof body.id_token !== "string") throw new Error("no id_token");
    return verifyGoogleIdToken(this.env, body.id_token, { nonce, fetch: f, now: this.deps.now });
  }
}

// ------------------------------------------------------------------ JWKS

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

async function lookupKey(env: Env, kid: string, nowS: number): Promise<Jwk | null> {
  const row = await env.DB.prepare("SELECT jwk, fetched_at FROM google_keys WHERE kid = ?").bind(kid).first<{ jwk: string; fetched_at: number }>();
  if (!row || nowS - row.fetched_at > JWKS_MAX_AGE_SEC) return null;
  return JSON.parse(row.jwk) as Jwk;
}

/** Cached up to 6 hours. A miss (unknown or stale kid) refetches exactly once; still unknown means reject. */
async function signingKey(env: Env, kid: string, f: FetchFn, nowS: number): Promise<CryptoKey> {
  let jwk = await lookupKey(env, kid, nowS);
  if (!jwk) {
    const res = await f(GOOGLE_CERTS);
    if (!res.ok) throw new Error("could not fetch signing keys");
    const { keys } = (await res.json()) as { keys?: Jwk[] };
    for (const k of keys ?? []) {
      if (k?.kid && k.kty === "RSA" && k.n && k.e) {
        await env.DB
          .prepare("INSERT INTO google_keys (kid, jwk, fetched_at) VALUES (?, ?, ?) ON CONFLICT(kid) DO UPDATE SET jwk = excluded.jwk, fetched_at = excluded.fetched_at")
          .bind(k.kid, JSON.stringify({ kid: k.kid, kty: k.kty, n: k.n, e: k.e, alg: "RS256" }), nowS)
          .run();
      }
    }
    jwk = await lookupKey(env, kid, nowS);
  }
  if (!jwk) throw new Error("unknown signing key");
  return crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
}

/**
 * Verifies a Google ID token with WebCrypto: RS256 signature against Google's JWKS, iss, aud, exp
 * (60 s skew), nonce, and a present, verified email. Throws on any failure; no token, no session.
 */
export async function verifyGoogleIdToken(
  env: Env,
  idToken: string,
  opts: { nonce: string; fetch?: FetchFn; now?: () => number },
): Promise<{ email: string; emailVerified: boolean }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("malformed token");
  const dec = new TextDecoder();
  const header = JSON.parse(dec.decode(b64uDecode(parts[0]))) as { alg?: string; kid?: string };
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("bad header");
  const nowS = opts.now ? opts.now() : nowSec();
  const key = await signingKey(env, header.kid, opts.fetch ?? defaultFetch, nowS);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64uDecode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error("bad signature");
  const c = JSON.parse(dec.decode(b64uDecode(parts[1]))) as Record<string, unknown>;
  if (c.iss !== "https://accounts.google.com" && c.iss !== "accounts.google.com") throw new Error("bad issuer");
  if (c.aud !== env.GOOGLE_CLIENT_ID) throw new Error("bad audience");
  if (typeof c.exp !== "number" || c.exp + CLOCK_SKEW_SEC <= nowS) throw new Error("expired");
  if (typeof c.nonce !== "string" || c.nonce !== opts.nonce) throw new Error("bad nonce");
  if (typeof c.email !== "string" || !c.email) throw new Error("no email");
  if (c.email_verified !== true) throw new Error("email not verified");
  return { email: c.email, emailVerified: true };
}

// ------------------------------------------------------------------ mock

/** Local-only stand-in for Google: only the provider call is replaced. */
export class MockProvider implements IdentityProvider {
  constructor(private readonly env: Env) {}

  authUrl(state: string, nonce: string, challenge: string): string {
    const u = new URL(`${authOrigin(this.env)}/oauth/mock/authorize`);
    u.searchParams.set("state", state);
    u.searchParams.set("nonce", nonce);
    u.searchParams.set("challenge", challenge);
    return u.toString();
  }

  /** One-time code the mock authorize page redirects back with. */
  static async issueCode(env: Env, p: { email: string; verified: boolean; nonce: string; challenge: string }): Promise<string> {
    return signToken(env.SESSION_SECRET, { typ: "mockcode", email: p.email, verified: p.verified, nonce: p.nonce, ch: p.challenge, jti: crypto.randomUUID(), exp: nowSec() + 120 });
  }

  async exchange(code: string, verifier: string, nonce: string): Promise<{ email: string; emailVerified: boolean }> {
    const p = await verifyToken<{ typ: string; email: string; verified: boolean; nonce: string; ch: string; jti: string; exp: number }>(this.env.SESSION_SECRET, code);
    if (!p || p.typ !== "mockcode" || p.exp <= nowSec()) throw new Error("bad code");
    if (p.nonce !== nonce || p.ch !== (await pkceChallenge(verifier))) throw new Error("bad nonce or verifier");
    if (!(await useJti(this.env, p.jti, p.exp))) throw new Error("code reused");
    return { email: p.email, emailVerified: p.verified === true };
  }
}

/** Mock on localhost with GOOGLE_MOCK=1, real Google when configured, otherwise none. */
export function getProvider(env: Env): IdentityProvider | null {
  if (mockEnabled(env)) return new MockProvider(env);
  if (googleConfigured(env)) return new GoogleProvider(env);
  return null;
}
