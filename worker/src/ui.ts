/** Small server-rendered pages for the central auth host (gate, verify, device, mock provider). */
import { escapeHtml } from "./email";

export const SECURITY_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const STYLE = `body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:15vh auto;padding:0 1rem;color:#111}input,button,.btn{font:inherit;padding:.6rem .8rem;width:100%;box-sizing:border-box;margin:.35rem 0}button,.btn{background:#111;color:#fff;border:0;border-radius:6px;cursor:pointer;display:block;text-align:center;text-decoration:none}.btn.alt{background:#fff;color:#111;border:1px solid #bbb}input{border:1px solid #bbb;border-radius:6px}small{color:#666}.or{display:flex;align-items:center;gap:.75rem;color:#666;margin:.75rem 0}.or:before,.or:after{content:"";flex:1;border-top:1px solid #ddd}.code{font:600 1.6rem ui-monospace,Menlo,monospace;letter-spacing:.15em;text-align:center;margin:1rem 0}`;

/**
 * `formAction` false drops form-action 'self': the verify page's POST redirects to a site host,
 * which `form-action 'self'` would block.
 */
export function page(title: string, body: string, status = 200, formAction = true): Response {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; ${formAction ? "form-action 'self'; " : ""}frame-ancestors 'none'; base-uri 'none'`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
  return new Response(html, { status, headers: { ...SECURITY_HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": csp } });
}

export const notFoundPage = (): Response => page("Page not found", "<h1>Page not found</h1>", 404);

export const checkEmailPage = (): Response =>
  page("Check your email", "<h1>Check your email</h1><p>If that address can open this page, a sign-in link is on its way. It expires in 15 minutes.</p>");

export const errorPage = (msg = "Sign-in did not complete"): Response =>
  page("Sign-in failed", `<h1>${escapeHtml(msg)}</h1><p>Go back to the page you came from and try again.</p>`, 400);

export interface SigninOptions {
  /** URL of the "Continue with Google" start route; null hides the button. */
  googleHref: string | null;
  /** Email form; null hides it. */
  form: { action: string; hidden: Record<string, string>; button?: string } | null;
}

/** Google button, an "or" divider, and the email form: the same two options on every sign-in page. */
export function signinOptions(o: SigninOptions): string {
  const google = o.googleHref ? `<a class="btn alt" href="${escapeHtml(o.googleHref)}">Continue with Google</a>` : "";
  const divider = o.googleHref && o.form ? `<div class="or">or</div>` : "";
  const form = o.form
    ? `<form method="post" action="${escapeHtml(o.form.action)}">${Object.entries(o.form.hidden)
        .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}">`)
        .join("")}<input type="email" name="email" placeholder="you@example.com" autocomplete="email" required><button type="submit">${escapeHtml(o.form.button ?? "Email me a link")}</button></form>`
    : "";
  return google + divider + form;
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
