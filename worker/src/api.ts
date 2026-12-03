import { Hono, type Context } from "hono";
import { z } from "zod";
import { RESERVED_SLUGS, SLUG_RE, hosts, nowSec, siteUrl } from "./config";
import { randomToken, sha256Hex, sixDigitCode, timingSafeEqual, ulid } from "./crypto";
import { appDb, errorResponse, handleData } from "./data-routes";
import { codeEmail, inviteEmail, isConsole, pickSender, signupNotifyEmail } from "./email";
import { clientIp, hit } from "./ratelimit";
import { fail, type ErrCode } from "./result";
import { parseManifest } from "./rules";
import { getSite, policyOf, type Site } from "./site";
import type { Env } from "./types";

const MAX_FILES = 200;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_RULES_BYTES = 64 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const UPLOAD_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DEFAULT_QUOTA_BYTES = 5 * 1024 * 1024;
const VERSIONS_KEPT = 3; // the live version plus the newest others, per site
const STALE_PENDING_MS = 60 * 60 * 1000;

type Vars = { email: string };
type C = Context<{ Bindings: Env; Variables: Vars }>;

export const apiApp = new Hono<{ Bindings: Env; Variables: Vars }>();

const err = (code: ErrCode, message: string) => errorResponse(fail(code, message));

// ------------------------------------------------------------------ helpers

/** Safe relative path inside a site: no "..", backslashes, NUL, leading slash or empty segments. */
export function safePath(raw: string): string | null {
  if (!raw || raw.length > 512 || raw.includes("\0") || raw.includes("\\") || raw.startsWith("/")) return null;
  const segs = raw.split("/");
  if (segs.some((s) => s === "" || s === "." || s === "..")) return null;
  return raw;
}

async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const l = await bucket.list({ prefix, cursor, limit: 1000 });
    if (l.objects.length) await bucket.delete(l.objects.map((o) => o.key));
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
}

// ------------------------------------------------------------------ storage quota

const quotaOf = (env: Env): number => {
  const n = Number(env.ACCOUNT_QUOTA_BYTES);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_QUOTA_BYTES;
};

const sumSizes = (manifest: string): number => {
  try {
    return (JSON.parse(manifest) as { size?: number }[]).reduce((a, f) => a + (f.size ?? 0), 0);
  } catch {
    return 0;
  }
};

const fmtBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

/** Bytes of the live (current) version of each of an email's sites. */
async function liveUsage(env: Env, email: string): Promise<{ slug: string; bytes: number }[]> {
  const rows = await env.DB
    .prepare("SELECT s.slug AS slug, v.manifest AS manifest FROM sites s JOIN versions v ON v.id = s.current_version WHERE s.owner_email = ?")
    .bind(email)
    .all<{ slug: string; manifest: string }>();
  return rows.results.map((r) => ({ slug: r.slug, bytes: sumSizes(r.manifest) }));
}

const usedElsewhere = async (env: Env, email: string, slug: string): Promise<number> =>
  (await liveUsage(env, email)).filter((u) => u.slug !== slug).reduce((a, u) => a + u.bytes, 0);

const quotaError = (env: Env, elsewhere: number, needed: number) =>
  err(
    "too_large",
    `storage limit: one email can keep ${fmtBytes(quotaOf(env))} of live files across all its sites. Your other sites use ${fmtBytes(elsewhere)} and this site would need ${fmtBytes(needed)}.`,
  );

/** Sums this upload's staged bytes (excluding `ownKey`) and clears abandoned uploads older than an hour. */
async function stagedBytes(bucket: R2Bucket, slug: string, uploadId: string, ownKey: string): Promise<number> {
  const base = `sites/${slug}/pending/`;
  const mine = `${base}${uploadId}/`;
  const stale: string[] = [];
  let total = 0;
  let cursor: string | undefined;
  do {
    const l = await bucket.list({ prefix: base, cursor, limit: 1000 });
    for (const o of l.objects) {
      if (Date.now() - o.uploaded.getTime() > STALE_PENDING_MS) stale.push(o.key);
      else if (o.key.startsWith(mine) && o.key !== ownKey) total += o.size;
    }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < stale.length; i += 1000) await bucket.delete(stale.slice(i, i + 1000));
  return total;
}

