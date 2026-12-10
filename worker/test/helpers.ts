import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";

export const ROOT = "localhost:8787";
export const SECRET: string = env.SESSION_SECRET;
export const apiUrl = (p: string) => `http://api.${ROOT}${p}`;
export const authUrl = (p: string) => `http://auth.${ROOT}${p}`;
export const siteUrl = (slug: string, p = "/") => `http://${slug}.${ROOT}${p}`;
/** Page text without the injected "Built with omee" badge, for exact-body assertions. */
export const noBadge = (html: string): string => html.replace(/<style>#omee-badge[\s\S]*?<\/style><aside id="omee-badge"[\s\S]*?<\/aside>/, "");
export const originOf = (slug: string) => `http://${slug}.${ROOT}`;

let n = 0;
let ipn = 0;
/** Each test request gets its own client IP so the per-IP rate limits don't bleed between tests. */
export const randIp = () => `10.${(ipn >> 16) & 255}.${(ipn >> 8) & 255}.${ipn++ & 255}`;
export const uniq = (prefix = "t") => `${prefix}${Date.now().toString(36)}${(n++).toString(36)}`;

export async function sha256(s: string | ArrayBuffer): Promise<string> {
  const buf = typeof s === "string" ? new TextEncoder().encode(s) : s;
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function api(path: string, key: string | null, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (key) headers.set("authorization", `Bearer ${key}`);
  if (!headers.has("cf-connecting-ip")) headers.set("cf-connecting-ip", randIp());
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  return SELF.fetch(apiUrl(path), { ...init, headers, body });
}

export async function newUser(email = `${uniq("u")}@example.com`): Promise<{ email: string; key: string }> {
  const r = await api("/v1/auth/request-code", null, { method: "POST", json: { email } });
  const { code } = (await r.json()) as { code: string };
  const v = await api("/v1/auth/verify-code", null, { method: "POST", json: { email, code } });
  const { apiKey } = (await v.json()) as { apiKey: string };
  return { email, key: apiKey };
}

export const contentTypeFor = (p: string) =>
  p.endsWith(".html") ? "text/html; charset=utf-8" : p.endsWith(".json") ? "application/json" : p.endsWith(".css") ? "text/css" : "text/plain; charset=utf-8";

export async function publish(
  key: string,
  slug: string | undefined,
  files: Record<string, string>,
): Promise<{ slug: string; url: string; versionId: string; unchanged: boolean; status: number; body: any }> {
  if (!slug) {
    const c = await api("/v1/sites", key, { method: "POST", json: {} });
    slug = ((await c.json()) as { slug: string }).slug;
  }
  const uploadId = `up${uniq("")}${"x".repeat(8)}`;
  const manifest: { path: string; size: number; sha256: string; contentType: string }[] = [];
  for (const [path, content] of Object.entries(files)) {
    const bytes = new TextEncoder().encode(content);
    const ct = contentTypeFor(path);
    const r = await SELF.fetch(apiUrl(`/v1/sites/${slug}/files/${path}`), {
      method: "PUT",
      headers: { authorization: `Bearer ${key}`, "content-type": ct, "x-omee-upload": uploadId },
      body: bytes,
    });
    if (r.status !== 200) return { slug, url: "", versionId: "", unchanged: false, status: r.status, body: await r.json().catch(() => ({})) };
    manifest.push({ path, size: bytes.length, sha256: await sha256(bytes.buffer as ArrayBuffer), contentType: ct });
  }
  const f = await api(`/v1/sites/${slug}/finalize`, key, { method: "POST", json: { files: manifest }, headers: { "x-omee-upload": uploadId } });
  const body: any = await f.json();
  return { slug, url: body.url, versionId: body.versionId, unchanged: !!body.unchanged, status: f.status, body };
}

export async function setAccess(key: string, slug: string, body: object) {
  return api(`/v1/sites/${slug}/access`, key, { method: "PATCH", json: body });
}

/** Full magic-link flow through the gate. Returns the session cookie, or null if no link was issued. */
export async function signIn(slug: string, email: string, returnTo?: string): Promise<string | null> {
  const r = await SELF.fetch(authUrl("/access"), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "cf-connecting-ip": randIp() },
    body: new URLSearchParams({ slug, email, return: returnTo ?? siteUrl(slug) }),
  });
  const j = (await r.json()) as { link?: string };
  if (!j.link) return null;
  const token = new URL(j.link).searchParams.get("token")!;
  const v = await SELF.fetch(authUrl("/verify"), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  const loc = v.headers.get("location");
  if (v.status !== 302 || !loc) return null;
  const s = await SELF.fetch(loc, { redirect: "manual" });
  const setCookie = s.headers.get("set-cookie");
  return setCookie ? setCookie.split(";")[0] : null;
}

export async function siteFetch(slug: string, path: string, init: RequestInit & { cookie?: string | null; json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set("cookie", init.cookie);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  if (init.method && init.method !== "GET" && !headers.has("origin")) headers.set("origin", originOf(slug));
  return SELF.fetch(siteUrl(slug, path), { redirect: "manual", ...init, headers, body });
}

export const RSVP_RULES = {
  collections: {
    entries: {
      read: "viewer",
      create: "viewer",
      update: "own",
      delete: "owner",
      fields: { name: { type: "string", required: true, maxLength: 80 }, attending: { type: "boolean" } },
    },
  },
};

/** A restricted site with the given rules, an owner, and signed-in viewers (cookies). */
export async function restrictedSite(rules: object, viewerCount = 2) {
  const owner = await newUser();
  const viewers = Array.from({ length: viewerCount }, () => `${uniq("v")}@example.com`);
  const s = await publish(owner.key, undefined, { "index.html": "<h1>private</h1>", ".omee/app.json": JSON.stringify(rules) });
  if (s.status !== 200) throw new Error(`publish failed: ${JSON.stringify(s.body)}`);
  const acc = await setAccess(owner.key, s.slug, { mode: "restricted", allowedEmails: viewers });
  if (acc.status !== 200) throw new Error("access failed");
  const ownerCookie = (await signIn(s.slug, owner.email))!;
  const cookies = [];
  for (const v of viewers) cookies.push((await signIn(s.slug, v))!);
  return { owner, ownerCookie, slug: s.slug, viewers, cookies };
}
