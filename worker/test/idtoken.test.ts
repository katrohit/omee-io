import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { b64uEncode } from "../src/crypto";
import { GoogleProvider, verifyGoogleIdToken } from "../src/provider";
import { uniq } from "./helpers";

const e = env as any;
const enc = new TextEncoder();
const NOW = 1_800_000_000;
const AUD = e.GOOGLE_CLIENT_ID as string;

interface Signer {
  kid: string;
  privateKey: CryptoKey;
  jwk: JsonWebKey;
}

async function newSigner(): Promise<Signer> {
  const kp = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey;
  return { kid: uniq("kid-"), privateKey: kp.privateKey, jwk };
}

async function mint(signer: Signer, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const h = b64uEncode(enc.encode(JSON.stringify({ alg: "RS256", kid: signer.kid, typ: "JWT", ...header })));
  const p = b64uEncode(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer.privateKey, enc.encode(`${h}.${p}`)));
  return `${h}.${p}.${b64uEncode(sig)}`;
}

const good = (nonce: string, extra: Record<string, unknown> = {}) => ({
  iss: "https://accounts.google.com",
  aud: AUD,
  exp: NOW + 600,
  iat: NOW,
  nonce,
  email: "person@example.com",
  email_verified: true,
  ...extra,
});

/** A fetch stub that serves Google's JWKS and counts how often it was asked. */
function certsFetch(signers: Signer[]) {
  const calls = { certs: 0, token: 0 };
  const fn = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.startsWith("https://www.googleapis.com/oauth2/v3/certs")) {
      calls.certs++;
      return Response.json({ keys: signers.map((s) => ({ ...s.jwk, kid: s.kid, use: "sig", alg: "RS256" })) });
    }
    throw new Error(`unexpected fetch ${url} ${init?.method ?? ""}`);
  };
  return { fn, calls };
}

const verify = (token: string, nonce: string, f: ReturnType<typeof certsFetch>) => verifyGoogleIdToken(e, token, { nonce, fetch: f.fn, now: () => NOW });

