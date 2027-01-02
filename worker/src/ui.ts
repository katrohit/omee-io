/** Small server-rendered pages for the central auth host (gate, verify, device, mock provider). One card, one stylesheet (assets.ts). */
import { AUTH_CSS, TOKENS_CSS } from "./assets";
import { LINK_TTL_SEC, OTP_TTL_SEC } from "./config";
import { escapeHtml } from "./email";

export const SECURITY_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const STYLE = `${TOKENS_CSS}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 var(--sans);color:var(--fg);background:var(--bg);-webkit-font-smoothing:antialiased}a{color:inherit}
${AUTH_CSS}`;

const MAIL_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>`;

const minutes = (sec: number): number => sec / 60;

/** The centered card every sign-in page sits in: omee mark, then `body`. `brandHref` makes the mark a link (root host only); `foot` is extra HTML under the card. */
export function gateCard(body: string, o: { brandHref?: string; foot?: string; center?: boolean } = {}): string {
  const brand = `${o.brandHref ? `<a class="gate-brand" href="${escapeHtml(o.brandHref)}">` : `<span class="gate-brand">`}<span class="gate-logo" aria-hidden="true">o</span>omee${o.brandHref ? "</a>" : "</span>"}`;
  return `<main class="gate"><div class="gate-card${o.center ? " gate-center" : ""}">${brand}${body}</div>${o.foot ?? ""}</main>`;
}

/** A calm amber notice; announced to screen readers. */
export const notice = (text: string): string => `<div class="gate-notice" role="alert"><p>${escapeHtml(text)}</p></div>`;

export const trustLine = (text: string): string => `<p class="gate-trust">${escapeHtml(text)}</p>`;

/**
 * `formAction` false drops form-action 'self': the verify page's POST redirects to a site host,
 * which `form-action 'self'` would block.
 */
export function page(title: string, body: string, status = 200, formAction = true, center = false): Response {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; ${formAction ? "form-action 'self'; " : ""}frame-ancestors 'none'; base-uri 'none'`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${gateCard(body, { center })}</body></html>`;
  return new Response(html, { status, headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": csp } });
}

export const notFoundPage = (): Response => page("Page not found", "<h1>Page not found</h1>", 404);

export const hiddenInputs = (hidden: Record<string, string>): string =>
  Object.entries(hidden)
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
    .join("");

const emailField = (id: string): string =>
  `<label for="${id}">Email address</label><input id="${id}" type="email" name="email" placeholder="you@example.com" autocomplete="email" required>`;

export interface CheckEmailOptions {
  /** The address typed, shown back (escaped). */
  email?: string;
  /** A same-origin POST that asks again, with the hidden fields it needs (including `email`). */
  resend?: { action: string; hidden: Record<string, string> };
  /** Where "Use a different email" goes (a GET that renders the request form). */
  back?: string;
}

/** The "check your inbox" markup for a sent link. Same text whether or not the address may enter. */
export function checkEmailBody(o: CheckEmailOptions = {}): string {
  const who = o.email ? `If <span class="mono">${escapeHtml(o.email)}</span> can open this page` : "If that address can open this page";
  const resend = o.resend ? `<form method="post" action="${escapeHtml(o.resend.action)}">${hiddenInputs(o.resend.hidden)}<button class="ghost" type="submit">Resend link</button></form>` : "";
  const back = o.back ? `<p class="gate-sub"><a class="gate-link" href="${escapeHtml(o.back)}">Use a different email</a></p>` : "";
  return `<div class="gate-mail">${MAIL_ICON}</div><h1>Check your inbox</h1><p>${who}, a sign-in link is on its way. It expires in ${minutes(LINK_TTL_SEC)} minutes and works once.</p>${resend}${back}`;
}

/** Resend and use-different-email only when the caller can really offer them. */
export const checkEmailPage = (o: CheckEmailOptions = {}): Response => page("Check your email", checkEmailBody(o), 200, true, true);

export const errorPage = (msg = "Sign-in did not complete"): Response =>
  page("Sign-in failed", `<h1>${escapeHtml(msg)}</h1><p>Go back to the page you came from and try again.</p>`, 400);

export interface SigninOptions {
  /** URL of the "Continue with Google" start route; null hides the button. */
  googleHref: string | null;
  /** Email form; null hides it. */
  form: { action: string; hidden: Record<string, string>; button?: string } | null;
}

const googleBtn = (href: string): string => `<a class="gbtn ghost" href="${escapeHtml(href)}">Continue with Google</a>`;
const orDivider = `<div class="gate-or" aria-hidden="true">or</div>`;

/** Google button, an "or" divider, and the email form: the same two options on every sign-in page. */
export function signinOptions(o: SigninOptions): string {
  const google = o.googleHref ? googleBtn(o.googleHref) : "";
  const divider = o.googleHref && o.form ? orDivider : "";
  const form = o.form
    ? `<form method="post" action="${escapeHtml(o.form.action)}">${hiddenInputs(o.form.hidden)}${emailField("email")}<button type="submit">${escapeHtml(o.form.button ?? "Email me a link")}</button></form>`
    : "";
  return google + divider + form;
}

export interface SiteSigninOptions {
  googleHref: string | null;
  /** Hidden fields every form carries (slug, return). */
  hidden: Record<string, string>;
  magic: boolean;
  otp: boolean;
  password: boolean;
  /** Where the site's owner signs in. Shown beside the password form, which never accepts the owner's address. */
  ownerHref: string;
  /** Shown above the options, e.g. after a failed password. */
  error?: string;
}

/** Every sign-in option a site allows, one block each, separated by "or". One email box serves link and code. */
export function siteSigninOptions(o: SiteSigninOptions): string {
  const blocks: string[] = [];
  if (o.googleHref) blocks.push(googleBtn(o.googleHref));
  if (o.magic || o.otp) {
    const buttons = [
      o.magic ? `<button type="submit" formaction="/access">Email me a link</button>` : "",
      o.otp ? `<button type="submit" formaction="/access/code"${o.magic ? ' class="ghost"' : ""}>Email me a code</button>` : "",
    ].join("");
    blocks.push(`<form method="post" action="${o.magic ? "/access" : "/access/code"}">${hiddenInputs(o.hidden)}${emailField("email-link")}${buttons}</form>`);
  }
  if (o.password) {
    blocks.push(
      `<form method="post" action="/access/password">${hiddenInputs(o.hidden)}${emailField("email-pw")}<label for="pw">Password</label><input id="pw" type="password" name="password" autocomplete="current-password" required maxlength="200"><button type="submit"${blocks.length ? ' class="ghost"' : ""}>Sign in with password</button></form>`,
    );
  }
  const err = o.error ? notice(o.error) : "";
  const trust = [o.magic ? `Sign-in links expire in ${minutes(LINK_TTL_SEC)} minutes and work once.` : "", o.otp ? `Codes expire in ${minutes(OTP_TTL_SEC)} minutes.` : ""].filter(Boolean).join(" ");
  const owner = o.password ? `<p class="gate-sub">Is this your site? <a class="gate-link" href="${escapeHtml(o.ownerHref)}">Sign in from the dashboard</a></p>` : "";
  return err + blocks.join(orDivider) + owner + (trust ? trustLine(trust) : "");
}

/** The "enter your code" step after an emailed code was requested. Identical whether or not the address is allowed. */
export function codeEntryPage(o: { slug: string; email: string; ret: string; error?: string; status?: number }): Response {
  const err = o.error ? notice(o.error) : "";
  const back = `/access?slug=${encodeURIComponent(o.slug)}${o.ret ? `&return=${encodeURIComponent(o.ret)}` : ""}`;
  const hidden = hiddenInputs({ slug: o.slug, email: o.email, return: o.ret });
  return page(
    "Enter your code",
    `<h1>Check your inbox</h1><p>If <span class="mono">${escapeHtml(o.email)}</span> can open this page, a 6-digit code is on its way. It expires in ${minutes(OTP_TTL_SEC)} minutes.</p>${err}<form method="post" action="/access/code/verify">${hidden}<label for="code">6-digit code</label><input class="codein" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="123456" required autofocus><button type="submit">Sign in</button></form><form method="post" action="/access/code">${hidden}<button class="ghost" type="submit">Email me a new code</button></form><p class="gate-sub"><a class="gate-link" href="${escapeHtml(back)}">Use a different email</a></p>`,
    o.status ?? 200,
    false, // a right code redirects to the site host, which form-action 'self' would block
  );
}

export async function readBody(c: { req: { header(n: string): string | undefined; raw: Request } }): Promise<Record<string, string>> {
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
