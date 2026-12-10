/**
 * Owner dashboard on ROOT_DOMAIN (SPEC-2 §9). Plain server-rendered pages.
 * Every POST needs the dashboard's own Origin AND a form token bound to session and path (§12).
 * Every page is escaped by default and carries a strict CSP with no inline script or style.
 */
import {
  accountSession,
  clearAccountCookie,
  createAccountSession,
  csrfOk,
  csrfToken,
  ensureUser,
  ownerSiteHandoffUrl,
  readAccountHandoff,
  revokeAllSessions,
  revokeSession,
  type AccountSession,
} from "./account";
import { issueLink, linkLimitsOk, respondWithLink } from "./auth";
import { RESERVED_SLUGS, authOrigin, googleEnabled, hosts, siteUrl } from "./config";
import { serveAsset } from "./assets";
import { adminBody, isAdmin } from "./admin";
import { appDb } from "./data-routes";
import type { CallCtx, DocRecord } from "./app-do";
import { escapeHtml } from "./email";
import { resolveAccountReturn } from "./redirects";
import type { Result } from "./result";
import { ID_RE } from "./rules";
import { claimSite, siteByClaimToken, createKey, deleteSite, EMAIL_RE, createSite, listKeys, publishHtml, restoreVersion, revokeKey, setAccess, setBadge, starterPage } from "./services";
import { getSite, policyOf, type AuthMethod, type Site } from "./site";
import type { Env } from "./types";
import { signinOptions } from "./ui";

export const CSP = "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const esc = escapeHtml;
const COL_RE = /^[a-z][a-z0-9_]{0,63}$/;
const PAGE_SIZE = 50;

/** Paths on the root host that stay public and keep being served by the home page module. */
const HOME_PATHS = new Set(["/index.html", "/terms", "/privacy", "/abuse", "/example", "/llms.txt", "/omee.mjs", "/install.sh", "/.well-known/security.txt"]);

interface Ctx {
  env: Env;
  req: Request;
  ctx: { waitUntil(p: Promise<unknown>): void };
  url: URL;
  session: AccountSession | null;
  /** Slug of the site being viewed, for the sidebar highlight. */
  cur?: string;
}

// ---------------------------------------------------------------- responses

