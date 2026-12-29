import type { Env } from "./types";

export const RESERVED_SLUGS = new Set(["api", "auth", "www", "admin", "app", "static", "mail"]);
/** Lifetimes shown on the sign-in pages and enforced by auth.ts. */
export const LINK_TTL_SEC = 15 * 60;
export const OTP_TTL_SEC = 10 * 60;
export const SLUG_RE = /^[a-z][a-z0-9-]{2,40}$/;

export interface Hosts {
  root: string;
  auth: string;
  api: string;
  local: boolean;
  scheme: "http" | "https";
}

export function isLocalRoot(root: string): boolean {
  return root === "localhost" || root.startsWith("localhost:");
}

export function hosts(env: Env): Hosts {
  const root = env.ROOT_DOMAIN.trim().toLowerCase();
  const local = isLocalRoot(root);
  return {
    root,
    auth: (env.AUTH_HOST || `auth.${root}`).toLowerCase(),
    api: (env.API_HOST || `api.${root}`).toLowerCase(),
    local,
    scheme: local ? "http" : "https",
  };
}

/** Domain used in contact addresses and legal pages: the deployment's own (omee.io in local dev). */
export const contactDomain = (env: Env): string => (hosts(env).local ? "omee.io" : hosts(env).root);

export function siteHost(env: Env, slug: string): string {
  return `${slug}.${hosts(env).root}`;
}

export function siteUrl(env: Env, slug: string): string {
  const h = hosts(env);
  return `${h.scheme}://${slug}.${h.root}/`;
}

export function authOrigin(env: Env): string {
  const h = hosts(env);
  return `${h.scheme}://${h.auth}`;
}

export const nowSec = () => Math.floor(Date.now() / 1000);

export function rootOrigin(env: Env): string {
  const h = hosts(env);
  return `${h.scheme}://${h.root}`;
}

export const googleConfigured = (env: Env): boolean => !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET;

/** The mock identity provider exists only on localhost hosts, even if GOOGLE_MOCK is set elsewhere. */
export const mockEnabled = (env: Env): boolean => hosts(env).local && env.GOOGLE_MOCK === "1";

/** Whether a "Continue with Google" button can work at all. */
export const googleEnabled = (env: Env): boolean => googleConfigured(env) || mockEnabled(env);

const intOr = (v: string | undefined, d: number): number => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : d;
};
export const maxSitesPerUser = (env: Env): number => intOr(env.MAX_SITES_PER_USER, 20);
export const maxKeysPerUser = (env: Env): number => intOr(env.MAX_KEYS_PER_USER, 20);

/** The only part of ExecutionContext the shared code needs (Hono's context type differs from the global one). */
export type WaitCtx = { waitUntil(p: Promise<unknown>): void };

/** Placeholder owner of unclaimed anonymous sites. Not a deliverable address; never matches a real login. */
export const ANON_EMAIL = "anonymous@omee.invalid";
export const ANON_TTL_SEC = 24 * 3600;
export const ANON_TOKEN_PREFIX = "omee_anon_";
export const anonQuotaBytes = (env: Env): number => intOr(env.ANON_QUOTA_BYTES, 2 * 1024 * 1024);
export const anonCreatesPerHour = (env: Env): number => intOr(env.ANON_CREATES_PER_HOUR, 5);
export const anonMaxLive = (env: Env): number => intOr(env.ANON_MAX_LIVE, 2000);

/** GTM container id for the home page, or null when unset or malformed (then no tag code is emitted at all). */
export function gtmContainerId(env: Env): string | null {
  const v = (env.GTM_CONTAINER_ID ?? "").trim();
  return /^GTM-[A-Z0-9]{4,12}$/.test(v) ? v : null;
}
