import { Hono } from "hono";
import { hosts, nowSec } from "./config";
import { randomToken, sha256Hex, signToken } from "./crypto";
import { escapeHtml, isConsole, linkEmail, pickSender } from "./email";
import { clientIp, hit } from "./ratelimit";
import { getSite, isAllowed, type Site } from "./site";
import type { Env } from "./types";

const LINK_TTL_SEC = 15 * 60;
const HANDOFF_TTL_SEC = 60;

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

const SECURITY_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

function page(title: string, body: string, status = 200, formAction = true): Response {
  // form-action 'self' would also block the post-verify redirect to the site host, so the verify page omits it.
  const csp = `default-src 'none'; style-src 'unsafe-inline'; ${formAction ? "form-action 'self'; " : ""}frame-ancestors 'none'; base-uri 'none'`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:15vh auto;padding:0 1rem;color:#111}input,button{font:inherit;padding:.6rem .8rem;width:100%;box-sizing:border-box;margin:.35rem 0}button{background:#111;color:#fff;border:0;border-radius:6px;cursor:pointer}input{border:1px solid #bbb;border-radius:6px}small{color:#666}</style></head><body>${body}</body></html>`;
  return new Response(html, { status, headers: { ...SECURITY_HEADERS, "content-security-policy": csp } });
}

const notFound = () => page("Page not found", "<h1>Page not found</h1>", 404);
const checkEmail = () => page("Check your email", "<h1>Check your email</h1><p>If that address can open this page, a sign-in link is on its way. It expires in 15 minutes.</p>");

export const authApp = new Hono<{ Bindings: Env }>();

authApp.get("/access", async (c) => {
  const slug = c.req.query("slug") ?? "";
  const site = await getSite(c.env, slug);
  if (!site) return notFound();
  const ret = resolveReturn(c.env, slug, c.req.query("return"), site.extra_hosts);
  return page(
    `Sign in to ${slug}`,
    `<h1>Sign in to ${escapeHtml(slug)}</h1><p>Enter your email and we will send you a sign-in link.</p>
<form method="post" action="/access"><input type="hidden" name="slug" value="${escapeHtml(slug)}"><input type="hidden" name="return" value="${escapeHtml(ret)}">
<input type="email" name="email" placeholder="you@example.com" autocomplete="email" required autofocus><button type="submit">Email me a link</button></form>`,
  );
});

async function readBody(c: { req: { header(n: string): string | undefined; raw: Request } }): Promise<Record<string, string>> {
  const ct = c.req.header("content-type") ?? "";
  try {
    if (ct.includes("application/json")) {
      const j = (await c.req.raw.json()) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(j).filter(([, v]) => typeof v === "string")) as Record<string, string>;
    }
    const f = await c.req.raw.formData();
    const out: Record<string, string> = {};
    for (const [k, v] of f.entries()) if (typeof v === "string") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

authApp.post("/access", async (c) => {
  const env = c.env;
  const h = hosts(env);
  const body = await readBody(c);
  const slug = body.slug ?? "";
  const email = (body.email ?? "").trim().toLowerCase();
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  const devJson = wantsJson && h.local; // tests only; never in production

  // Count first, whether or not anything is sent, so the limit itself leaks nothing.
  const okEmail = await hit(env.DB, `ml:email:${email}`, 5, 3600);
  const okIp = await hit(env.DB, `ml:ip:${clientIp(c.req.raw)}`, 20, 3600);

  const work = async (): Promise<string | null> => {
    if (!okEmail || !okIp || !email || email.length > 254) return null;
    const site = await getSite(env, slug);
    if (!site || !isAllowed(site, email)) return null;
    const token = randomToken(32);
    const ret = resolveReturn(env, slug, body.return, site.extra_hosts);
    await env.DB
      .prepare("INSERT INTO magic_links (token_hash, email, purpose, slug, return_url, expires_at) VALUES (?, ?, 'site', ?, ?, ?)")
      .bind(await sha256Hex(token), email, slug, ret, nowSec() + LINK_TTL_SEC)
      .run();
    const link = `${h.scheme}://${h.auth}/verify?token=${token}`;
    await pickSender(env).send({ to: email, ...linkEmail({ slug, link, minutes: 15 }) });
    return link;
  };

  if (devJson && isConsole(env)) {
    const link = await work();
    return c.json(link ? { ok: true, link } : { ok: true });
  }
  // Production: do everything after responding, so timing is identical for allowed and denied emails.
  c.executionCtx.waitUntil(work().catch(() => null));
  return wantsJson ? c.json({ ok: true }) : checkEmail();
});

// GET never consumes the token (mail scanners prefetch links); the button POSTs it.
authApp.get("/verify", (c) => {
  const token = c.req.query("token") ?? "";
  return page(
    "Continue",
    `<h1>Continue to sign in</h1><form method="post" action="/verify"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit">Continue</button></form><small>If you did not ask for this, close this page.</small>`,
    200,
    false,
  );
});

authApp.post("/verify", async (c) => {
  const env = c.env;
  const bad = () => page("Link expired", "<h1>This link is invalid or has expired</h1><p>Go back to the page and request a new one.</p>", 400, false);
  const token = (await readBody(c)).token ?? "";
  if (!token || token.length > 200) return bad();
  const hash = await sha256Hex(token);
  const now = nowSec();

  // Atomic single-use consume.
  const res = await env.DB
    .prepare("UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND purpose = 'site' AND used_at IS NULL AND expires_at > ?")
    .bind(now, hash, now)
    .run();
  if (res.meta.changes !== 1) return bad();

  const link = await env.DB
    .prepare("SELECT email, slug, return_url FROM magic_links WHERE token_hash = ?")
    .bind(hash)
    .first<{ email: string; slug: string; return_url: string }>();
  if (!link) return bad();
  const site: Site | null = await getSite(env, link.slug);
  // Policy may have changed since the link was sent.
  if (!site || !isAllowed(site, link.email)) return bad();

  const dest = new URL(resolveReturn(env, site.slug, link.return_url, site.extra_hosts));
  const handoff = await signToken(env.SESSION_SECRET, {
    typ: "handoff",
    slug: site.slug,
    host: dest.host,
    email: link.email,
    pv: site.policy_version,
    jti: randomToken(16),
    exp: now + HANDOFF_TTL_SEC,
    p: dest.pathname + dest.search,
  });
  const target = new URL("/.omee/session", dest);
  target.searchParams.set("t", handoff);
  return new Response(null, { status: 302, headers: { location: target.toString(), "cache-control": "no-store", "referrer-policy": "no-referrer" } });
});

authApp.all("*", () => notFound());