/** Keep the live version plus the newest others; delete the rest so history cannot grow without bound. */
async function pruneVersions(env: Env, slug: string): Promise<void> {
  const site = await getSite(env, slug);
  const rows = await env.DB
    .prepare("SELECT id FROM versions WHERE slug = ? AND finalized_at IS NOT NULL ORDER BY id DESC")
    .bind(slug)
    .all<{ id: string }>();
  const keep = new Set<string>([...(site?.current_version ? [site.current_version] : []), ...rows.results.slice(0, VERSIONS_KEPT).map((r) => r.id)]);
  for (const r of rows.results) {
    if (keep.has(r.id)) continue;
    await deletePrefix(env.SITES, `sites/${slug}/${r.id}/`);
    await env.DB.prepare("DELETE FROM versions WHERE id = ?").bind(r.id).run();
  }
}

async function ownedSite(c: C, slug: string): Promise<Site | Response> {
  const site = await getSite(c.env, slug);
  if (!site || site.owner_email !== c.get("email")) return err("not_found", "no such site");
  return site;
}
const isResp = (x: unknown): x is Response => x instanceof Response;

function randomSlug(): string {
  const adj = ["amber", "brisk", "calm", "dapper", "eager", "fuzzy", "gentle", "happy", "icy", "jolly", "keen", "lucid", "mellow", "nimble", "quiet", "rapid", "sunny", "tidy", "vivid", "witty"];
  const noun = ["harbor", "meadow", "falcon", "lantern", "orchid", "pebble", "river", "summit", "thicket", "voyage", "willow", "zephyr", "comet", "ember", "glacier", "island", "maple", "otter", "prairie", "quartz"];
  const pick = (a: string[]) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let suffix = "";
  for (const b of crypto.getRandomValues(new Uint8Array(4))) suffix += alphabet[b % alphabet.length];
  return `${pick(adj)}-${pick(noun)}-${suffix}`;
}

const manifestFile = z.object({
  path: z.string().max(512),
  size: z.number().int().min(0).max(MAX_FILE_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  contentType: z.string().max(200).regex(/^[^\r\n]*$/),
});
type ManifestFile = z.infer<typeof manifestFile>;

// ------------------------------------------------------------ CLI login

apiApp.post("/v1/auth/request-code", async (c) => {
  const env = c.env;
  const body = await c.req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) return err("invalid", "a valid email is required");

  // Same limits as the site gate; always the same response.
  const okEmail = await hit(env.DB, `cli:email:${email}`, 5, 3600);
  const okIp = await hit(env.DB, `cli:ip:${clientIp(c.req.raw)}`, 20, 3600);
  let devCode: string | undefined;
  if (okEmail && okIp) {
    const code = sixDigitCode();
    await env.DB
      .prepare("INSERT INTO magic_links (token_hash, email, purpose, expires_at) VALUES (?, ?, 'cli', ?)")
      .bind(await sha256Hex(`${email}:${code}`), email, nowSec() + 600)
      .run();
    const send = pickSender(env).send({ to: email, ...codeEmail(code) }).catch(() => undefined);
    c.executionCtx.waitUntil(send);
    // Local dev only: lets tests and scripts log in without reading the Worker log.
    if (hosts(env).local && isConsole(env)) devCode = code;
  }
  return c.json(devCode ? { ok: true, code: devCode } : { ok: true });
});

