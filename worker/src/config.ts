import type { Env } from "./types";

export const RESERVED_SLUGS = new Set(["api", "auth", "www", "admin", "app", "static", "mail"]);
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
