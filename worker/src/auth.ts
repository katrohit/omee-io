import { Hono } from "hono";
import { accountHandoffUrl, ensureUser, siteHandoffUrl } from "./account";
import { googleEnabled, hosts, nowSec } from "./config";
import { normalizeUserCode, randomToken, sha256Hex, showUserCode } from "./crypto";
import { escapeHtml, isConsole, linkEmail, pickSender } from "./email";
import { registerOAuth } from "./oauth";
import { clientIp, hit } from "./ratelimit";
import { resolveAccountReturn, resolveReturn } from "./redirects";
import { EMAIL_RE } from "./services";
import { canAccess, getSite } from "./site";
import type { Env } from "./types";
import { checkEmailPage, errorPage, notFoundPage, page, readBody, signinOptions } from "./ui";

export { resolveReturn, resolveAccountReturn } from "./redirects";

const LINK_TTL_SEC = 15 * 60;

export const authApp = new Hono<{ Bindings: Env }>();

// ------------------------------------------------------------ magic links

interface LinkSpec {
  purpose: "site" | "account" | "cli";
  email: string;
  /** purpose site: the slug. purpose cli (device flow): the device code hash. */
  slug?: string;
  returnUrl?: string;
  nextPath?: string;
  label: string;
}

/** Magic-link and login limits, counted whether or not anything is sent so the limit leaks nothing. */
export async function linkLimitsOk(env: Env, req: Request, email: string): Promise<boolean> {
  const okEmail = await hit(env.DB, `ml:email:${email}`, 5, 3600);
  const okIp = await hit(env.DB, `ml:ip:${clientIp(req)}`, 20, 3600);
  return okEmail && okIp && !!email && email.length <= 254;
}

/** Stores the hashed token and emails the link. Returns the link (callers show it only in local dev). */
export async function issueLink(env: Env, spec: LinkSpec): Promise<string> {
  const token = randomToken(32);
  await env.DB
    .prepare("INSERT INTO magic_links (token_hash, email, purpose, slug, return_url, next_path, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(await sha256Hex(token), spec.email, spec.purpose, spec.slug ?? null, spec.returnUrl ?? null, spec.nextPath ?? null, nowSec() + LINK_TTL_SEC)
    .run();
  const h = hosts(env);
  const link = `${h.scheme}://${h.auth}/verify?token=${token}`;
  await pickSender(env).send({ to: spec.email, ...linkEmail({ label: spec.label, link, minutes: 15 }) });
  return link;
}

/**
 * Runs `work` so that allowed and denied emails behave identically: in production after the response
 * (same timing), in local dev inline so tests can read the link.
 */
export async function respondWithLink(
  c: { env: Env; req: { raw: Request; header(n: string): string | undefined }; json(b: unknown): Response; executionCtx: { waitUntil(p: Promise<unknown>): void } },
  work: () => Promise<string | null>,
): Promise<Response> {
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  if (wantsJson && hosts(c.env).local && isConsole(c.env)) {
    const link = await work();
    return c.json(link ? { ok: true, link } : { ok: true });
  }
  c.executionCtx.waitUntil(work().catch(() => null));
  return wantsJson ? c.json({ ok: true }) : checkEmailPage();
}

// ------------------------------------------------------------------ gate

authApp.get("/access", async (c) => {
  const env = c.env;
  const slug = c.req.query("slug") ?? "";
  const site = await getSite(env, slug);
  if (!site) return notFoundPage();
  const ret = resolveReturn(env, slug, c.req.query("return"), site.extra_hosts);
  const google = googleEnabled(env) && site.auth_methods.includes("google");
  const magic = site.auth_methods.includes("magic");
  const options = signinOptions({
    googleHref: google ? `/oauth/google/start?purpose=site&slug=${encodeURIComponent(slug)}&return=${encodeURIComponent(ret)}` : null,
    form: magic ? { action: "/access", hidden: { slug, return: ret } } : null,
  });
  return page(
    `Sign in to ${slug}`,
    `<h1>Sign in to ${escapeHtml(slug)}</h1>${options || "<p>Sign-in is not available for this page right now.</p>"}`,
  );
});

authApp.post("/access", async (c) => {
  const env = c.env;
  const body = await readBody(c);
  const slug = body.slug ?? "";
  const email = (body.email ?? "").trim().toLowerCase();
  const limitsOk = await linkLimitsOk(env, c.req.raw, email);

  return respondWithLink(c, async () => {
    if (!limitsOk) return null;
    const site = await getSite(env, slug);
    // canAccess also enforces the site's allowed methods (the owner always passes).
    if (!site || !canAccess(site, email, "magic")) return null;
    return issueLink(env, {
      purpose: "site",
      email,
      slug,
      returnUrl: resolveReturn(env, slug, body.return, site.extra_hosts),
      label: slug,
    });
  });
});

// ------------------------------------------------------------ verify page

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

  // Atomic single-use consume. 6-digit CLI codes (purpose 'cli' with no device) never use this page.
  const res = await env.DB
    .prepare(
      "UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? AND (purpose IN ('site','account') OR (purpose = 'cli' AND slug IS NOT NULL))",
    )
    .bind(now, hash, now)
    .run();
  if (res.meta.changes !== 1) return bad();

  const link = await env.DB
    .prepare("SELECT email, purpose, slug, return_url, next_path FROM magic_links WHERE token_hash = ?")
    .bind(hash)
    .first<{ email: string; purpose: "site" | "account" | "cli"; slug: string | null; return_url: string | null; next_path: string | null }>();
  if (!link) return bad();
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } });

  if (link.purpose === "site") {
    const site = link.slug ? await getSite(env, link.slug) : null;
    // Policy may have changed since the link was sent.
    if (!site || !canAccess(site, link.email, "magic")) return bad();
    return redirect(await siteHandoffUrl(env, site, link.email, "magic", link.return_url));
  }
  if (link.purpose === "account") {
    await ensureUser(env, c.executionCtx, link.email);
    return redirect(await accountHandoffUrl(env, link.email, "magic", link.next_path));
  }
  // cli (device flow): the link carries the device code hash in `slug`.
  const set = await env.DB
    .prepare("UPDATE cli_devices SET email = ? WHERE device_code_hash = ? AND email IS NULL AND consumed_at IS NULL AND expires_at > ?")
    .bind(link.email, link.slug, now)
    .run();
  if (set.meta.changes !== 1) return bad();
  return page("Signed in", "<h1>You can return to your terminal.</h1><p>The command line will finish signing in on its own.</p>", 200, false);
});