apiApp.post("/v1/auth/verify-code", async (c) => {
  const env = c.env;
  const body = await c.req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) return err("invalid", "email and a 6-digit code are required");

  // At most 5 attempts per 10 minutes per email.
  if (!(await hit(env.DB, `cli:verify:${email}`, 5, 600))) return err("rate_limited", "too many attempts, request a new code");

  const now = nowSec();
  const res = await env.DB
    .prepare("UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND purpose = 'cli' AND email = ? AND used_at IS NULL AND expires_at > ?")
    .bind(now, await sha256Hex(`${email}:${code}`), email, now)
    .run();
  if (res.meta.changes !== 1) return err("invalid", "invalid or expired code");

  const created = await env.DB.prepare("INSERT OR IGNORE INTO users (email, created_at) VALUES (?, ?)").bind(email, now).run();
  // Admin heads-up on a genuinely new account (not on repeat logins). Never blocks or fails the login.
  const admin = env.ADMIN_EMAIL?.trim();
  if (created.meta.changes === 1 && admin) {
    c.executionCtx.waitUntil(
      pickSender(env).send({ to: admin, ...signupNotifyEmail(email, new Date()) }).catch(() => undefined),
    );
  }
  const apiKey = `omee_${randomToken(32)}`;
  await env.DB
    .prepare("INSERT INTO api_keys (id, email, key_hash, created_at) VALUES (?, ?, ?, ?)")
    .bind(ulid(), email, await sha256Hex(apiKey), now)
    .run();
  return c.json({ apiKey, email });
});

// -------------------------------------------------------- bearer API key

apiApp.use("/v1/*", async (c, next) => {
  const m = /^Bearer (omee_[A-Za-z0-9_-]{20,100})$/.exec(c.req.header("authorization") ?? "");
  if (!m) return err("forbidden", "missing or invalid API key");
  const hash = await sha256Hex(m[1]);
  const row = await c.env.DB.prepare("SELECT email, key_hash FROM api_keys WHERE key_hash = ?").bind(hash).first<{ email: string; key_hash: string }>();
  if (!row || !timingSafeEqual(row.key_hash, hash)) return err("forbidden", "missing or invalid API key");
  c.set("email", row.email);
  c.executionCtx.waitUntil(c.env.DB.prepare("UPDATE api_keys SET last_used_at = ? WHERE key_hash = ?").bind(nowSec(), hash).run().then(() => undefined));
  await next();
});

apiApp.get("/v1/whoami", (c) => c.json({ email: c.get("email") }));

apiApp.get("/v1/usage", async (c) => {
  const sites = await liveUsage(c.env, c.get("email"));
  return c.json({ usedBytes: sites.reduce((a, u) => a + u.bytes, 0), limitBytes: quotaOf(c.env), versionsKept: VERSIONS_KEPT, sites });
});

// ------------------------------------------------------------------ sites

const siteView = (env: Env, s: Site) => ({
  slug: s.slug,
  url: siteUrl(env, s.slug),
  mode: s.mode,
  currentVersion: s.current_version,
  createdAt: s.created_at,
  updatedAt: s.updated_at,
});

apiApp.get("/v1/sites", async (c) => {
  const rows = await c.env.DB.prepare("SELECT slug FROM sites WHERE owner_email = ? ORDER BY created_at DESC").bind(c.get("email")).all<{ slug: string }>();
  const sites: unknown[] = [];
  for (const r of rows.results) {
    const s = await getSite(c.env, r.slug);
    if (s) sites.push(siteView(c.env, s));
  }
  return c.json({ sites });
});

apiApp.post("/v1/sites", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  let slug: string | undefined = typeof body?.slug === "string" ? body.slug : undefined;
  if (slug !== undefined) {
    if (!SLUG_RE.test(slug)) return err("invalid", "slug must match ^[a-z][a-z0-9-]{2,40}$");
    if (RESERVED_SLUGS.has(slug)) return err("invalid", "that slug is reserved");
  }
  const now = nowSec();
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = slug ?? randomSlug();
    try {
      await c.env.DB
        .prepare("INSERT INTO sites (slug, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?)")
        .bind(candidate, c.get("email"), now, now)
        .run();
      return c.json({ slug: candidate, url: siteUrl(c.env, candidate) }, 201);
    } catch {
      if (slug) return err("conflict", "that slug is taken");
    }
  }
  return err("conflict", "could not allocate a slug, try again");
});

apiApp.get("/v1/sites/:slug", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  return isResp(s) ? s : c.json(siteView(c.env, s));
});

