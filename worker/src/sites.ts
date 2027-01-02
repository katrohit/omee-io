import { badgeOn, withBadge } from "./badge";
import { authOrigin, hosts, nowSec, siteHost } from "./config";
import { setCookie } from "./cookies";
import { signToken, verifyToken } from "./crypto";
import { appDb, errorResponse, handleData, jsonResponse } from "./data-routes";
import { fail } from "./result";
import { useJti } from "./account";
import { canAccess, getSite, isMethod, policyOf, principalFor, type Site } from "./site";
import type { Principal } from "./rules";
import type { Env } from "./types";

const SESSION_TTL = 30 * 24 * 3600;

export async function handleSite(req: Request, env: Env, _ctx: ExecutionContext, slug: string): Promise<Response> {
  const url = new URL(req.url);
  const h = hosts(env);
  const site = await getSite(env, slug);
  if (!site) return new Response("site not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

  // Session endpoints work without a session.
  if (url.pathname === "/.omee/session") return handleSession(req, env, site, url);
  if (url.pathname === "/.omee/logout") {
    return new Response(null, { status: 302, headers: { location: "/", "set-cookie": setCookie(env, "omee_s", "", 0), "cache-control": "no-store" } });
  }

  const principal = await principalFor(req, env, site);

  // Restricted: nothing is served (no body) until a valid session exists.
  if (site.mode === "restricted" && principal.level === "anonymous") {
    if (url.pathname.startsWith("/.omee/")) return errorResponse(fail("forbidden", "sign in required"));
    const gate = `${authOrigin(env)}/access?slug=${encodeURIComponent(slug)}&return=${encodeURIComponent(req.url)}`;
    return new Response(null, { status: 302, headers: { location: gate, "cache-control": "no-store" } });
  }

  if (url.pathname.startsWith("/.omee/") || url.pathname === "/.omee") {
    return handleOmee(req, env, site, principal, url, `${h.scheme}://${siteHost(env, slug)}`);
  }
  return serveStatic(req, env, site, url, principal);
}

// ---------------------------------------------------------------- /.omee/*

async function handleOmee(req: Request, env: Env, site: Site, principal: Principal, url: URL, origin: string): Promise<Response> {
  // Same-origin only: non-GET requests and websocket upgrades must carry the site's own Origin.
  const isWs = req.headers.get("upgrade")?.toLowerCase() === "websocket";
  if ((req.method !== "GET" && req.method !== "HEAD") || isWs) {
    if (req.headers.get("origin") !== origin) return errorResponse(fail("forbidden", "cross-origin request rejected"));
  }

  const parts = url.pathname.split("/").slice(2); // after "/.omee"
  if (parts[0] === "me" && parts.length === 1 && req.method === "GET") {
    return jsonResponse({ email: principal.email, level: principal.level, method: principal.method ?? null });
  }
  if (parts[0] === "ws" && parts.length === 1) {
    if (!isWs) return new Response("expected websocket", { status: 426 });
    const stub = appDb(env, site.slug);
    await stub.syncPolicy(policyOf(site));
    // Build the forwarded request from scratch so no client-supplied x-omee-* header survives.
    const headers = new Headers({
      upgrade: "websocket",
      "x-omee-level": principal.level,
      "x-omee-pv": String(site.policy_version),
    });
    if (principal.email) headers.set("x-omee-email", principal.email);
    return stub.fetch(new Request("https://appdb/ws", { headers }));
  }
  if (parts[0] === "data") {
    const rest = parts.slice(1).map((s) => decodeURIComponent(s));
    const actor = principal.email ?? `ip:${req.headers.get("cf-connecting-ip") ?? "local"}`;
    return handleData(env, req, site, principal, rest, actor);
  }
  return errorResponse(fail("not_found", "no such route"));
}

// ----------------------------------------------- handoff -> session cookie

async function handleSession(req: Request, env: Env, site: Site, url: URL): Promise<Response> {
  const bad = () => new Response("This sign-in link is invalid or has expired.", { status: 400, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  const token = url.searchParams.get("t");
  if (!token) return bad();
  const p = await verifyToken<{ typ: string; slug: string; host: string; email: string; m?: string; pv: number; jti: string; exp: number; p?: string }>(env.SESSION_SECRET, token);
  if (!p || p.typ !== "handoff") return bad();
  if (p.slug !== site.slug || p.host !== url.host) return bad();
  if (typeof p.exp !== "number" || p.exp <= nowSec()) return bad();
  if (!isMethod(p.m)) return bad();
  if (p.pv !== site.policy_version || typeof p.email !== "string" || !canAccess(site, p.email, p.m)) return bad();
  if (typeof p.jti !== "string" || p.jti.length < 8) return bad();

  // One-time use.
  if (!(await useJti(env, p.jti, p.exp))) return bad();

  const now = nowSec();
  const session = await signToken(env.SESSION_SECRET, {
    typ: "session",
    slug: site.slug,
    email: p.email,
    m: p.m,
    pv: site.policy_version,
    iat: now,
    exp: now + SESSION_TTL,
  });
  const dest = typeof p.p === "string" && p.p.startsWith("/") && !p.p.startsWith("//") && !p.p.startsWith("/\\") ? p.p : "/";
  return new Response(null, {
    status: 302,
    headers: { location: dest, "set-cookie": setCookie(env, "omee_s", session, SESSION_TTL), "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

// ------------------------------------------------------------------ static

function cleanPath(pathname: string): string | null {
  let p: string;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (p.includes("\0") || p.includes("\\")) return null;
  const segs = p.split("/");
  if (segs.some((s) => s === "..")) return null;
  return p.replace(/^\/+/, "");
}

async function serveStatic(req: Request, env: Env, site: Site, url: URL, principal: Principal): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405 });
  const path = cleanPath(url.pathname);
  if (path === null) return new Response("bad request", { status: 400 });
  if (!site.current_version) return new Response("nothing published yet", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

  const prefix = `sites/${site.slug}/${site.current_version}/`;
  const last = path.split("/").pop() ?? "";
  const candidates: string[] = [];
  if (path === "" || path.endsWith("/")) candidates.push(`${path}index.html`);
  else if (last.includes(".")) candidates.push(path);
  else candidates.push(`${path}/index.html`);

  const cache = site.mode === "restricted" ? "private, no-store" : "public, max-age=60";
  const badge = badgeOn(site);
  const respond = async (key: string, status: number): Promise<Response | null> => {
    const obj = await env.SITES.get(prefix + key);
    if (!obj) return null;
    const contentType = obj.httpMetadata?.contentType ?? "application/octet-stream";
    const html = badge && /^text\/html\b/i.test(contentType);
    const headers = new Headers({
      "content-type": contentType,
      "cache-control": cache,
      "x-content-type-options": "nosniff",
      // The badge changes the bytes, so it gets its own validator; toggling it must not reuse a cached body.
      etag: html ? `"${obj.etag}-b"` : obj.httpEtag,
    });
    if (req.method === "HEAD") return new Response(null, { status, headers });
    const res = new Response(obj.body, { status, headers });
    // Invite-only pages are already private/no-store, so naming the signed-in viewer to themselves leaks nothing.
    const viewer = site.mode === "restricted" ? principal.email : null;
    return html ? withBadge(res, env, { slug: site.slug, version: site.current_version, viewer }) : res;
  };

  for (const key of candidates) {
    const r = await respond(key, 200);
    if (r) return r;
  }
  const nf = await respond("404.html", 404);
  if (nf) return nf;
  return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": cache } });
}