function respond(body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": CSP,
      "cache-control": "no-store",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

const redirect = (to: string, status = 302, extra: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", ...extra } });

const when = (sec: number | null | undefined): string => (sec ? `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : "never");
const whenMs = (ms: number): string => when(Math.floor(ms / 1000));

type Nav = "sites" | "keys" | "connect" | "admin" | null;

const SIDE_SITES = 25;
const SIDE_KEYS = 8;

/** The left rail: collapsible Sites and API keys groups (native <details>, so they work without script). */
async function sidebar(c: Ctx, nav: Nav): Promise<string> {
  const s = c.session!;
  const [sites, keys] = await Promise.all([
    c.env.DB.prepare("SELECT slug, mode FROM sites WHERE owner_email = ? ORDER BY created_at DESC, slug").bind(s.email).all<{ slug: string; mode: string }>(),
    listKeys(c.env, s.email),
  ]);
  const active = keys.filter((k) => k.status === "active");
  const siteItems = sites.results
    .slice(0, SIDE_SITES)
    .map((x) => `<li><a href="/sites/${encodeURIComponent(x.slug)}"${x.slug === c.cur ? ' aria-current="page"' : ""}><span class="dot${x.mode === "restricted" ? " lock" : ""}" title="${esc(x.mode)}"></span><span class="n">${esc(x.slug)}</span></a></li>`)
    .join("");
  const siteMore = sites.results.length > SIDE_SITES ? `<a class="more" href="/sites">All ${sites.results.length} sites</a>` : "";
  const keyItems = active
    .slice(0, SIDE_KEYS)
    .map((k) => `<li><a href="/keys"><span class="n">${esc(k.label)}</span></a></li>`)
    .join("");
  const sitesOpen = nav === "sites" || nav === null;
  return `<aside class="side" id="sidebar" aria-label="Dashboard"><a class="brand" href="/sites"><span class="logo" aria-hidden="true">o</span>omee</a><nav aria-label="Main">
<details data-k="sites"${sitesOpen ? " open" : ""}><summary${nav === "sites" && !c.cur ? ' class="on"' : ""}><a href="/sites">Sites</a><span class="count">${sites.results.length}</span></summary><ul>${siteItems || '<li><span class="mut n">No sites yet</span></li>'}</ul>${siteMore}</details>
<details data-k="keys"${nav === "keys" ? " open" : ""}><summary${nav === "keys" ? ' class="on"' : ""}><a href="/keys"${nav === "keys" ? ' aria-current="page"' : ""}>API keys</a><span class="count">${active.length}</span></summary><ul>${keyItems || '<li><span class="mut n">No active keys</span></li>'}</ul><a class="more" href="/keys">Manage keys</a></details>
<a class="navlink${nav === "connect" ? " on" : ""}" href="/connect"${nav === "connect" ? ' aria-current="page"' : ""}>Connect an agent</a>${isAdmin(c.env, s.email) ? `<a class="navlink${nav === "admin" ? " on" : ""}" href="/admin"${nav === "admin" ? ' aria-current="page"' : ""}>Admin</a>` : ""}
</nav><div class="me"><span>${esc(s.email)}</span>${await form(c, "/logout", '<button class="alt sm" type="submit">Sign out</button>', "inline")}</div></aside>`;
}

async function layout(c: Ctx, title: string, body: string, nav: Nav = null): Promise<string> {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · omee</title><link rel="stylesheet" href="/assets/app.css"></head>`;
  const brand = (href: string): string => `<a class="brand" href="${href}"><span class="logo" aria-hidden="true">o</span>omee</a>`;
  if (!c.session) return `${head}<body><header class="bar">${brand("/")}</header><main>${body}</main><script src="/assets/app.js"></script></body></html>`;
  return `${head}<body><input type="checkbox" id="nav-toggle" class="nav-toggle sr" aria-label="Show menu"><div class="shell">${await sidebar(c, nav)}<label class="scrim" for="nav-toggle"></label><div class="content"><header class="bar"><label class="burger" for="nav-toggle" aria-hidden="true">&#9776;</label>${brand("/sites")}</header><main>${body}</main></div></div><script src="/assets/app.js"></script></body></html>`;
}

/** A POST form with the CSRF token for `path` (the decoded logical path the form posts to). */
async function form(c: Ctx, path: string, inner: string, cls = ""): Promise<string> {
  const token = c.session ? await csrfToken(c.session, path) : "";
  const action = path
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `<form method="post" action="${esc(action)}"${cls ? ` class="${cls}"` : ""}>${c.session ? `<input type="hidden" name="csrf" value="${esc(token)}">` : ""}${inner}</form>`;
}

const msg = (text: string | null | undefined, kind: "err" | "ok" = "err"): string => (text ? `<p class="msg ${kind}" role="${kind === "err" ? "alert" : "status"}">${esc(text)}</p>` : "");

async function page(c: Ctx, title: string, body: string, status = 200, nav: Nav = null): Promise<Response> {
  return respond(await layout(c, title, body, nav), status);
}

/** Unknown and not-yours are the same page. */
const notFound = (c: Ctx): Promise<Response> => page(c, "Not found", "<h1>Not found</h1><p>That page does not exist.</p>", 404);
const forbidden = (c: Ctx): Promise<Response> => page(c, "Forbidden", "<h1>Request rejected</h1><p>Reload the page and try again.</p>", 403);

const failStatus = (code: string): number => (code === "quota_exceeded" ? 403 : code === "rate_limited" ? 429 : code === "conflict" || code === "version_mismatch" ? 409 : code === "not_found" ? 404 : code === "too_large" ? 413 : 400);

// ------------------------------------------------------------------- forms

interface Form {
  get(n: string): string | null;
  all(n: string): string[];
  has(n: string): boolean;
}

async function readForm(req: Request): Promise<Form> {
  let fd: FormData | null = null;
  try {
    fd = await req.formData();
  } catch {
    fd = null;
  }
  const strs = (n: string): string[] => (fd ? fd.getAll(n).filter((v): v is string => typeof v === "string") : []);
  return { get: (n) => strs(n)[0] ?? null, all: strs, has: (n) => strs(n).length > 0 };
}

const lines = (s: string | null): string[] => (s ?? "").split(/[\r\n,]+/).map((x) => x.trim()).filter(Boolean);

/** Origin + form token. Returns the parsed form, or null when the request must be rejected (403). */
async function guardedForm(c: Ctx, path: string): Promise<Form | null> {
  if (!c.session) return null;
  const f = await readForm(c.req);
  return (await csrfOk(c.env, c.req, c.session, path, f.get("csrf"))) ? f : null;
}

// --------------------------------------------------------------- site access

/** Load the site and require the signed-in account to own it. Unknown and not-yours both give null. */
async function owned(c: Ctx, slug: string): Promise<Site | null> {
  const site = await getSite(c.env, slug);
  if (site && c.session && site.owner_email === c.session.email) {
    c.cur = site.slug;
    return site;
  }
  return null;
}

const ownerCx = (site: Site): CallCtx => ({ principal: { email: site.owner_email, level: "owner", admin: true }, policy: policyOf(site), actor: "dashboard:owner" });

const TABS: [string, string][] = [
  ["", "Overview"],
  ["access", "Access"],
  ["data", "Data"],
  ["versions", "Versions"],
  ["settings", "Settings"],
];

function tabs(slug: string, active: string): string {
  const base = `/sites/${encodeURIComponent(slug)}`;
  return `<p class="crumb"><a href="/sites">Sites</a> / ${esc(slug)}</p><div class="head"><h1>${esc(slug)}</h1><div class="row"><a class="btn alt sm" href="${base}/open">Open as owner</a></div></div><nav class="tabs" aria-label="Site sections">${TABS.map(([p, label]) => `<a href="${base}${p ? `/${p}` : ""}"${p === active ? ' class="on" aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
}

const copyRow = (value: string, inner?: string, label = "Copy"): string => `<div class="copyrow">${inner ?? `<code>${esc(value)}</code>`}<button class="alt sm" type="button" data-copy="${esc(value)}">${label}</button></div>`;

const sitePath = (slug: string, rest = ""): string => `/sites/${slug}${rest}`;

// ------------------------------------------------------------------ router

export async function handleDashboard(req: Request, env: Env, execCtx: { waitUntil(p: Promise<unknown>): void }): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const asset = serveAsset(path);
  if (asset) return asset;
  if (HOME_PATHS.has(path) || path.startsWith("/.well-known/")) return null; // public pages served by home.ts

  const session = await accountSession(req, env);
  const c: Ctx = { env, req, ctx: execCtx, url, session };
  let res: Response | null;
  try {
    res = await route(c);
  } catch (e) {
    console.log(`[dashboard] error: ${e instanceof Error ? e.message : "unknown"}`);
    res = await page(c, "Something went wrong", "<h1>Something went wrong</h1><p>Try again in a moment.</p>", 500);
  }
  if (res === null) return null;
  if (session?.refreshedCookie) res.headers.append("set-cookie", session.refreshedCookie);
  return res;
}

async function route(c: Ctx): Promise<Response | null> {
  const { req, url, session } = c;
  const path = url.pathname;
  const method = req.method;

  if (path === "/") return session ? redirect("/sites") : null; // signed out: the landing page
  if (path === "/login") return method === "POST" ? loginPost(c) : method === "GET" ? loginGet(c) : notFound(c);
  if (path === "/session" && method === "GET") return sessionGet(c);

  if (!session) return redirect(`/login?next=${encodeURIComponent(resolveAccountReturn(path + url.search))}`);

  let segs: string[];
  try {
    segs = path.split("/").slice(1).map(decodeURIComponent);
  } catch {
    return notFound(c);
  }
  if (segs.length && segs[segs.length - 1] === "") segs.pop();

  if (path === "/logout" && method === "POST") return logout(c, false);
  if (path === "/logout-all" && method === "POST") return logout(c, true);

  if (segs[0] === "claim" && segs.length === 2) return method === "GET" ? claimGet(c, segs[1]) : method === "POST" ? claimPost(c, segs[1]) : notFound(c);

  if (segs[0] === "admin") {
    if (method !== "GET" || !isAdmin(c.env, session.email)) return notFound(c);
    const r = await adminBody(c.env, segs.slice(1), url);
    return r ? page(c, r.title, r.body, 200, "admin") : notFound(c);
  }

  if (path === "/connect" && method === "GET") return page(c, "Connect an agent", `<div class="head"><h1>Connect an agent</h1></div>${connectCard(c, "Tell your agent")}`, 200, "connect");

  if (segs[0] === "keys") {
    if (segs.length === 1 && method === "GET") return keysGet(c);
    if (segs.length === 1 && method === "POST") return keysPost(c);
    if (segs.length === 3 && segs[2] === "revoke" && method === "POST") return keyRevoke(c, segs[1]);
    return notFound(c);
  }

  if (segs[0] === "sites") {
    if (segs.length === 1) return method === "GET" ? sitesGet(c) : method === "POST" ? sitesPost(c) : notFound(c);
    const slug = segs[1];
    const site = await owned(c, slug);
    if (!site) return notFound(c);
    const sub = segs[2] ?? "";
    if (segs.length === 2 && method === "GET") return overview(c, site, c.url.searchParams.has("published") ? "Published. Your site is live." : c.url.searchParams.has("claimed") ? "Claimed. This site is yours and no longer expires." : null, "ok");
    if (sub === "publish" && segs.length === 3 && method === "POST") return publishPost(c, site);
    if (sub === "open" && segs.length === 3 && method === "GET") return redirect(await ownerSiteHandoffUrl(c.env, site, site.owner_email));
    if (sub === "access" && segs.length === 3) return method === "GET" ? accessGet(c, site) : method === "POST" ? accessPost(c, site) : notFound(c);
    if (sub === "versions") {
      if (segs.length === 3 && method === "GET") return versionsGet(c, site);
      if (segs.length === 5 && segs[4] === "restore") return method === "GET" ? restoreConfirm(c, site, segs[3]) : method === "POST" ? restorePost(c, site, segs[3]) : notFound(c);
    }
    if (sub === "settings" && segs.length === 3 && method === "GET") return settingsGet(c, site);
    if (sub === "badge" && segs.length === 3 && method === "POST") return badgePost(c, site);
    if (sub === "delete" && segs.length === 3 && method === "POST") return deletePost(c, site);
    if (sub === "data") return dataRoute(c, site, segs.slice(3), method);
  }
  return notFound(c);
}

// ------------------------------------------------------------------- claim

const claimGone = (c: Ctx): Promise<Response> =>
  page(c, "Link expired", "<h1>This link has expired</h1><p>Anonymous sites are deleted 24 hours after they are published, and a claim link works once. Publish again to get a new one.</p>", 404);

async function claimGet(c: Ctx, token: string): Promise<Response> {
  const site = await siteByClaimToken(c.env, token);
  if (!site) return claimGone(c);
  const f = await form(c, `/claim/${token}`, `<button class="brand" type="submit">Claim this site</button>`);
  return page(c, "Claim site", `<h1>Claim ${esc(site.slug)}</h1><p>Sign-in matched <b>${esc(c.session!.email)}</b>. Claiming makes this site yours and keeps it permanently; otherwise it is deleted ${esc(when(site.expires_at))}.</p><p class="mut">Anonymous sites always show a small <b>Built with omee</b> badge. Once the site is yours you can hide it under Settings.</p><p><a href="${esc(siteUrl(c.env, site.slug))}" target="_blank" rel="noopener">Look at it first</a></p>${f}`, 200, "sites");
}

async function claimPost(c: Ctx, token: string): Promise<Response> {
  const f = await guardedForm(c, `/claim/${token}`);
  if (!f) return forbidden(c);
  const r = await claimSite(c.env, c.session!.email, token);
  if (!r.ok) {
    if (r.code === "not_found") return claimGone(c);
    return page(c, "Could not claim", `<h1>Could not claim this site</h1>${msg(r.message)}`, failStatus(r.code), "sites");
  }
  return redirect(`/sites/${encodeURIComponent(r.value.slug)}?claimed=1`, 303);
}

// ------------------------------------------------------------ login / session

async function loginGet(c: Ctx): Promise<Response> {
  const next = resolveAccountReturn(c.url.searchParams.get("next"));
  if (c.session) return redirect(next);
  return loginPage(c, next);
}

async function loginPage(c: Ctx, next: string, status = 200): Promise<Response> {
  const options = signinOptions({
    googleHref: googleEnabled(c.env) ? `${authOrigin(c.env)}/oauth/google/start?purpose=account&next=${encodeURIComponent(next)}` : null,
    form: { action: "/login", hidden: { next } },
  });
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · omee</title><link rel="stylesheet" href="/assets/app.css"></head><body><main class="narrow"><h1>Sign in to omee</h1><p class="mut">Manage your sites, access and API keys.</p>${options}</main><script src="/assets/app.js"></script></body></html>`;
  return respond(html, status);
}

async function loginPost(c: Ctx): Promise<Response> {
  const f = await readForm(c.req);
  const email = (f.get("email") ?? "").trim().toLowerCase();
  const next = resolveAccountReturn(f.get("next"));
  const limitsOk = await linkLimitsOk(c.env, c.req, email);
  const wrapped = {
    env: c.env,
    req: { raw: c.req, header: (n: string) => c.req.headers.get(n) ?? undefined },
    json: (b: unknown) => respond(JSON.stringify(b), 200, { "content-type": "application/json; charset=utf-8" }),
    executionCtx: c.ctx,
  };
  return respondWithLink(wrapped, async () => {
    if (!limitsOk || !EMAIL_RE.test(email)) return null;
    // Anyone with a verified email may sign in; the users row is created when the link is used.
    return issueLink(c.env, { purpose: "account", email, nextPath: next, label: "omee" });
  });
}

async function sessionGet(c: Ctx): Promise<Response> {
  const bad = () =>
    page(c, "Link expired", `<h1>This sign-in link is invalid or has expired</h1><p><a href="/login">Sign in again</a></p>`, 400);
  const t = c.url.searchParams.get("t");
  if (!t) return bad();
  const h = await readAccountHandoff(c.env, t);
  if (!h) return bad();
  await ensureUser(c.env, c.ctx, h.email);
  const cookie = await createAccountSession(c.env, h.email);
  return redirect(h.next, 302, { "set-cookie": cookie });
}

async function logout(c: Ctx, all: boolean): Promise<Response> {
  const path = all ? "/logout-all" : "/logout";
  const f = await guardedForm(c, path);
  if (!f || !c.session) return forbidden(c);
  if (all) await revokeAllSessions(c.env, c.session.email);
  else await revokeSession(c.env, c.session.sid);
  return redirect("/", 303, { "set-cookie": clearAccountCookie(c.env) });
}

// -------------------------------------------------------------------- sites

interface SiteRow {
  site: Site;
  published: number | null;
  docs: number;
}

async function sitesList(c: Ctx): Promise<SiteRow[]> {
  const rows = await c.env.DB
    .prepare("SELECT slug FROM sites WHERE owner_email = ? ORDER BY created_at DESC, slug")
    .bind(c.session!.email)
    .all<{ slug: string }>();
  const out: SiteRow[] = [];
  for (const r of rows.results) {
    const site = await getSite(c.env, r.slug);
    if (!site) continue;
    const v = site.current_version
      ? await c.env.DB.prepare("SELECT created_at FROM versions WHERE id = ?").bind(site.current_version).first<{ created_at: number }>()
      : null;
    let docs = 0;
    try {
      docs = (await appDb(c.env, site.slug).collections()).reduce((a, x) => a + x.count, 0);
    } catch {
      docs = 0;
    }
    out.push({ site, published: v?.created_at ?? null, docs });
  }
  return out;
}

/** The prompt, install line and docs link, shown on the empty sites state and at /connect (the landing page is not reachable once signed in). */
function connectCard(c: Ctx, heading: string): string {
  const h = hosts(c.env);
  const root = `${h.scheme}://${h.root}`;
  const prompt = `Read ${root}/llms.txt, then publish what you just made to omee and send me the link.`;
  return `<div class="card onboard"><h2>${heading}</h2><p class="mut">Tell your agent:</p>${copyRow(prompt, `<code>${esc(prompt)}</code>`, "Copy prompt")}<p class="mut">No agent handy? Install the CLI (needs Node 20+), then run <code>omee publish ./folder</code>:</p>${copyRow(`curl -fsSL ${root}/install.sh | sh`)}<p class="mut">Agents: full instructions are at <a href="/llms.txt">/llms.txt</a>.</p></div>`;
}

async function sitesPage(c: Ctx, message: string | null = null, status = 200, slugValue = ""): Promise<Response> {
  const rows = await sitesList(c);
  const cards = rows.length
    ? `<div class="cards">${rows
        .map(({ site, published, docs }) => {
          const allowed = site.allowed_emails.length + site.allowed_domains.length;
          const restricted = site.mode === "restricted";
          return `<a class="card site" href="${esc(sitePath(encodeURIComponent(site.slug)))}"><div class="t"><span>${esc(site.slug)}</span><span class="pill${restricted ? "" : " ok"}">${restricted ? "Restricted" : "Public"}</span></div><div class="m">${site.current_version ? `Published ${esc(when(published))}` : "Nothing published yet"}</div><div class="m">${docs} doc${docs === 1 ? "" : "s"}${restricted ? ` · ${allowed} allowed` : ""}</div></a>`;
        })
        .join("")}</div>`
    : connectCard(c, "Publish your first site");
  const totalDocs = rows.reduce((a, r) => a + r.docs, 0);
  const live = rows.filter((r) => r.site.current_version).length;
  const stats = rows.length
    ? `<div class="stats"><div class="stat"><div class="k">Sites</div><div class="v">${rows.length}</div></div><div class="stat"><div class="k">Published</div><div class="v">${live}</div></div><div class="stat"><div class="k">Documents</div><div class="v">${totalDocs}</div></div></div>`
    : "";
  const create = await form(
    c,
    "/sites",
    `<label for="slug">Name (optional)</label><input id="slug" type="text" name="slug" value="${esc(slugValue)}" placeholder="my-site" pattern="[a-z][a-z0-9-]{2,40}" autocomplete="off"><p class="mut">Lowercase letters, digits and dashes. Leave empty for a generated name.</p><button class="brand" type="submit">Create site</button>`,
  );
  return page(c, "Sites", `<div class="head"><h1>Sites</h1></div>${msg(message)}${stats}${cards}<div class="card" id="new"><h2>New site</h2>${create}</div>`, status, "sites");
}

const sitesGet = (c: Ctx): Promise<Response> => sitesPage(c);

async function sitesPost(c: Ctx): Promise<Response> {
  const f = await guardedForm(c, "/sites");
  if (!f) return forbidden(c);
  const slug = (f.get("slug") ?? "").trim();
  if (slug && RESERVED_SLUGS.has(slug)) return sitesPage(c, "That name is reserved.", 400, slug);
  const r = await createSite(c.env, c.session!.email, slug || undefined);
  if (!r.ok) return sitesPage(c, r.message, failStatus(r.code), slug);
  // Give the new site something real to show; the owner replaces it from the overview. Best effort: the site exists either way.
  const created = await getSite(c.env, r.value.slug);
  if (created) await publishHtml(c.env, created, starterPage(r.value.slug)).catch(() => null);
  return redirect(sitePath(encodeURIComponent(r.value.slug)), 303);
}

async function overview(c: Ctx, site: Site, message: string | null = null, kind: "err" | "ok" = "err", status = 200, draft = ""): Promise<Response> {
  const v = site.current_version
    ? await c.env.DB.prepare("SELECT manifest, created_at FROM versions WHERE id = ?").bind(site.current_version).first<{ manifest: string; created_at: number }>()
    : null;
  let files = 0;
  try {
    files = v ? (JSON.parse(v.manifest) as unknown[]).length : 0;
  } catch {
    files = 0;
  }
  const url = siteUrl(c.env, site.slug);
  const restricted = site.mode === "restricted";
  const stats = `<div class="stats"><div class="stat"><div class="k">Access</div><div class="v sm"><span class="pill${restricted ? "" : " ok"}">${restricted ? "Restricted" : "Public"}</span></div></div><div class="stat"><div class="k">Last published</div><div class="v sm">${site.current_version ? esc(when(v?.created_at)) : "never"}</div></div><div class="stat"><div class="k">Files</div><div class="v">${files}</div></div><div class="stat"><div class="k">omee badge</div><div class="v sm"><a href="${esc(sitePath(encodeURIComponent(site.slug), "/settings"))}#badge">${site.badge ? "Shown" : "Hidden"}</a></div></div></div>`;
  const paste = await form(
    c,
    sitePath(site.slug, "/publish"),
    `<label for="html">Page HTML</label><textarea id="html" name="html" class="json" spellcheck="false" placeholder="&lt;!doctype html&gt;&#10;&lt;h1&gt;Hello&lt;/h1&gt;" required>${esc(draft)}</textarea><p class="mut">This becomes the whole site, as <code>index.html</code>, and replaces what is live now. The previous version stays under Versions so you can restore it.</p><button class="brand" type="submit">Publish page</button>`,
  );
  const body = `${tabs(site.slug, "")}${msg(message, kind)}${stats}<div class="card"><h2>Site address</h2>${copyRow(url, `<a href="${esc(url)}">${esc(url)}</a>`)}${site.current_version ? `<p class="mut">Current version <code>${esc(site.current_version)}</code></p>` : '<p class="mut">Nothing published yet.</p>'}</div><div class="card"><h2>Publish a page</h2><p class="mut">Paste a single page of HTML to put it live. For several files, use a terminal or ask your agent.</p>${paste}</div><div class="card"><h2>Publish from a terminal</h2><p class="mut">From a terminal, or ask your agent:</p>${copyRow(`omee publish --slug ${site.slug}`)}</div>`;
  return page(c, site.slug, body, status, "sites");
}

async function publishPost(c: Ctx, site: Site): Promise<Response> {
  const f = await guardedForm(c, sitePath(site.slug, "/publish"));
  if (!f) return forbidden(c);
  const html = f.get("html") ?? "";
  const r = await publishHtml(c.env, site, html);
  if (!r.ok) return overview(c, site, r.message, "err", failStatus(r.code), html);
  return redirect(sitePath(encodeURIComponent(site.slug)) + "?published=1", 303);
}

// ------------------------------------------------------------------- access

/** The sign-in methods as the page words them, in display order. */
const METHOD_CHOICES: [AuthMethod, string][] = [
  ["magic", "Email link"],
  ["otp", "Email code"],
  ["password", "Password"],
  ["google", "Google"],
];

async function accessPage(c: Ctx, site: Site, message: string | null = null, kind: "err" | "ok" = "err", status = 200, draft?: { mode: string; emails: string; domains: string; methods: string[] }, methodsError: string | null = null, passwordError: string | null = null): Promise<Response> {
  const d = draft ?? { mode: site.mode, emails: site.allowed_emails.join("\n"), domains: site.allowed_domains.join("\n"), methods: site.auth_methods };
  const slugPath = sitePath(site.slug, "/access");
  const f = await form(
    c,
    slugPath,
    `<label for="mode">Who can open this site</label><select id="mode" name="mode"><option value="public"${d.mode === "public" ? " selected" : ""}>Public: anyone with the link</option><option value="restricted"${d.mode === "restricted" ? " selected" : ""}>Restricted: signed-in invitees only</option></select>
<label>Owner</label><p class="mut"><b>${esc(site.owner_email)}</b> always has access and cannot be removed.</p>
<label for="emails">Allowed emails (one per line)</label><textarea id="emails" name="emails" spellcheck="false">${esc(d.emails)}</textarea>
<label for="domains">Allowed domains (one per line)</label><textarea id="domains" name="domains" spellcheck="false">${esc(d.domains)}</textarea>
<label>Sign-in methods</label>${METHOD_CHOICES.map(([value, label]) => `<label class="chk"><input type="checkbox" name="methods" value="${value}"${d.methods.includes(value) ? " checked" : ""}>${label}</label>`).join("")}${msg(methodsError)}
<label for="password">Password${site.has_password ? " (leave blank to keep the current one)" : ""}</label><input id="password" type="password" name="password" autocomplete="new-password" maxlength="200" placeholder="${site.has_password ? "Unchanged" : "At least 8 characters"}"><p class="mut">Used only when Password is ticked. Everyone shares it, and they still need to be on the lists above. Changing it signs everyone out.</p>${msg(passwordError)}
<label class="chk"><input type="checkbox" name="notify" value="1">Send invite emails to newly added addresses</label>
<p class="mut">Saving signs everyone out of this site; they sign in again.</p><button type="submit">Save access</button>`,
  );
  return page(c, `${site.slug} access`, `${tabs(site.slug, "access")}${msg(message, kind)}<div class="card">${f}</div>`, status, "sites");
}

const accessGet = (c: Ctx, site: Site): Promise<Response> => accessPage(c, site, c.url.searchParams.has("saved") ? "Access saved." : null, "ok");

async function accessPost(c: Ctx, site: Site): Promise<Response> {
  const f = await guardedForm(c, sitePath(site.slug, "/access"));
  if (!f) return forbidden(c);
  const mode = f.get("mode") ?? "";
  const emails = lines(f.get("emails"));
  const domains = lines(f.get("domains"));
  const methods = f.all("methods");
  const password = f.get("password") ?? "";
  const draft = { mode, emails: emails.join("\n"), domains: domains.join("\n"), methods };
  if (!METHOD_CHOICES.some(([m]) => methods.includes(m))) {
    return accessPage(c, site, null, "err", 400, draft, "Choose at least one sign-in method: Email link, Email code, Password or Google.");
  }
  if (methods.includes("password")) {
    if (!password && !site.has_password) return accessPage(c, site, null, "err", 400, draft, null, "Type a password to turn on password sign-in.");
    if (password && (password.length < 8 || password.length > 200)) return accessPage(c, site, null, "err", 400, draft, null, "The password must be between 8 and 200 characters.");
  }
  const r = await setAccess(c.env, c.ctx, site, { mode, allowedEmails: emails, allowedDomains: domains, methods, password: password || undefined, notify: f.has("notify") });
  if (!r.ok) return accessPage(c, site, r.message, "err", failStatus(r.code), draft);
  return redirect(`${sitePath(encodeURIComponent(site.slug), "/access")}?saved=1`, 303);
}

// ----------------------------------------------------------------- versions

async function versionsGet(c: Ctx, site: Site): Promise<Response> {
  const rows = await c.env.DB
    .prepare("SELECT id, manifest, created_at FROM versions WHERE slug = ? AND finalized_at IS NOT NULL ORDER BY id DESC LIMIT 100")
    .bind(site.slug)
    .all<{ id: string; manifest: string; created_at: number }>();
  const count = (m: string): number => {
    try {
      return (JSON.parse(m) as unknown[]).length;
    } catch {
      return 0;
    }
  };
  const table = rows.results.length
    ? `<div class="scroll"><table class="stack"><thead><tr><th>Created</th><th>Files</th><th>Version</th><th></th></tr></thead><tbody>${rows.results
        .map((v) => {
          const live = v.id === site.current_version;
          return `<tr><td data-label="Created">${esc(when(v.created_at))}</td><td data-label="Files">${count(v.manifest)}</td><td data-label="Version"><code>${esc(v.id)}</code></td><td class="row">${live ? '<span class="pill ok">live</span>' : `<a class="btn alt sm" href="${esc(sitePath(encodeURIComponent(site.slug), `/versions/${encodeURIComponent(v.id)}/restore`))}">Restore</a>`}</td></tr>`;
        })
        .join("")}</tbody></table></div>`
    : '<div class="empty"><b>Nothing published yet</b>Publish from a terminal or ask your agent.</div>';
  return page(c, `${site.slug} versions`, `${tabs(site.slug, "versions")}${table}`, 200, "sites");
}

async function restoreConfirm(c: Ctx, site: Site, id: string, message: string | null = null, status = 200): Promise<Response> {
  const v = await c.env.DB.prepare("SELECT id, created_at FROM versions WHERE id = ? AND slug = ? AND finalized_at IS NOT NULL").bind(id, site.slug).first<{ id: string; created_at: number }>();
  if (!v) return notFound(c);
  const f = await form(c, sitePath(site.slug, `/versions/${id}/restore`), `<button type="submit">Restore this version</button> <a class="btn alt sm" href="${esc(sitePath(encodeURIComponent(site.slug), "/versions"))}">Cancel</a>`);
  return page(c, "Restore version", `${tabs(site.slug, "versions")}<h2>Restore this version?</h2>${msg(message)}<p>The site will go back to version <code>${esc(v.id)}</code> from ${esc(when(v.created_at))}. Documents are not changed.</p>${f}`, status, "sites");
}

async function restorePost(c: Ctx, site: Site, id: string): Promise<Response> {
  const f = await guardedForm(c, sitePath(site.slug, `/versions/${id}/restore`));
  if (!f) return forbidden(c);
  const r = await restoreVersion(c.env, site, id);
  if (!r.ok) return r.code === "not_found" ? notFound(c) : restoreConfirm(c, site, id, r.message, failStatus(r.code));
  return redirect(sitePath(encodeURIComponent(site.slug), "/versions"), 303);
}

// ----------------------------------------------------------------- settings

async function settingsPage(c: Ctx, site: Site, message: string | null = null, status = 200, badgeMessage: string | null = null): Promise<Response> {
  const rules = Object.keys(site.rules ?? {}).length ? JSON.stringify(site.rules, null, 2) : "{}";
  const del = await form(
    c,
    sitePath(site.slug, "/delete"),
    `<label for="slug">Type <code>${esc(site.slug)}</code> to confirm</label><input id="slug" type="text" name="slug" autocomplete="off" required><p class="mut">This removes the site, its files, versions and all its data. It cannot be undone.</p><button class="danger" type="submit">Delete site</button>`,
  );
  return page(
    c,
    `${site.slug} settings`,
    `${tabs(site.slug, "settings")}${await badgeCard(c, site, badgeMessage)}<div class="card"><h2>Data rules</h2><p class="mut">Read only here. Change them by editing <code>.omee/app.json</code> and publishing again.</p><pre>${esc(rules)}</pre></div><div class="card danger-zone"><h2>Delete site</h2>${msg(message)}${del}</div>`,
    status,
    "sites",
  );
}

/** Settings card: what the badge looks like, where it shows, and one button to flip it. */
async function badgeCard(c: Ctx, site: Site, message: string | null): Promise<string> {
  const on = site.badge;
  const demo = `<div class="badge-demo${on ? "" : " off"}" aria-hidden="true"><span class="cap">Your page</span><span class="omee-badge"><span class="o">o</span>Built with <b>omee</b></span></div>`;
  const toggle = await form(
    c,
    sitePath(site.slug, "/badge"),
    `<input type="hidden" name="badge" value="${on ? "off" : "on"}"><button class="${on ? "alt" : "brand"}" type="submit">${on ? "Hide the badge" : "Show the badge"}</button>`,
  );
  const state = on ? '<span class="pill ok">Shown</span>' : '<span class="pill">Hidden</span>';
  const words = on
    ? "A small <b>Built with omee</b> link sits in the bottom-right corner of every page on this site. It helps other people find omee. Hide it any time; the change is live on the next page load, no republish needed."
    : "The badge is hidden on every page of this site. Show it again to credit omee and help other people find it.";
  return `<div class="card" id="badge"><div class="head"><h2>omee badge</h2>${state}</div>${msg(message, "ok")}<p class="mut">${words}</p>${demo}${toggle}</div>`;
}

async function badgePost(c: Ctx, site: Site): Promise<Response> {
  const f = await guardedForm(c, sitePath(site.slug, "/badge"));
  if (!f) return forbidden(c);
  const want = f.get("badge");
  if (want !== "on" && want !== "off") return settingsPage(c, site, null, 400);
  const r = await setBadge(c.env, site, want === "on");
  if (!r.ok) return settingsPage(c, site, r.message, failStatus(r.code));
  return redirect(`${sitePath(encodeURIComponent(site.slug), "/settings")}?badge=${want}#badge`, 303);
}

const settingsGet = (c: Ctx, site: Site): Promise<Response> => {
  const b = c.url.searchParams.get("badge");
  return settingsPage(c, site, null, 200, b === "off" ? "Badge hidden on every page of this site." : b === "on" ? "Badge shown on every page of this site." : null);
};

async function deletePost(c: Ctx, site: Site): Promise<Response> {
  const f = await guardedForm(c, sitePath(site.slug, "/delete"));
  if (!f) return forbidden(c);
  if (f.get("slug") !== site.slug) return settingsPage(c, site, "The name you typed does not match. Nothing was deleted.", 400);
  await deleteSite(c.env, site);
  return redirect("/sites", 303);
}

// --------------------------------------------------------------------- data

async function dataRoute(c: Ctx, site: Site, rest: string[], method: string): Promise<Response> {
  const [col, id, action] = rest;
  if (rest.length === 0) return method === "GET" ? collectionsPage(c, site) : notFound(c);
  if (!COL_RE.test(col)) return notFound(c);
  if (rest.length === 1) return method === "GET" ? collectionPage(c, site, col) : method === "POST" ? documentCreate(c, site, col) : notFound(c);
  if (!ID_RE.test(id)) return notFound(c);
  if (rest.length === 2) return method === "GET" ? documentPage(c, site, col, id) : method === "POST" ? documentSave(c, site, col, id) : notFound(c);
  if (rest.length === 3 && action === "delete") return method === "GET" ? deleteConfirm(c, site, col, id) : method === "POST" ? documentDelete(c, site, col, id) : notFound(c);
  return notFound(c);
}

const dataPath = (site: Site, col?: string, id?: string, tail = ""): string => sitePath(site.slug, `/data${col ? `/${col}` : ""}${id ? `/${id}` : ""}${tail}`);
const dataHref = (site: Site, col?: string, id?: string, tail = ""): string => sitePath(encodeURIComponent(site.slug), `/data${col ? `/${encodeURIComponent(col)}` : ""}${id ? `/${encodeURIComponent(id)}` : ""}${tail}`);

async function collectionsPage(c: Ctx, site: Site): Promise<Response> {
  const cols = await appDb(c.env, site.slug).collections();
  const body = cols.length
    ? `<div class="scroll"><table class="stack"><thead><tr><th>Collection</th><th>Documents</th></tr></thead><tbody>${cols.map((x) => `<tr><td data-label="Collection"><a href="${esc(dataHref(site, x.col))}">${esc(x.col)}</a></td><td data-label="Documents">${x.count}</td></tr>`).join("")}</tbody></table></div>`
    : '<div class="empty"><b>No data yet</b>Documents appear here once the page (or you) writes some.</div>';
  return page(c, `${site.slug} data`, `${tabs(site.slug, "data")}${body}`, 200, "sites");
}

const preview = (data: unknown): string => {
  const s = JSON.stringify(data);
  return s.length > 90 ? `${s.slice(0, 90)}…` : s;
};

async function collectionPage(c: Ctx, site: Site, col: string, message: string | null = null, status = 200, draft?: { id: string; json: string }): Promise<Response> {
  const cursor = c.url.searchParams.get("cursor") ?? undefined;
  const r = (await appDb(c.env, site.slug).list(col, { orderBy: "updatedAt:desc", limit: PAGE_SIZE, cursor }, ownerCx(site))) as Result<{ records: DocRecord[]; nextCursor: string | null }>;
  if (!r.ok) return notFound(c);
  const recs = r.value.records;
  const table = recs.length
    ? `<div class="scroll"><table class="stack"><thead><tr><th>ID</th><th>Preview</th><th>Updated</th><th>Created by</th></tr></thead><tbody>${recs
        .map((d) => `<tr><td data-label="ID"><a href="${esc(dataHref(site, col, d.id))}">${esc(d.id)}</a></td><td data-label="Preview"><code>${esc(preview(d.data))}</code></td><td data-label="Updated">${esc(whenMs(d.updatedAt))}</td><td data-label="Created by">${esc(d.createdBy ?? "")}</td></tr>`)
        .join("")}</tbody></table></div>`
    : '<div class="empty"><b>No documents</b>This collection is empty.</div>';
  const more = r.value.nextCursor ? `<p><a class="btn alt sm" href="${esc(`${dataHref(site, col)}?cursor=${encodeURIComponent(r.value.nextCursor)}`)}">Next ${PAGE_SIZE}</a></p>` : "";
  const create = await form(
    c,
    dataPath(site, col),
    `<label for="nid">ID (optional)</label><input id="nid" type="text" name="id" value="${esc(draft?.id ?? "")}" autocomplete="off"><label for="njson">JSON</label><textarea id="njson" class="json" name="json" spellcheck="false">${esc(draft?.json ?? "{}")}</textarea><button type="submit">Create document</button>`,
  );
  return page(c, `${site.slug} ${col}`, `${tabs(site.slug, "data")}<p><a href="${esc(dataHref(site))}">All collections</a> / <b>${esc(col)}</b></p>${msg(message)}${table}${more}<div class="card"><h2>New document</h2>${create}</div>`, status, "sites");
}

/** Parses a JSON object from a textarea. Returns the object or an error message. */
function parseDoc(raw: string | null): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  try {
    const v = JSON.parse(raw ?? "");
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: "The document must be a JSON object." };
    return { ok: true, value: v as Record<string, unknown> };
  } catch {
    return { ok: false, error: "That is not valid JSON." };
  }
}

