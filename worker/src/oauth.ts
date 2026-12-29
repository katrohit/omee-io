/**
 * Google sign-in on the central auth host (docs/architecture.md, "Sign-in"): one redirect URI for every purpose
 * (site gate, owner login, CLI device login). State, nonce, PKCE and a browser binding cookie are all
 * verified; the return target is read only from the stored state, never from the callback query.
 */
import type { Hono } from "hono";
import { ensureUser, accountHandoffUrl, siteHandoffUrl } from "./account";
import { authOrigin, googleEnabled, hosts, mockEnabled, nowSec, rootOrigin } from "./config";
import { pkceChallenge, randomToken, sha256Hex, normalizeUserCode, timingSafeEqual } from "./crypto";
import { escapeHtml } from "./email";
import { getProvider, MockProvider, redirectUri } from "./provider";
import { resolveAccountReturn, resolveReturn } from "./redirects";
import { clientIp, hit } from "./ratelimit";
import { EMAIL_RE } from "./services";
import { canAccess, getSite, readCookie } from "./site";
import type { Env } from "./types";
import { errorPage, notFoundPage, page, readBody } from "./ui";

const STATE_TTL_SEC = 600;
const BINDING_COOKIE = "omee_oauth";

function bindingCookie(env: Env, value: string, maxAge: number): string {
  const secure = hosts(env).local ? "" : "; Secure";
  return `${BINDING_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/oauth; Max-Age=${maxAge}${secure}`;
}

interface StateRow {
  binding_hash: string;
  code_verifier: string;
  nonce: string;
  purpose: "site" | "account" | "cli";
  slug: string | null;
  return_url: string | null;
  next_path: string | null;
  device_code_hash: string | null;
  expires_at: number;
  used_at: number | null;
}

/** Where a flow began, for the "Sign-in was cancelled" and "try another account" links. */
function startPath(env: Env, row: Pick<StateRow, "purpose" | "slug" | "return_url" | "next_path" | "device_code_hash">, userCode?: string): string | null {
  if (row.purpose === "site" && row.slug) return `${authOrigin(env)}/access?slug=${encodeURIComponent(row.slug)}&return=${encodeURIComponent(row.return_url ?? "")}`;
  if (row.purpose === "account") return `${rootOrigin(env)}/login?next=${encodeURIComponent(row.next_path ?? "/sites")}`;
  if (row.purpose === "cli" && userCode) return `${authOrigin(env)}/device?code=${encodeURIComponent(userCode)}`;
  return null;
}