apiApp.delete("/v1/sites/:slug", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  await deletePrefix(c.env.SITES, `sites/${s.slug}/`);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM versions WHERE slug = ?").bind(s.slug),
    c.env.DB.prepare("DELETE FROM magic_links WHERE slug = ?").bind(s.slug),
    c.env.DB.prepare("DELETE FROM sites WHERE slug = ?").bind(s.slug),
  ]);
  await appDb(c.env, s.slug).destroy();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- publish

apiApp.put("/v1/sites/:slug/files/*", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  const prefix = `/v1/sites/${s.slug}/files/`;
  const rawPath = new URL(c.req.url).pathname.slice(prefix.length);
  let path: string | null;
  try {
    path = safePath(rawPath.split("/").map(decodeURIComponent).join("/"));
  } catch {
    path = null;
  }
  if (!path) return err("invalid", "invalid file path");

  const declared = Number(c.req.header("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES) return err("too_large", "file exceeds 25 MB");
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength > MAX_FILE_BYTES) return err("too_large", "file exceeds 25 MB");

  const supplied = c.req.header("x-omee-upload");
  if (supplied && !UPLOAD_RE.test(supplied)) return err("invalid", "invalid x-omee-upload id");
  const uploadId = supplied ?? randomToken(12);

  // Per-email storage cap, enforced while staging so oversized data is never accepted.
  const stagedKey = `sites/${s.slug}/pending/${uploadId}/${path}`;
  const elsewhere = await usedElsewhere(c.env, c.get("email"), s.slug);
  const staged = await stagedBytes(c.env.SITES, s.slug, uploadId, stagedKey);
  if (elsewhere + staged + bytes.byteLength > quotaOf(c.env)) return quotaError(c.env, elsewhere, staged + bytes.byteLength);
  const contentType = (c.req.header("content-type") ?? "application/octet-stream").replace(/[\r\n]/g, "");
  const sha256 = await sha256Hex(bytes);
  await c.env.SITES.put(stagedKey, bytes, {
    httpMetadata: { contentType },
    customMetadata: { sha256, size: String(bytes.byteLength) },
  });
  return c.json({ uploadId, path, size: bytes.byteLength, sha256 }, 200, { "x-omee-upload": uploadId });
});

const canonical = (files: ManifestFile[]) =>
  JSON.stringify([...files].sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => [f.path, f.size, f.sha256, f.contentType]));

async function activate(env: Env, site: Site, versionId: string, rules: object): Promise<void> {
  await env.DB
    .prepare("UPDATE sites SET current_version = ?, rules_json = ?, updated_at = ? WHERE slug = ?")
    .bind(versionId, JSON.stringify(rules), nowSec(), site.slug)
    .run();
  const fresh = await getSite(env, site.slug);
  if (fresh) await appDb(env, site.slug).syncPolicy(policyOf(fresh));
}

