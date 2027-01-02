import { hosts, nowSec } from "./config";
import { verifyToken } from "./crypto";
import type { Policy, Principal, Manifest } from "./rules";
import type { Env } from "./types";

export type AuthMethod = "magic" | "otp" | "password" | "google";
export type Method = AuthMethod | "account";
export const AUTH_METHODS: AuthMethod[] = ["magic", "otp", "password", "google"];
/** What a site allowed before otp and password existed; also the fallback for unreadable settings. */
export const DEFAULT_METHODS: AuthMethod[] = ["magic", "google"];
export const isMethod = (m: unknown): m is Method => m === "account" || AUTH_METHODS.includes(m as AuthMethod);

export interface Site {
  slug: string;
  owner_email: string;
  mode: "public" | "restricted";
  allowed_emails: string[];
  allowed_domains: string[];
  auth_methods: AuthMethod[];
  /** True when a shared password is stored. The hash itself is read only by the password gate. */
  has_password: boolean;
  policy_version: number;
  current_version: string | null;
  rules: Manifest;
  extra_hosts: string[];
  created_at: number;
  updated_at: number;
  /** Unix seconds when an unclaimed anonymous site is deleted; null for normal sites. */
  expires_at: number | null;
  /** Owner's "Built with omee" badge setting. Anonymous sites show the badge regardless (see badgeOn). */
  badge: boolean;
}

const parseJson = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

export function parseMethods(raw: unknown): AuthMethod[] {
  const arr = parseJson<unknown[]>(typeof raw === "string" ? raw : "[]", []);
  const out = AUTH_METHODS.filter((m) => arr.includes(m));
  return out.length ? out : [...DEFAULT_METHODS];
}

/*
 * Deliberately NOT cached in memory: an access change must take effect on the very next
 * request in every isolate ("changing the allowlist invalidates sessions immediately").
 */
export async function getSite(env: Env, slug: string): Promise<Site | null> {
  const r = await env.DB.prepare("SELECT * FROM sites WHERE slug = ?").bind(slug).first<Record<string, any>>();
  if (!r) return null;
  // An unclaimed anonymous site past its expiry is gone, even before the hourly sweep deletes its files.
  if (typeof r.expires_at === "number" && r.expires_at <= nowSec()) return null;
  return {
    slug: r.slug,
    owner_email: r.owner_email,
    mode: r.mode,
    allowed_emails: parseJson<string[]>(r.allowed_emails, []),
    allowed_domains: parseJson<string[]>(r.allowed_domains, []),
    auth_methods: parseMethods(r.auth_methods),
    has_password: !!r.password_hash,
    policy_version: r.policy_version,
    current_version: r.current_version,
    rules: parseJson<Manifest>(r.rules_json, {}),
    extra_hosts: parseJson<string[]>(r.extra_hosts, []),
    created_at: r.created_at,
    updated_at: r.updated_at,
    expires_at: r.expires_at ?? null,
    badge: r.badge !== 0,
  };
}

export function policyOf(site: Site): Policy {
  return { rules: site.rules, mode: site.mode, pv: site.policy_version };
}

/** Owner, explicit allowlist, or allowed domain. */
export function isAllowed(site: Site, email: string): boolean {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  if (e === site.owner_email) return true;
  if (site.allowed_emails.includes(e)) return true;
  const domain = e.split("@")[1];
  return !!domain && site.allowed_domains.includes(domain);
}

/**
 * THE identity evaluation used by the gate, the Google callback, magic-link verify, handoff
 * receipt and session checks. The owner passes by any method that proves their address, so they
 * cannot lock themselves out. The shared password proves nothing about the address typed with it,
 * so it never counts for the owner. Everyone else needs to be on the lists AND have used a method
 * the site allows.
 */
export function canAccess(site: Site, email: string, method: Method): boolean {
  const e = email.trim().toLowerCase();
  if (!e) return false;
  if (e === site.owner_email) return method !== "password";
  if (method === "account") return false; // only the owner may arrive via the dashboard
  if (method === "password" && !site.has_password) return false;
  return site.auth_methods.includes(method) && isAllowed(site, e);
}

export const SESSION_COOKIE = "omee_s";

export function readCookie(req: Request, name: string): string | null {
  const h = req.headers.get("cookie");
  if (!h) return null;
  for (const part of h.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(env: Env, value: string, maxAgeSec: number): string {
  const secure = hosts(env).local ? "" : "; Secure";
  return `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure}`;
}

/**
 * Resolve who is making a site-host request. Any failure (bad signature, wrong slug,
 * expired, stale policy_version, email no longer allowed) yields anonymous.
 */
export async function principalFor(req: Request, env: Env, site: Site): Promise<Principal> {
  const anon: Principal = { email: null, level: "anonymous", method: null };
  const raw = readCookie(req, SESSION_COOKIE);
  if (!raw) return anon;
  const p = await verifyToken<{ typ: string; slug: string; email: string; pv: number; exp: number; m?: string }>(env.SESSION_SECRET, raw);
  if (!p || p.typ !== "session" || p.slug !== site.slug || typeof p.email !== "string") return anon;
  if (typeof p.exp !== "number" || p.exp <= nowSec()) return anon;
  if (p.pv !== site.policy_version) return anon;
  // Cookies issued before methods existed carry no `m`; they were all magic links.
  const m: Method = isMethod(p.m) ? p.m : "magic";
  if (!canAccess(site, p.email, m)) return anon;
  return { email: p.email, level: p.email === site.owner_email ? "owner" : "viewer", method: m };
}
