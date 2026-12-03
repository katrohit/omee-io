import { hosts } from "./config";
import type { Env } from "./types";

/**
 * The ONLY place a post-login redirect target is decided.
 * Accepts only https (http for localhost) URLs whose host is exactly `{slug}.{ROOT_DOMAIN}`
 * (or one of the site's extra_hosts). Everything else falls back to the site root.
 */
export function resolveReturn(env: Env, slug: string, requested: string | null | undefined, extraHosts: string[] = []): string {
  const h = hosts(env);
  const fallback = `${h.scheme}://${slug}.${h.root}/`;
  if (!requested || typeof requested !== "string") return fallback;
  if (requested.includes("\\") || /[\u0000-\u001f]/.test(requested)) return fallback;
  // Reject mixed-case authorities outright instead of relying on the URL parser to lowercase them.
  const authority = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]*)/.exec(requested)?.[1];
  if (authority === undefined || authority !== authority.toLowerCase()) return fallback;
  let u: URL;
  try {
    u = new URL(requested);
  } catch {
    return fallback;
  }
  if (u.username || u.password) return fallback;
  if (u.protocol !== `${h.scheme}:`) return fallback;
  if (u.host !== `${slug}.${h.root}` && !extraHosts.includes(u.host)) return fallback;
  u.hash = "";
  return u.toString();
}

/**
 * The ONLY place a dashboard post-login path is decided (`next`, handoff `p`).
 * Accepts only a same-site absolute path: starts with "/", not "//", no backslash, no control chars,
 * no scheme. Anything else becomes "/sites".
 */
export function resolveAccountReturn(next: string | null | undefined): string {
  const fallback = "/sites";
  if (!next || typeof next !== "string" || next.length > 512) return fallback;
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;
  if (next.includes("\\") || /[\u0000-\u001f\u007f]/.test(next)) return fallback;
  if (next === "/login" || next.startsWith("/login?") || next === "/session" || next.startsWith("/session?")) return fallback;
  return next;
}