apiApp.post("/v1/sites/:slug/finalize", async (c) => {
  const env = c.env;
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ files: z.array(manifestFile).min(1).max(MAX_FILES), uploadId: z.string().optional() })
    .safeParse(body);
  if (!parsed.success) return err("invalid", `bad manifest: ${parsed.error.issues[0]?.message ?? "invalid"} (max ${MAX_FILES} files)`);
  const files = parsed.data.files;
  const uploadId = c.req.header("x-omee-upload") ?? parsed.data.uploadId;
  if (!uploadId || !UPLOAD_RE.test(uploadId)) return err("invalid", "uploadId is required (x-omee-upload header or body field)");

  const seen = new Set<string>();
  for (const f of files) {
    if (!safePath(f.path)) return err("invalid", `invalid path: ${f.path.slice(0, 80)}`);
    if (seen.has(f.path)) return err("invalid", `duplicate path: ${f.path}`);
    seen.add(f.path);
  }
  const pending = `sites/${s.slug}/pending/${uploadId}/`;

  // Every listed file must exist with the claimed size and hash.
  for (const f of files) {
    const head = await env.SITES.head(pending + f.path);
    if (!head) return err("invalid", `file was not uploaded: ${f.path}`);
    if (head.size !== f.size || !timingSafeEqual(head.customMetadata?.sha256 ?? "", f.sha256)) {
      return err("invalid", `size or sha256 mismatch: ${f.path}`);
    }
  }

  // Exact storage check for the whole publish (the live version of this site is replaced, not added to).
  const total = files.reduce((a, f) => a + f.size, 0);
  const elsewhere = await usedElsewhere(env, c.get("email"), s.slug);
  if (elsewhere + total > quotaOf(env)) {
    await deletePrefix(env.SITES, pending);
    return quotaError(env, elsewhere, total);
  }

  // Rules manifest: validate before anything becomes live.
  let rules: object = {};
  const rulesFile = files.find((f) => f.path === ".omee/app.json");
  if (rulesFile) {
    if (rulesFile.size > MAX_RULES_BYTES) return err("invalid", ".omee/app.json exceeds 64 KB");
    const obj = await env.SITES.get(pending + rulesFile.path);
    const r = parseManifest(obj ? await obj.text() : "");
    if (!r.ok) return err("invalid", r.message);
    rules = r.manifest;
  }

  // Identical to the live version: nothing to do.
  if (s.current_version) {
    const cur = await env.DB.prepare("SELECT manifest FROM versions WHERE id = ?").bind(s.current_version).first<{ manifest: string }>();
    if (cur) {
      try {
        if (canonical(JSON.parse(cur.manifest) as ManifestFile[]) === canonical(files)) {
          await deletePrefix(env.SITES, pending);
          return c.json({ versionId: s.current_version, url: siteUrl(env, s.slug), unchanged: true });
        }
      } catch {
        /* corrupt manifest: fall through and publish a fresh version */
      }
    }
  }

  const versionId = ulid();
  const dest = `sites/${s.slug}/${versionId}/`;
  for (let i = 0; i < files.length; i += 8) {
    await Promise.all(
      files.slice(i, i + 8).map(async (f) => {
        const obj = await env.SITES.get(pending + f.path);
        if (!obj) throw new Error("staged file vanished");
        await env.SITES.put(dest + f.path, await obj.arrayBuffer(), { httpMetadata: { contentType: f.contentType } });
      }),
    );
  }
  const now = nowSec();
  await env.DB
    .prepare("INSERT INTO versions (id, slug, manifest, created_at, finalized_at) VALUES (?, ?, ?, ?, ?)")
    .bind(versionId, s.slug, JSON.stringify(files), now, now)
    .run();
  await activate(env, s, versionId, rules);
  await deletePrefix(env.SITES, pending);
  await pruneVersions(env, s.slug);
  return c.json({ versionId, url: siteUrl(env, s.slug), unchanged: false });
});

apiApp.get("/v1/sites/:slug/versions", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  const rows = await c.env.DB
    .prepare("SELECT id, manifest, created_at, finalized_at FROM versions WHERE slug = ? AND finalized_at IS NOT NULL ORDER BY id DESC LIMIT 100")
    .bind(s.slug)
    .all<{ id: string; manifest: string; created_at: number; finalized_at: number }>();
  return c.json({
    versions: rows.results.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      files: (JSON.parse(r.manifest) as unknown[]).length,
      current: r.id === s.current_version,
    })),
  });
});

apiApp.post("/v1/sites/:slug/versions/:id/restore", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  const id = c.req.param("id");
  const v = await c.env.DB
    .prepare("SELECT id, manifest FROM versions WHERE id = ? AND slug = ? AND finalized_at IS NOT NULL")
    .bind(id, s.slug)
    .first<{ id: string; manifest: string }>();
  if (!v) return err("not_found", "no such version");
  const elsewhere = await usedElsewhere(c.env, c.get("email"), s.slug);
  if (elsewhere + sumSizes(v.manifest) > quotaOf(c.env)) return quotaError(c.env, elsewhere, sumSizes(v.manifest));
  let rules: object = {};
  const files = JSON.parse(v.manifest) as ManifestFile[];
  if (files.some((f) => f.path === ".omee/app.json")) {
    const obj = await c.env.SITES.get(`sites/${s.slug}/${v.id}/.omee/app.json`);
    const r = parseManifest(obj ? await obj.text() : "");
    if (!r.ok) return err("invalid", r.message);
    rules = r.manifest;
  }
  await activate(c.env, s, v.id, rules);
  return c.json({ versionId: v.id, url: siteUrl(c.env, s.slug) });
});

