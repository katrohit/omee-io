/**
 * The only place cookies are named, set and read.
 *
 * Pages on one subdomain can set cookies for the whole domain (`Domain=ROOT_DOMAIN`), and every
 * published site is somebody else's code. Without protection a site could plant its own session cookie
 * in a visitor's browser and have another site, or the dashboard, accept it. Browsers take a `__Host-`
 * cookie only from the exact host it belongs to, over https, with `Path=/` and no `Domain`, so a planted
 * one never reaches us. The prefix is not allowed over plain http, so local development uses bare names.
 */
import { hosts } from "./config";
import type { Env } from "./types";

/** `omee_s`: one site's viewer session. `omee_a`: dashboard session. `omee_oauth`: ties a Google sign-in to its browser. */
export type CookieName = "omee_s" | "omee_a" | "omee_oauth";

const fullName = (env: Env, name: CookieName): string => (hosts(env).local ? name : `__Host-${name}`);

/** A `set-cookie` value. `maxAgeSec` 0 clears the cookie. */
export const setCookie = (env: Env, name: CookieName, value: string, maxAgeSec: number): string =>
  `${fullName(env, name)}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${hosts(env).local ? "" : "; Secure"}`;

export function readCookie(req: Request, env: Env, name: CookieName): string | null {
  const wanted = fullName(env, name);
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === wanted) return part.slice(i + 1).trim();
  }
  return null;
}