async function documentCreate(c: Ctx, site: Site, col: string): Promise<Response> {
  const f = await guardedForm(c, dataPath(site, col));
  if (!f) return forbidden(c);
  const id = (f.get("id") ?? "").trim();
  const json = f.get("json") ?? "";
  const d = parseDoc(json);
  if (!d.ok) return collectionPage(c, site, col, d.error, 400, { id, json });
  const r = (await appDb(c.env, site.slug).write({ op: "create", col, id: id || undefined, data: d.value }, ownerCx(site))) as Result<DocRecord | { deleted: true }>;
  if (!r.ok) return collectionPage(c, site, col, r.message, failStatus(r.code), { id, json });
  return redirect(dataHref(site, col, (r.value as DocRecord).id), 303);
}

async function documentPage(c: Ctx, site: Site, col: string, id: string, opts: { message?: string | null; status?: number; json?: string; version?: number; kind?: "err" | "ok" } = {}): Promise<Response> {
  const r = (await appDb(c.env, site.slug).get(col, id, ownerCx(site))) as Result<DocRecord>;
  if (!r.ok) return notFound(c);
  const d = r.value;
  const shown = opts.json ?? JSON.stringify(d.data, null, 2);
  const save = await form(
    c,
    dataPath(site, col, id),
    `<input type="hidden" name="version" value="${opts.version ?? d.version}"><label for="json">Document (version ${opts.version ?? d.version})</label><textarea id="json" class="json" name="json" spellcheck="false">${esc(shown)}</textarea><div class="row"><button type="submit">Save</button><a class="btn alt sm" href="${esc(dataHref(site, col, id, "/delete"))}">Delete…</a></div>`,
  );
  const meta = `<p class="mut">Created ${esc(whenMs(d.createdAt))}${d.createdBy ? ` by ${esc(d.createdBy)}` : ""} · updated ${esc(whenMs(d.updatedAt))}</p>`;
  return page(c, `${site.slug} ${col}/${id}`, `${tabs(site.slug, "data")}<p><a href="${esc(dataHref(site))}">All collections</a> / <a href="${esc(dataHref(site, col))}">${esc(col)}</a> / <b>${esc(id)}</b></p>${msg(opts.message, opts.kind ?? "err")}${meta}${save}`, opts.status ?? 200, "sites");
}

