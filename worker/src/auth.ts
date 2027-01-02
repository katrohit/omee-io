import { Hono } from "hono";
import { accountHandoffUrl, ensureUser, siteHandoffUrl } from "./account";
import { googleEnabled, hosts, LINK_TTL_SEC, nowSec, OTP_TTL_SEC, rootOrigin } from "./config";
import { hashPassword, hmacB64u, normalizeUserCode, randomToken, sha256Hex, showUserCode, sixDigitCode, timingSafeEqual } from "./crypto";
import { escapeHtml, isConsole, linkEmail, otpEmail, pickSender } from "./email";
import { registerOAuth } from "./oauth";
import { clientIp, hit } from "./ratelimit";
import { resolveAccountReturn, resolveReturn } from "./redirects";
import { EMAIL_RE } from "./services";
import { canAccess, getSite, type Site } from "./site";
import type { Env } from "./types";
import { checkEmailPage, codeEntryPage, errorPage, notFoundPage, notice, page, readBody, signinOptions, siteSigninOptions } from "./ui";

export { resolveReturn, resolveAccountReturn } from "./redirects";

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
  /** `field` names what local dev returns (the link, or the code); `done` is the page shown to browsers. */
  opts: { field?: "link" | "code"; done?: () => Response } = {},
): Promise<Response> {
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  if (wantsJson && hosts(c.env).local && isConsole(c.env)) {
    const secret = await work();
    return c.json(secret ? { ok: true, [opts.field ?? "link"]: secret } : { ok: true });
  }
  c.executionCtx.waitUntil(work().catch(() => null));
  return wantsJson ? c.json({ ok: true }) : (opts.done ?? checkEmailPage)();
}

// ------------------------------------------------------------------ gate

function gatePage(env: Env, site: Site, ret: string, error?: string, status = 200): Response {
  const m = site.auth_methods;
  const options = siteSigninOptions({
    googleHref: googleEnabled(env) && m.includes("google") ? `/oauth/google/start?purpose=site&slug=${encodeURIComponent(site.slug)}&return=${encodeURIComponent(ret)}` : null,
    hidden: { slug: site.slug, return: ret },
    magic: m.includes("magic"),
    otp: m.includes("otp"),
    password: m.includes("password") && site.has_password,
    ownerHref: `${rootOrigin(env)}/login?next=${encodeURIComponent(`/sites/${site.slug}`)}`,
    error,
  });
  return page(
    `Sign in to ${site.slug}`,
    `<h1>Sign in to view <span class="slug">${escapeHtml(site.slug)}</span></h1><p>This site is restricted. Sign in with an address that has access.</p>${options || "<p>Sign-in is not available for this page right now.</p>"}`,
    status,
    false, // the password form's success redirect leads to the site host, which form-action 'self' would block
  );
}

authApp.get("/access", async (c) => {
  const site = await getSite(c.env, c.req.query("slug") ?? "");
  if (!site) return notFoundPage();
  return gatePage(c.env, site, resolveReturn(c.env, site.slug, c.req.query("return"), site.extra_hosts));
});

authApp.post("/access", async (c) => {
  const env = c.env;
  const body = await readBody(c);
  const slug = body.slug ?? "";
  const email = (body.email ?? "").trim().toLowerCase();
  const limitsOk = await linkLimitsOk(env, c.req.raw, email);

  const again = `/access?slug=${encodeURIComponent(slug)}${body.return ? `&return=${encodeURIComponent(body.return)}` : ""}`;
  return respondWithLink(
    c,
    async () => {
    if (!limitsOk) return null;
    const site = await getSite(env, slug);
    // canAccess also enforces the site's allowed methods (an emailed link always works for the owner).
    if (!site || !canAccess(site, email, "magic")) return null;
    return issueLink(env, {
      purpose: "site",
      email,
      slug,
      returnUrl: resolveReturn(env, slug, body.return, site.extra_hosts),
      label: slug,
    });
    },
    // Same page whether or not the address may enter. Resend re-posts the same form; the POST re-checks everything.
    { done: () => checkEmailPage({ email, resend: { action: "/access", hidden: { slug, return: body.return ?? "", email } }, back: again }) },
  );
});

// ------------------------------------------------------- emailed code (otp)

const OTP_MAX_ATTEMPTS = 5;

const otpHash = (env: Env, slug: string, email: string, code: string): Promise<string> => hmacB64u(env.SESSION_SECRET, `otp\n${slug}\n${email}\n${code}`);

