import { hosts, nowSec, rootOrigin, siteHost, type WaitCtx } from "./config";
import { hmacB64u, randomToken, signToken, timingSafeEqual, verifyToken } from "./crypto";
import { pickSender, signupNotifyEmail } from "./email";
import { resolveAccountReturn, resolveReturn } from "./redirects";
import { readCookie, type Method, type Site } from "./site";
import type { Env } from "./types";

export const HANDOFF_TTL_SEC = 60;
export const ACCOUNT_COOKIE = "omee_a";
export const ACCOUNT_SLUG = "_account";
const SESSION_TTL_SEC = 14 * 24 * 3600;
const REFRESH_AFTER_SEC = 24 * 3600;

// ---------------------------------------------------------------- users

/** Creates the users row on first sign-in (the only sign-up). Notifies ADMIN_EMAIL for new accounts. */
export async function ensureUser(env: Env, ctx: WaitCtx | null, email: string): Promise<boolean> {
  const created = await env.DB.prepare("INSERT OR IGNORE INTO users (email, created_at) VALUES (?, ?)").bind(email, nowSec()).run();
  const isNew = created.meta.changes === 1;
  const admin = env.ADMIN_EMAIL?.trim();
  if (isNew && admin) {
    const p = pickSender(env).send({ to: admin, ...signupNotifyEmail(email, new Date()) }).catch(() => undefined);
    if (ctx) ctx.waitUntil(p);
    else await p;
  }
  return isNew;
}

// ------------------------------------------------------------- handoffs

/** Site handoff: where the viewer is sent to receive a session cookie on the site's own host. */
export async function siteHandoffUrl(env: Env, site: Site, email: string, method: Method, returnUrl: string | null | undefined): Promise<string> {
  const dest = new URL(resolveReturn(env, site.slug, returnUrl, site.extra_hosts));
  const handoff = await signToken(env.SESSION_SECRET, {
    typ: "handoff",
    slug: site.slug,
    host: dest.host,
    email,
    m: method,
    pv: site.policy_version,
    jti: randomToken(16),
    exp: nowSec() + HANDOFF_TTL_SEC,
    p: dest.pathname + dest.search,
  });
  const target = new URL("/.omee/session", dest);
  target.searchParams.set("t", handoff);
  return target.toString();
}

/** Owner "open site" shortcut: a site handoff for the site's own host. */
export const ownerSiteHandoffUrl = (env: Env, site: Site, email: string): Promise<string> =>
  siteHandoffUrl(env, site, email, "account", `${hosts(env).scheme}://${siteHost(env, site.slug)}/`);

/** Account handoff: sent to ROOT_DOMAIN/session to be exchanged for the omee_a cookie. */
export async function accountHandoffUrl(env: Env, email: string, method: Method, next: string | null | undefined): Promise<string> {
  const handoff = await signToken(env.SESSION_SECRET, {
    typ: "handoff",
    slug: ACCOUNT_SLUG,
    host: hosts(env).root,
    email,
    m: method,
    jti: randomToken(16),
    exp: nowSec() + HANDOFF_TTL_SEC,
    p: resolveAccountReturn(next),
  });
  return `${rootOrigin(env)}/session?t=${encodeURIComponent(handoff)}`;
}

/** One-time use of a handoff's jti. Returns false on replay. */
export async function useJti(env: Env, jti: string, exp: number): Promise<boolean> {
  try {
    await env.DB.prepare("INSERT INTO handoff_used (jti, expires_at) VALUES (?, ?)").bind(jti, exp).run();
  } catch {
    return false;
  }
  await env.DB.prepare("DELETE FROM handoff_used WHERE expires_at < ?").bind(nowSec()).run();
  return true;
}

export interface AccountHandoff {
  email: string;
  method: Method;
  next: string;
}

/** Verifies an account handoff (signature, typ, host, slug, expiry, jti single use). Null on any failure. */
export async function readAccountHandoff(env: Env, token: string): Promise<AccountHandoff | null> {
  const p = await verifyToken<{ typ: string; slug: string; host: string; email: string; m: string; jti: string; exp: number; p?: string }>(env.SESSION_SECRET, token);
  if (!p || p.typ !== "handoff" || p.slug !== ACCOUNT_SLUG || p.host !== hosts(env).root) return null;
  if (typeof p.exp !== "number" || p.exp <= nowSec()) return null;
  if (typeof p.email !== "string" || !p.email || typeof p.jti !== "string" || p.jti.length < 8) return null;
  if (p.m !== "magic" && p.m !== "google") return null;
  if (!(await useJti(env, p.jti, p.exp))) return null;
  return { email: p.email, method: p.m, next: resolveAccountReturn(p.p) };
}