async function documentSave(c: Ctx, site: Site, col: string, id: string): Promise<Response> {
  const f = await guardedForm(c, dataPath(site, col, id));
  if (!f) return forbidden(c);
  const json = f.get("json") ?? "";
  const version = Number(f.get("version"));
  const d = parseDoc(json);
  if (!d.ok) return documentPage(c, site, col, id, { message: d.error, status: 400, json, version: Number.isInteger(version) ? version : undefined });
  if (!Number.isInteger(version) || version < 1) return documentPage(c, site, col, id, { message: "Missing document version. Reload the page.", status: 400, json });
  const r = (await appDb(c.env, site.slug).write({ op: "set", col, id, data: d.value, ifMatch: version }, ownerCx(site))) as Result<DocRecord | { deleted: true }>;
  if (!r.ok) {
    if (r.code === "version_mismatch") {
      // Show the current value; keep the user's edit visible in the message-free textarea below the current one.
      return documentPage(c, site, col, id, { message: "Someone changed this document since you opened it. The current value is shown; your edit was not saved.", status: 409 });
    }
    return documentPage(c, site, col, id, { message: r.message, status: failStatus(r.code), json, version });
  }
  return redirect(`${dataHref(site, col, id)}?saved=1`, 303);
}

async function deleteConfirm(c: Ctx, site: Site, col: string, id: string): Promise<Response> {
  const r = (await appDb(c.env, site.slug).get(col, id, ownerCx(site))) as Result<DocRecord>;
  if (!r.ok) return notFound(c);
  const f = await form(c, dataPath(site, col, id, "/delete"), `<button class="danger" type="submit">Delete document</button> <a class="btn alt sm" href="${esc(dataHref(site, col, id))}">Cancel</a>`);
  return page(c, "Delete document", `${tabs(site.slug, "data")}<h2>Delete this document?</h2><p>${esc(col)}/${esc(id)} will be removed for everyone. This cannot be undone.</p><pre>${esc(JSON.stringify(r.value.data, null, 2))}</pre>${f}`, 200, "sites");
}