// ----------------------------------------------------------- CLI device page

async function deviceByUserCode(env: Env, raw: string): Promise<{ device_code_hash: string; user_code: string } | null> {
  const code = normalizeUserCode(raw);
  if (code.length !== 8) return null;
  return env.DB
    .prepare("SELECT device_code_hash, user_code FROM cli_devices WHERE user_code = ? AND expires_at > ? AND consumed_at IS NULL AND email IS NULL")
    .bind(code, nowSec())
    .first<{ device_code_hash: string; user_code: string }>();
}

authApp.get("/device", async (c) => {
  const env = c.env;
  const dev = await deviceByUserCode(env, c.req.query("code") ?? "");
  if (!dev) return errorPage("This code is not valid or has expired");
  const shown = showUserCode(dev.user_code);
  const options = signinOptions({
    googleHref: googleEnabled(env) ? `/oauth/google/start?purpose=cli&device=${encodeURIComponent(shown)}` : null,
    form: { action: "/device", hidden: { code: shown } },
  });
  return page(
    "Sign in to the omee command line",
    `<h1>Sign in to omee</h1><p>Make sure this code matches the one in your terminal:</p><div class="code">${escapeHtml(shown)}</div>${options}`,
  );
});

authApp.post("/device", async (c) => {
  const env = c.env;
  const body = await readBody(c);
  const email = (body.email ?? "").trim().toLowerCase();
  const limitsOk = await linkLimitsOk(env, c.req.raw, email);
  return respondWithLink(c, async () => {
    if (!limitsOk || !EMAIL_RE.test(email)) return null;
    const dev = await deviceByUserCode(env, body.code ?? "");
    if (!dev) return null;
    return issueLink(env, { purpose: "cli", email, slug: dev.device_code_hash, label: "omee" });
  });
});

registerOAuth(authApp);

authApp.all("*", () => notFoundPage());