export function registerOAuth(app: Hono<{ Bindings: Env }>): void {
  // ------------------------------------------------------------- start
  app.get("/oauth/google/start", async (c) => {
    const env = c.env;
    const provider = getProvider(env);
    if (!googleEnabled(env) || !provider) return notFoundPage();
    const q = c.req.query();
    const purpose = q.purpose;

    let slug: string | null = null;
    let returnUrl: string | null = null;
    let nextPath: string | null = null;
    let deviceHash: string | null = null;
    if (purpose === "site") {
      const site = await getSite(env, q.slug ?? "");
      if (!site || !site.auth_methods.includes("google")) return notFoundPage();
      slug = site.slug;
      returnUrl = resolveReturn(env, site.slug, q.return, site.extra_hosts);
    } else if (purpose === "account") {
      nextPath = resolveAccountReturn(q.next);
    } else if (purpose === "cli") {
      const row = await env.DB
        .prepare("SELECT device_code_hash FROM cli_devices WHERE user_code = ? AND expires_at > ? AND consumed_at IS NULL AND email IS NULL")
        .bind(normalizeUserCode(q.device ?? ""), nowSec())
        .first<{ device_code_hash: string }>();
      if (!row) return errorPage("This code is not valid or has expired");
      deviceHash = row.device_code_hash;
    } else {
      return notFoundPage();
    }

    const state = randomToken(32);
    const nonce = randomToken(24);
    const verifier = randomToken(48); // 64 chars, inside PKCE's 43..128
    const binding = randomToken(24);
    await env.DB
      .prepare(
        "INSERT INTO oauth_states (state_hash, binding_hash, code_verifier, nonce, purpose, slug, return_url, next_path, device_code_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(await sha256Hex(state), await sha256Hex(binding), verifier, nonce, purpose, slug, returnUrl, nextPath, deviceHash, nowSec() + STATE_TTL_SEC)
      .run();
    // Opportunistic cleanup of old states.
    if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM oauth_states WHERE expires_at < ?").bind(nowSec() - 3600).run();

    return new Response(null, {
      status: 302,
      headers: {
        location: provider.authUrl(state, nonce, await pkceChallenge(verifier)),
        "set-cookie": bindingCookie(env, binding, STATE_TTL_SEC),
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    });
  });

  // ---------------------------------------------------------- callback
  app.get("/oauth/google/callback", async (c) => {
    const env = c.env;
    const provider = getProvider(env);
    if (!googleEnabled(env) || !provider) return notFoundPage();
    const clear = { "set-cookie": bindingCookie(env, "", 0) };
    const withClear = (r: Response): Response => {
      r.headers.set("set-cookie", clear["set-cookie"]);
      return r;
    };
    const generic = () => withClear(errorPage());

    if (!(await hit(env.DB, `oauth:cb:${clientIp(c.req.raw)}`, 30, 3600))) return generic();

    const state = c.req.query("state") ?? "";
    const stateHash = state && state.length <= 200 ? await sha256Hex(state) : "";
    const binding = readCookie(c.req.raw, BINDING_COOKIE) ?? "";
    const load = (): Promise<StateRow | null> =>
      env.DB.prepare("SELECT * FROM oauth_states WHERE state_hash = ?").bind(stateHash).first<StateRow>();

    // The user cancelled or Google refused.
    if (c.req.query("error")) {
      const row = stateHash ? await load() : null;
      const back = row && binding && timingSafeEqual(await sha256Hex(binding), row.binding_hash) ? startPath(env, row) : null;
      return withClear(
        page("Sign-in was cancelled", `<h1>Sign-in was cancelled</h1>${back ? `<p><a href="${escapeHtml(back)}">Go back</a></p>` : "<p>Go back to the page you came from to try again.</p>"}`, 400),
      );
    }

    const code = c.req.query("code") ?? "";
    if (!stateHash || !code || code.length > 2000 || !binding) return generic();
    const row = await load();
    const now = nowSec();
    if (!row || row.used_at !== null || row.expires_at <= now) return generic();
    if (!timingSafeEqual(await sha256Hex(binding), row.binding_hash)) return generic();
    // Atomic single use.
    const used = await env.DB.prepare("UPDATE oauth_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL").bind(now, stateHash).run();
    if (used.meta.changes !== 1) return generic();

    let email: string;
    try {
      const id = await provider.exchange(code, row.code_verifier, row.nonce);
      if (!id.emailVerified) return generic();
      email = id.email.trim().toLowerCase();
    } catch {
      return generic();
    }
    if (!EMAIL_RE.test(email) || email.length > 254) return generic();

    if (row.purpose === "site") {
      const site = row.slug ? await getSite(env, row.slug) : null;
      if (!site) return generic();
      const startUrl = startPath(env, row)!;
      if (!canAccess(site, email, "google")) {
        // Showing the signed-in user their own address reveals nothing about the allowlist. Creates no rows.
        const again = `${authOrigin(env)}/oauth/google/start?purpose=site&slug=${encodeURIComponent(site.slug)}&return=${encodeURIComponent(row.return_url ?? "")}`;
        return withClear(
          page(
            "No access",
            `<h1>No access</h1><div class="gate-notice" role="alert"><p><span class="mono">${escapeHtml(email)}</span> doesn't have access to this site.</p></div><a class="gbtn" href="${escapeHtml(again)}">Try a different Google account</a><a class="gbtn ghost" href="${escapeHtml(startUrl)}">Use email link instead</a>`,
            403,
          ),
        );
      }
      const to = await siteHandoffUrl(env, site, email, "google", row.return_url);
      return withClear(new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } }));
    }

    if (row.purpose === "account") {
      await ensureUser(env, c.executionCtx, email);
      const to = await accountHandoffUrl(env, email, "google", row.next_path);
      return withClear(new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } }));
    }

    // cli
    const set = await env.DB
      .prepare("UPDATE cli_devices SET email = ? WHERE device_code_hash = ? AND email IS NULL AND consumed_at IS NULL AND expires_at > ?")
      .bind(email, row.device_code_hash, now)
      .run();
    if (set.meta.changes !== 1) return withClear(errorPage("This code has expired"));
    return withClear(page("Signed in", "<h1>You can return to your terminal.</h1><p>The command line will finish signing in on its own.</p>"));
  });

  // -------------------------------------------------------------- mock
  // Same paths exist in production but answer 404: mockEnabled() requires a localhost ROOT_DOMAIN.
  app.get("/oauth/mock/authorize", (c) => {
    if (!mockEnabled(c.env)) return notFoundPage();
    const q = c.req.query();
    const hidden = ["state", "nonce", "challenge"].map((k) => `<input type="hidden" name="${k}" value="${escapeHtml(q[k] ?? "")}">`).join("");
    return page(
      "Mock Google sign-in",
      `<h1>Mock Google sign-in</h1><p><small>Local development only.</small></p><form method="post" action="/oauth/mock/authorize">${hidden}<label for="me">Email address</label><input id="me" type="email" name="email" placeholder="you@example.com" required><label for="mv"><input id="mv" type="checkbox" name="verified" value="1" checked style="display:inline;width:auto;height:auto"> Verified</label><button type="submit">Continue</button></form>`,
    );
  });

  app.post("/oauth/mock/authorize", async (c) => {
    if (!mockEnabled(c.env)) return notFoundPage();
    const b = await readBody(c);
    const email = (b.email ?? "").trim().toLowerCase();
    if (!b.state || !b.nonce || !b.challenge || !email) return errorPage();
    const code = await MockProvider.issueCode(c.env, { email, verified: b.verified === "1" || b.verified === "true", nonce: b.nonce, challenge: b.challenge });
    const back = new URL(redirectUri(c.env));
    back.searchParams.set("code", code);
    back.searchParams.set("state", b.state);
    return new Response(null, { status: 302, headers: { location: back.toString(), "cache-control": "no-store" } });
  });
}