async function documentDelete(c: Ctx, site: Site, col: string, id: string): Promise<Response> {
  const f = await guardedForm(c, dataPath(site, col, id, "/delete"));
  if (!f) return forbidden(c);
  const r = (await appDb(c.env, site.slug).write({ op: "delete", col, id }, ownerCx(site))) as Result<DocRecord | { deleted: true }>;
  if (!r.ok && r.code === "not_found") return notFound(c);
  if (!r.ok) return page(c, "Delete failed", `<h1>Could not delete</h1>${msg(r.message)}`, failStatus(r.code), "sites");
  return redirect(dataHref(site, col), 303);
}

// --------------------------------------------------------------------- keys

async function keysPage(c: Ctx, opts: { message?: string | null; status?: number; fresh?: { apiKey: string; label: string } } = {}): Promise<Response> {
  const keys = await listKeys(c.env, c.session!.email);
  const rows = keys.length
    ? `<div class="scroll"><table class="stack"><thead><tr><th>Label</th><th>Key</th><th>Created</th><th>Last used</th><th>Status</th><th></th></tr></thead><tbody>${(
        await Promise.all(
          keys.map(async (k) => {
            const revoke = k.status === "active" ? await form(c, `/keys/${k.id}/revoke`, '<button class="alt sm" type="submit">Revoke</button>', "inline") : "";
            return `<tr><td data-label="Label"><b>${esc(k.label)}</b></td><td data-label="Key"><code>omee_${esc(k.prefix)}…</code></td><td data-label="Created">${esc(when(k.createdAt))}</td><td data-label="Last used">${esc(when(k.lastUsedAt))}</td><td data-label="Status"><span class="pill${k.status === "active" ? " ok" : ""}">${esc(k.status)}</span></td><td class="row">${revoke}</td></tr>`;
          }),
        )
      ).join("")}</tbody></table></div>`
    : '<div class="empty"><b>No keys yet</b>Create one below to publish from the command line or an agent.</div>';
  const cmd = opts.fresh ? `export OMEE_API_KEY=${opts.fresh.apiKey}` : "";
  const fresh = opts.fresh
    ? `<div class="msg ok" role="status"><b>New key “${esc(opts.fresh.label)}”.</b> Copy it now. It is shown once and cannot be recovered.<div class="key">${esc(opts.fresh.apiKey)}</div><button class="brand sm" type="button" data-copy="${esc(opts.fresh.apiKey)}">Copy key</button><p>To use it in CI or a sandboxed agent, set it in the environment; the CLI then needs no <code>omee login</code>:</p><div class="key">${esc(cmd)}</div><button class="brand sm" type="button" data-copy="${esc(cmd)}">Copy command</button></div>`
    : "";
  const create = await form(c, "/keys", `<label for="label">Label</label><input id="label" type="text" name="label" maxlength="40" required placeholder="laptop"><button class="brand" type="submit">Create key</button>`);
  return page(c, "API keys", `<div class="head"><div><h1>API keys</h1><p class="mut">Keys let the command line and agents publish as you. Never share them.</p></div></div>${fresh}${msg(opts.message)}${rows}<div class="card"><h2>New key</h2>${create}</div>`, opts.status ?? 200, "keys");
}

const keysGet = (c: Ctx): Promise<Response> => keysPage(c);

async function keysPost(c: Ctx): Promise<Response> {
  const f = await guardedForm(c, "/keys");
  if (!f) return forbidden(c);
  const r = await createKey(c.env, c.session!.email, f.get("label") ?? "", { explicit: true });
  if (!r.ok) return keysPage(c, { message: r.message, status: failStatus(r.code) });
  // Rendered in this response only; never stored or redirected through a URL.
  return keysPage(c, { fresh: { apiKey: r.value.apiKey, label: r.value.label }, status: 201 });
}

async function keyRevoke(c: Ctx, id: string): Promise<Response> {
  const f = await guardedForm(c, `/keys/${id}/revoke`);
  if (!f) return forbidden(c);
  const r = await revokeKey(c.env, c.session!.email, id);
  if (!r.ok) return notFound(c);
  return redirect("/keys", 303);
}