describe("5. Google ID token verification (real GoogleProvider code, local RSA key)", () => {
  it("accepts a valid token", async () => {
    const s = await newSigner();
    const f = certsFetch([s]);
    const r = await verify(await mint(s, good("n1")), "n1", f);
    expect(r).toEqual({ email: "person@example.com", emailVerified: true });
  });

  it("accepts the bare 'accounts.google.com' issuer and a token expired within the 60 s skew", async () => {
    const s = await newSigner();
    const f = certsFetch([s]);
    await expect(verify(await mint(s, good("n", { iss: "accounts.google.com", exp: NOW - 30 })), "n", f)).resolves.toBeTruthy();
  });

  it("rejects each kind of bad token", async () => {
    const s = await newSigner();
    const other = await newSigner();
    const f = certsFetch([s]);
    const bad: [string, string][] = [
      ["bad signature", await mint({ ...other, kid: s.kid }, good("n"))],
      ["wrong aud", await mint(s, good("n", { aud: "someone-else.apps.googleusercontent.com" }))],
      ["wrong iss", await mint(s, good("n", { iss: "https://evil.example.com" }))],
      ["expired", await mint(s, good("n", { exp: NOW - 61 }))],
      ["wrong nonce", await mint(s, good("different"))],
      ["missing nonce", await mint(s, { ...good("n"), nonce: undefined })],
      ["missing email", await mint(s, { ...good("n"), email: undefined })],
      ["empty email", await mint(s, good("n", { email: "" }))],
      ["email_verified false", await mint(s, good("n", { email_verified: false }))],
      ["email_verified string", await mint(s, good("n", { email_verified: "true" }))],
      ["email_verified absent", await mint(s, { ...good("n"), email_verified: undefined })],
      ["alg none", await mint(s, good("n"), { alg: "none" })],
      ["alg HS256", await mint(s, good("n"), { alg: "HS256" })],
      ["no kid", await mint(s, good("n"), { kid: undefined })],
      ["not a jwt", "abc.def"],
      ["garbage", "a.b.c"],
    ];
    for (const [name, token] of bad) await expect(verify(token, "n", f), name).rejects.toThrow();
  });

  it("an aud array or a token for another client is not accepted as ours", async () => {
    const s = await newSigner();
    const f = certsFetch([s]);
    await expect(verify(await mint(s, good("n", { aud: [AUD, "other"] })), "n", f)).rejects.toThrow();
  });

  it("a cached key needs no fetch; an unknown kid triggers exactly one JWKS refetch, then rejects", async () => {
    const s = await newSigner();
    const f = certsFetch([s]);
    await verify(await mint(s, good("n")), "n", f);
    expect(f.calls.certs).toBe(1); // cold cache
    await verify(await mint(s, good("n")), "n", f);
    await verify(await mint(s, good("n")), "n", f);
    expect(f.calls.certs).toBe(1); // cached

    const stranger = await newSigner(); // signs fine, but its kid is not in Google's set
    await expect(verify(await mint(stranger, good("n")), "n", f)).rejects.toThrow();
    expect(f.calls.certs).toBe(2); // exactly one more

    // A rotated-in key is found by that single refetch.
    const rotated = await newSigner();
    const f2 = certsFetch([s, rotated]);
    await expect(verify(await mint(rotated, good("n")), "n", f2)).resolves.toBeTruthy();
    expect(f2.calls.certs).toBe(1);
  });

  it("refetches a key cached for more than 6 hours", async () => {
    const s = await newSigner();
    const f = certsFetch([s]);
    await verify(await mint(s, good("n")), "n", f);
    await e.DB.prepare("UPDATE google_keys SET fetched_at = ? WHERE kid = ?").bind(NOW - 7 * 3600, s.kid).run();
    await verify(await mint(s, good("n")), "n", f);
    expect(f.calls.certs).toBe(2);
  });

  it("fails closed when the key fetch fails", async () => {
    const s = await newSigner();
    const down = async () => new Response("no", { status: 503 });
    await expect(verifyGoogleIdToken(e, await mint(s, good("n")), { nonce: "n", fetch: down, now: () => NOW })).rejects.toThrow();
  });
});

describe("GoogleProvider.exchange", () => {
  it("posts the code with the verifier and client secret, discards the access token, and verifies the id token", async () => {
    const s = await newSigner();
    const seen: { url: string; body: URLSearchParams }[] = [];
    const fetchStub = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url === "https://oauth2.googleapis.com/token") {
        seen.push({ url, body: new URLSearchParams(String(init?.body)) });
        return Response.json({ access_token: "ya29.SECRET-ACCESS", id_token: await mint(s, good("nn", { email: "g@example.com" })), token_type: "Bearer" });
      }
      return Response.json({ keys: [{ ...s.jwk, kid: s.kid }] });
    };
    const p = new GoogleProvider(e, { fetch: fetchStub, now: () => NOW });
    const out = await p.exchange("the-code", "the-verifier", "nn");
    expect(out).toEqual({ email: "g@example.com", emailVerified: true });
    const b = seen[0].body;
    expect(b.get("code")).toBe("the-code");
    expect(b.get("code_verifier")).toBe("the-verifier");
    expect(b.get("grant_type")).toBe("authorization_code");
    expect(b.get("client_id")).toBe(AUD);
    expect(b.get("client_secret")).toBe(e.GOOGLE_CLIENT_SECRET);
    expect(b.get("redirect_uri")).toBe("http://auth.localhost:8787/oauth/google/callback");
    expect(JSON.stringify(out)).not.toContain("ya29");
  });

  it("rejects when Google's token endpoint errors or returns no id_token", async () => {
    const mk = (res: () => Response) => new GoogleProvider(e, { fetch: async () => res(), now: () => NOW });
    await expect(mk(() => new Response("bad", { status: 400 })).exchange("c", "v", "n")).rejects.toThrow();
    await expect(mk(() => Response.json({ access_token: "x" })).exchange("c", "v", "n")).rejects.toThrow();
  });
});