// ----------------------------------------------------------------- access

const accessView = (s: Site) => ({
  mode: s.mode,
  allowedEmails: s.allowed_emails,
  allowedDomains: s.allowed_domains,
  policyVersion: s.policy_version,
});

apiApp.get("/v1/sites/:slug/access", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  return isResp(s) ? s : c.json(accessView(s));
});

apiApp.patch("/v1/sites/:slug/access", async (c) => {
  const env = c.env;
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  const p = z
    .object({
      mode: z.enum(["public", "restricted"]),
      allowedEmails: z.array(z.string()).max(200).optional(),
      allowedDomains: z.array(z.string()).max(20).optional(),
      notify: z.boolean().optional(),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!p.success) return err("invalid", `bad request: ${p.error.issues[0]?.message ?? "invalid"} (max 200 emails, 20 domains)`);

  let emails = s.allowed_emails;
  if (p.data.allowedEmails) {
    emails = [...new Set(p.data.allowedEmails.map((e) => e.trim().toLowerCase()))];
    const badEmail = emails.find((e) => !EMAIL_RE.test(e) || e.length > 254);
    if (badEmail !== undefined) return err("invalid", `invalid email: ${badEmail.slice(0, 80)}`);
  }
  let domains = s.allowed_domains;
  if (p.data.allowedDomains) {
    domains = [...new Set(p.data.allowedDomains.map((d) => d.trim().toLowerCase().replace(/^@/, "")))];
    const badDomain = domains.find((d) => !DOMAIN_RE.test(d));
    if (badDomain !== undefined) return err("invalid", `invalid domain: ${badDomain.slice(0, 80)}`);
  }

  await env.DB
    .prepare("UPDATE sites SET mode = ?, allowed_emails = ?, allowed_domains = ?, policy_version = policy_version + 1, updated_at = ? WHERE slug = ?")
    .bind(p.data.mode, JSON.stringify(emails), JSON.stringify(domains), nowSec(), s.slug)
    .run();
  const fresh = (await getSite(env, s.slug))!;
  // Closes sockets issued under the old policy_version and re-checks subscriptions.
  await appDb(env, s.slug).syncPolicy(policyOf(fresh));

  if (p.data.notify) {
    const added = emails.filter((e) => !s.allowed_emails.includes(e));
    const sender = pickSender(env);
    const msg = inviteEmail(s.slug, siteUrl(env, s.slug));
    c.executionCtx.waitUntil(Promise.all(added.map((to) => sender.send({ to, ...msg }).catch(() => undefined))).then(() => undefined));
  }
  return c.json(accessView(fresh));
});

// ------------------------------------------------------------------- data

apiApp.all("/v1/sites/:slug/data/*", async (c) => {
  const s = await ownedSite(c, c.req.param("slug"));
  if (isResp(s)) return s;
  const prefix = `/v1/sites/${s.slug}/data/`;
  const rest = new URL(c.req.url).pathname.slice(prefix.length).split("/").filter(Boolean);
  let decoded: string[];
  try {
    decoded = rest.map(decodeURIComponent);
  } catch {
    return err("invalid", "bad path");
  }
  return handleData(c.env, c.req.raw, s, { email: s.owner_email, level: "owner", admin: true }, decoded, "api:owner");
});

apiApp.onError((e, c) => {
  console.log(`[api] unhandled error: ${e instanceof Error ? e.message : "unknown"}`);
  return c.json({ error: { code: "invalid", message: "request failed" } }, 500);
});

apiApp.notFound((c) => c.json({ error: { code: "not_found", message: "no such route" } }, 404));