/** Asking for a code: same page whether or not the address may enter, and the same limits as links. */
authApp.post("/access/code", async (c) => {
  const env = c.env;
  const body = await readBody(c);
  const slug = body.slug ?? "";
  const email = (body.email ?? "").trim().toLowerCase();
  const limitsOk = await linkLimitsOk(env, c.req.raw, email);
  const site = await getSite(env, slug);
  const ret = site ? resolveReturn(env, slug, body.return, site.extra_hosts) : "";
  return respondWithLink(
    c,
    async () => {
      if (!limitsOk || !site || !canAccess(site, email, "otp")) return null;
      const code = sixDigitCode();
      // One live code per (site, address): a new request replaces the old one and resets the attempts.
      await env.DB
        .prepare("INSERT OR REPLACE INTO otp_codes (slug, email, code_hash, attempts, expires_at) VALUES (?, ?, ?, 0, ?)")
        .bind(slug, email, await otpHash(env, slug, email, code), nowSec() + OTP_TTL_SEC)
        .run();
      await pickSender(env).send({ to: email, ...otpEmail({ label: slug, code, minutes: OTP_TTL_SEC / 60 }) });
      return code;
    },
    { field: "code", done: () => codeEntryPage({ slug, email, ret }) },
  );
});

authApp.post("/access/code/verify", async (c) => {
  const env = c.env;
  const body = await readBody(c);
  const slug = body.slug ?? "";
  const email = (body.email ?? "").trim().toLowerCase();
  const code = (body.code ?? "").trim();
  const site = await getSite(env, slug);
  const ret = site ? resolveReturn(env, slug, body.return, site.extra_hosts) : "";
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  const bad = () =>
    wantsJson ? c.json({ ok: false }, 400) : codeEntryPage({ slug, email, ret, error: "That code is wrong or has expired. Check it and try again, or ask for a new one.", status: 400 });

  const within = (await hit(env.DB, `otp:v:${slug}:${email}`, 20, 3600)) && (await hit(env.DB, `otp:ip:${clientIp(c.req.raw)}`, 60, 3600));
  if (!within || !site || !/^\d{6}$/.test(code) || !canAccess(site, email, "otp")) return bad();

  // Every guess spends an attempt first, so a leaked race cannot give a sixth try.
  const spent = await env.DB
    .prepare("UPDATE otp_codes SET attempts = attempts + 1 WHERE slug = ? AND email = ? AND expires_at > ? AND attempts < ?")
    .bind(slug, email, nowSec(), OTP_MAX_ATTEMPTS)
    .run();
  if (spent.meta.changes !== 1) return bad();
  // A right code is consumed in the same statement that checks it: single use.
  const used = await env.DB
    .prepare("DELETE FROM otp_codes WHERE slug = ? AND email = ? AND code_hash = ? AND expires_at > ?")
    .bind(slug, email, await otpHash(env, slug, email, code), nowSec())
    .run();
  if (used.meta.changes !== 1) return bad();

  const to = await siteHandoffUrl(env, site, email, "otp", ret);
  return wantsJson ? c.json({ ok: true, handoff: to }) : new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
});

// ------------------------------------------------------------ password

/** A fixed salt for the comparison done when no real hash applies, so timing does not reveal why a try failed. */
const DUMMY_SALT = "AAAAAAAAAAAAAAAAAAAAAA";

authApp.post("/access/password", async (c) => {
  const env = c.env;
  const body = await readBody(c);
  const slug = body.slug ?? "";
  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  const site = await getSite(env, slug);
  const ret = site ? resolveReturn(env, slug, body.return, site.extra_hosts) : "";
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  const bad = (msg = "That email or password is not right.", status = 401) =>
    wantsJson ? c.json({ ok: false }, status as 401) : site ? gatePage(env, site, ret, msg, status) : notFoundPage();

  const within =
    (await hit(env.DB, `pw:email:${slug}:${email}`, 10, 900)) && (await hit(env.DB, `pw:ip:${clientIp(c.req.raw)}`, 30, 900)) && email.length <= 254 && password.length <= 200;
  if (!within) return bad("Too many attempts. Wait a few minutes and try again.", 429);
  if (!site) return bad();

  const row = await env.DB.prepare("SELECT password_hash, password_salt FROM sites WHERE slug = ?").bind(slug).first<{ password_hash: string | null; password_salt: string | null }>();
  // Always hash, so a missing password or a wrong email costs the same time as a wrong password.
  const got = await hashPassword(password, row?.password_salt ?? DUMMY_SALT);
  const good = !!row?.password_hash && timingSafeEqual(got, row.password_hash);
  if (!good || !canAccess(site, email, "password")) return bad();

  const to = await siteHandoffUrl(env, site, email, "password", ret);
  return wantsJson ? c.json({ ok: true, handoff: to }) : new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
});

// ------------------------------------------------------------ verify page

// GET never consumes the token (mail scanners prefetch links); the button POSTs it.
authApp.get("/verify", (c) => {
  const token = c.req.query("token") ?? "";
  return page(
    "Continue",
    `<h1>Continue to sign in</h1><p>Confirm to finish signing in.</p><form method="post" action="/verify"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit">Continue</button></form><small>If you did not ask for this, close this page.</small>`,
    200,
    false,
  );
});

authApp.post("/verify", async (c) => {
  const env = c.env;
  const bad = () => page("Link expired", `<h1>This link is invalid or has expired</h1>${notice(`Sign-in links work once and expire in ${LINK_TTL_SEC / 60} minutes.`)}<p>Go back to the page and request a new one.</p>`, 400, false);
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