// ------------------------------------------------------ account session

export interface AccountSession {
  sid: string;
  email: string;
  csrfSecret: string;
  /** Set when the cookie was re-issued (sliding refresh); the caller must send it. */
  refreshedCookie?: string;
}

export function accountCookie(env: Env, value: string, maxAgeSec: number): string {
  const secure = hosts(env).local ? "" : "; Secure";
  return `${ACCOUNT_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure}`;
}
export const clearAccountCookie = (env: Env): string => accountCookie(env, "", 0);

async function signAccount(env: Env, sid: string, email: string, iat: number): Promise<string> {
  return signToken(env.SESSION_SECRET, { typ: "account", sid, email, iat, exp: iat + SESSION_TTL_SEC });
}

/** Creates the row and returns the cookie header to set. The user row must already exist. */
export async function createAccountSession(env: Env, email: string): Promise<string> {
  const now = nowSec();
  const sid = randomToken(24);
  await env.DB
    .prepare("INSERT INTO account_sessions (sid, email, created_at, last_seen_at, expires_at, csrf_secret) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(sid, email, now, now, now + SESSION_TTL_SEC, randomToken(32))
    .run();
  return accountCookie(env, await signAccount(env, sid, email, now), SESSION_TTL_SEC);
}

/**
 * Resolve the signed-in owner for a ROOT_DOMAIN request. Checks signature, `typ` (a site cookie is
 * rejected), expiry, and that the session row exists, is not revoked and has not expired.
 */
export async function accountSession(req: Request, env: Env): Promise<AccountSession | null> {
  const raw = readCookie(req, ACCOUNT_COOKIE);
  if (!raw) return null;
  const p = await verifyToken<{ typ: string; sid: string; email: string; iat: number; exp: number }>(env.SESSION_SECRET, raw);
  if (!p || p.typ !== "account" || typeof p.sid !== "string" || typeof p.email !== "string") return null;
  const now = nowSec();
  if (typeof p.exp !== "number" || p.exp <= now) return null;
  const row = await env.DB
    .prepare("SELECT email, csrf_secret, expires_at, revoked_at FROM account_sessions WHERE sid = ?")
    .bind(p.sid)
    .first<{ email: string; csrf_secret: string; expires_at: number; revoked_at: number | null }>();
  if (!row || row.revoked_at !== null || row.expires_at <= now || row.email !== p.email) return null;
  const s: AccountSession = { sid: p.sid, email: row.email, csrfSecret: row.csrf_secret };
  if (now - (p.iat ?? 0) > REFRESH_AFTER_SEC) {
    await env.DB.prepare("UPDATE account_sessions SET last_seen_at = ?, expires_at = ? WHERE sid = ?").bind(now, now + SESSION_TTL_SEC, p.sid).run();
    s.refreshedCookie = accountCookie(env, await signAccount(env, p.sid, p.email, now), SESSION_TTL_SEC);
  }
  return s;
}

export async function revokeSession(env: Env, sid: string): Promise<void> {
  await env.DB.prepare("UPDATE account_sessions SET revoked_at = ? WHERE sid = ? AND revoked_at IS NULL").bind(nowSec(), sid).run();
}
export async function revokeAllSessions(env: Env, email: string): Promise<void> {
  await env.DB.prepare("UPDATE account_sessions SET revoked_at = ? WHERE email = ? AND revoked_at IS NULL").bind(nowSec(), email).run();
}

// ----------------------------------------------------------------- CSRF

/** Form token: HMAC(csrf_secret, sid || form-path). Different for every path. */
export const csrfToken = (s: Pick<AccountSession, "sid" | "csrfSecret">, path: string): Promise<string> =>
  hmacB64u(s.csrfSecret, `${s.sid}|${path}`);

/** A state change is allowed only with the dashboard's own Origin and a matching form token. */
export async function csrfOk(env: Env, req: Request, s: AccountSession, path: string, token: string | null | undefined): Promise<boolean> {
  if (req.headers.get("origin") !== rootOrigin(env)) return false;
  if (!token) return false;
  return timingSafeEqual(token, await csrfToken(s, path));
}
