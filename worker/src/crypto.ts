const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64uEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64uDecode(str: string): Uint8Array {
  const b = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b + "=".repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]);
    keyCache.set(secret, k);
  }
  return k;
}

/** `base64url(payload).base64url(hmac)` */
export async function signToken(secret: string, payload: object): Promise<string> {
  const body = b64uEncode(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body)));
  return `${body}.${b64uEncode(sig)}`;
}

/** Returns the payload, or null on any failure. Signature check is constant-time (subtle.verify). */
export async function verifyToken<T = Record<string, any>>(secret: string, token: string): Promise<T | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), b64uDecode(parts[1]), enc.encode(parts[0]));
    if (!ok) return null;
    const payload = JSON.parse(dec.decode(b64uDecode(parts[0])));
    return payload && typeof payload === "object" ? (payload as T) : null;
  } catch {
    return null;
  }
}

export function timingSafeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function randomToken(bytes = 32): string {
  return b64uEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(data: string | ArrayBuffer | Uint8Array): Promise<string> {
  const buf = typeof data === "string" ? enc.encode(data) : data;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf as BufferSource));
  let s = "";
  for (const b of digest) s += b.toString(16).padStart(2, "0");
  return s;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function ulid(now = Date.now()): string {
  let t = "";
  let n = now;
  for (let i = 0; i < 10; i++) {
    t = CROCKFORD[n % 32] + t;
    n = Math.floor(n / 32);
  }
  const r = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (let i = 0; i < 16; i++) s += CROCKFORD[r[i] % 32];
  return t + s;
}

export function sixDigitCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, "0");
}

/** base64url(HMAC-SHA256(secret, data)). Used for CSRF form tokens. */
export async function hmacB64u(secret: string, data: string): Promise<string> {
  return b64uEncode(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(data))));
}

/** PKCE S256 challenge for a code verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return b64uEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
}

const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
/** 8 characters from an unambiguous alphabet, stored without the dash (shown as ABCD-EFGH). */
export function userCode(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  let s = "";
  for (const b of r) s += USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length];
  return s;
}
export const normalizeUserCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const showUserCode = (c: string): string => `${c.slice(0, 4)}-${c.slice(4)}`;

// ---------------------------------------------------------------- passwords

/** Workers' WebCrypto caps PBKDF2 at 100,000 iterations. */
const PBKDF2_ITERATIONS = 100_000;

/** PBKDF2-SHA256 of a password under a base64url salt, base64url-encoded. */
export async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64uDecode(salt) as BufferSource, iterations: PBKDF2_ITERATIONS }, key, 256);
  return b64uEncode(new Uint8Array(bits));
}

/** Fresh random salt plus the hash of `password` under it. */
export async function newPasswordHash(password: string): Promise<{ salt: string; hash: string }> {
  const salt = randomToken(16);
  return { salt, hash: await hashPassword(password, salt) };
}
