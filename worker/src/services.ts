/**
 * Shared control-plane logic. The REST API (api.ts) and the dashboard (dashboard.ts) both call these,
 * so a rule (validation, quota, rate limit, policy bump) lives in exactly one place.
 */
import { z } from "zod";
import { ANON_EMAIL, ANON_TOKEN_PREFIX, ANON_TTL_SEC, RESERVED_SLUGS, SLUG_RE, anonCreatesPerHour, anonMaxLive, anonQuotaBytes, maxKeysPerUser, maxSitesPerUser, nowSec, rootOrigin, siteUrl, type WaitCtx } from "./config";
import { newPasswordHash, randomToken, sha256Hex, ulid } from "./crypto";
import { appDb } from "./data-routes";
import { inviteEmail, pickSender } from "./email";
import { hit } from "./ratelimit";
import { fail, ok, type Result } from "./result";
import { parseManifest } from "./rules";
import { AUTH_METHODS, getSite, policyOf, type AuthMethod, type Site } from "./site";
import type { Env } from "./types";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
export const VERSIONS_KEPT = 3; // the live version plus the newest others, per site
const DEFAULT_QUOTA_BYTES = 5 * 1024 * 1024;

export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
  contentType: string;
}

// ------------------------------------------------------------------ storage

export async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const l = await bucket.list({ prefix, cursor, limit: 1000 });
    if (l.objects.length) await bucket.delete(l.objects.map((o) => o.key));
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
}

export const quotaOf = (env: Env): number => {
  const n = Number(env.ACCOUNT_QUOTA_BYTES);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_QUOTA_BYTES;
};

export const sumSizes = (manifest: string): number => {
  try {
    return (JSON.parse(manifest) as { size?: number }[]).reduce((a, f) => a + (f.size ?? 0), 0);
  } catch {
    return 0;
  }
};

export const fmtBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

/** Bytes of the live (current) version of each of an email's sites. */
export async function liveUsage(env: Env, email: string): Promise<{ slug: string; bytes: number }[]> {
  const rows = await env.DB
    .prepare("SELECT s.slug AS slug, v.manifest AS manifest FROM sites s JOIN versions v ON v.id = s.current_version WHERE s.owner_email = ?")
    .bind(email)
    .all<{ slug: string; manifest: string }>();
  return rows.results.map((r) => ({ slug: r.slug, bytes: sumSizes(r.manifest) }));
}

/** The storage cap that applies to sites owned by `email`: anonymous sites get a smaller, per-site one. */
export const quotaFor = (env: Env, email: string): number => (email === ANON_EMAIL ? anonQuotaBytes(env) : quotaOf(env));

/** Other sites' bytes against the same cap. Anonymous sites each have their own cap, so nothing is "elsewhere". */
export const usedElsewhere = async (env: Env, email: string, slug: string): Promise<number> =>
  email === ANON_EMAIL ? 0 : (await liveUsage(env, email)).filter((u) => u.slug !== slug).reduce((a, u) => a + u.bytes, 0);

export const quotaMessage = (env: Env, elsewhere: number, needed: number, email = ""): string =>
  email === ANON_EMAIL
    ? `storage limit: an anonymous site can hold ${fmtBytes(anonQuotaBytes(env))} and this one would need ${fmtBytes(needed)}. Sign in (omee login) for ${fmtBytes(quotaOf(env))} per account.`
    : `storage limit: one email can keep ${fmtBytes(quotaOf(env))} of live files across all its sites. Your other sites use ${fmtBytes(elsewhere)} and this site would need ${fmtBytes(needed)}.`;

/** Keep the live version plus the newest others; delete the rest so history cannot grow without bound. */
export async function pruneVersions(env: Env, slug: string): Promise<void> {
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

export async function activate(env: Env, site: Site, versionId: string, rules: object): Promise<void> {
  await env.DB
    .prepare("UPDATE sites SET current_version = ?, rules_json = ?, updated_at = ? WHERE slug = ?")
    .bind(versionId, JSON.stringify(rules), nowSec(), site.slug)
    .run();
  const fresh = await getSite(env, site.slug);
  if (fresh) await appDb(env, site.slug).syncPolicy(policyOf(fresh));
}

// -------------------------------------------------------------------- sites

export function randomSlug(): string {
  const adj = ["amber", "brisk", "calm", "dapper", "eager", "fuzzy", "gentle", "happy", "icy", "jolly", "keen", "lucid", "mellow", "nimble", "quiet", "rapid", "sunny", "tidy", "vivid", "witty"];
  const noun = ["harbor", "meadow", "falcon", "lantern", "orchid", "pebble", "river", "summit", "thicket", "voyage", "willow", "zephyr", "comet", "ember", "glacier", "island", "maple", "otter", "prairie", "quartz"];
  const pick = (a: string[]) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let suffix = "";
  for (const b of crypto.getRandomValues(new Uint8Array(4))) suffix += alphabet[b % alphabet.length];
  return `${pick(adj)}-${pick(noun)}-${suffix}`;
}

export async function createSite(env: Env, email: string, requested?: string): Promise<Result<{ slug: string; url: string }>> {
  const slug = requested?.trim() ? requested.trim() : undefined;
  if (slug !== undefined) {
    if (!SLUG_RE.test(slug)) return fail("invalid", "slug must match ^[a-z][a-z0-9-]{2,40}$");
    if (RESERVED_SLUGS.has(slug)) return fail("invalid", "that slug is reserved");
  }
  const owned = await env.DB.prepare("SELECT COUNT(*) AS c FROM sites WHERE owner_email = ?").bind(email).first<{ c: number }>();
  if ((owned?.c ?? 0) >= maxSitesPerUser(env)) return fail("quota_exceeded", `site limit reached: one account can have ${maxSitesPerUser(env)} sites. Delete one to make room.`);
  if (!(await hit(env.DB, `site:create:${email}`, 20, 3600))) return fail("rate_limited", "too many sites created, try again later");
  const now = nowSec();
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = slug ?? randomSlug();
    try {
      await env.DB.prepare("INSERT INTO sites (slug, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?)").bind(candidate, email, now, now).run();
      return ok({ slug: candidate, url: siteUrl(env, candidate) });
    } catch {
      if (slug) return fail("conflict", "that slug is taken");
    }
  }
  return fail("conflict", "could not allocate a slug, try again");
}

// ---------------------------------------------------------------- anonymous

const ANON_WORDS = {
  a: ["amber", "brisk", "calm", "dapper", "eager", "fuzzy", "gentle", "happy", "icy", "jolly", "keen", "lucid", "mellow", "nimble", "quiet", "rapid", "sunny", "tidy", "vivid", "witty", "bold", "breezy", "cosmic", "crisp", "dusty", "fancy", "golden", "hazy", "ivory", "lively", "misty", "noble", "olive", "plucky", "rustic", "silver", "swift", "teal", "velvet", "wild"],
  b: ["bright", "cozy", "daring", "earthy", "fluffy", "grand", "humble", "inky", "jade", "kind", "lunar", "mossy", "neat", "opal", "proud", "quirky", "rosy", "salty", "tiny", "upbeat", "vast", "warm", "young", "zesty", "ample", "bouncy", "clever", "dreamy", "fresh", "glossy", "hardy", "jazzy", "lofty", "merry", "peppy", "royal", "sleek", "stormy", "trusty", "woolly"],
  n: ["harbor", "meadow", "falcon", "lantern", "orchid", "pebble", "river", "summit", "thicket", "voyage", "willow", "zephyr", "comet", "ember", "glacier", "island", "maple", "otter", "prairie", "quartz", "badger", "canyon", "dolphin", "forest", "garden", "heron", "juniper", "kettle", "lagoon", "marmot", "nebula", "puffin", "raven", "sparrow", "tundra", "walrus", "anchor", "beacon", "cedar", "delta"],
};

/** Three words, e.g. "calm-jade-otter". Anonymous sites never get a custom slug. */
export function randomAnonSlug(): string {
  const pick = (a: string[]) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
  return `${pick(ANON_WORDS.a)}-${pick(ANON_WORDS.b)}-${pick(ANON_WORDS.n)}`;
}

export interface AnonSite {
  slug: string;
  url: string;
  claimToken: string;
  claimUrl: string;
  expiresAt: number;
  limits: { quotaBytes: number; ttlHours: number };
}

/**
 * Creates a public site owned by nobody, deleted after 24 hours unless someone claims it.
 * The claim token is returned once and doubles as the bearer for publishing to this one site.
 */
export async function createAnonymousSite(env: Env, ip: string): Promise<Result<AnonSite>> {
  if (!(await hit(env.DB, `anon:ip:${ip}`, anonCreatesPerHour(env), 3600))) return fail("rate_limited", "too many anonymous sites from this address; sign in (omee login) or try again later");
  const now = nowSec();
  const live = await env.DB.prepare("SELECT COUNT(*) AS c FROM sites WHERE owner_email = ? AND expires_at > ?").bind(ANON_EMAIL, now).first<{ c: number }>();
  if ((live?.c ?? 0) >= anonMaxLive(env)) return fail("quota_exceeded", "anonymous publishing is at capacity right now; sign in (omee login) or try again later");
  await env.DB.prepare("INSERT OR IGNORE INTO users (email, created_at) VALUES (?, ?)").bind(ANON_EMAIL, now).run();
  const token = `${ANON_TOKEN_PREFIX}${randomToken(32)}`;
  const expiresAt = now + ANON_TTL_SEC;
  for (let attempt = 0; attempt < 8; attempt++) {
    const slug = randomAnonSlug();
    try {
      await env.DB
        .prepare("INSERT INTO sites (slug, owner_email, created_at, updated_at, expires_at, claim_hash) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(slug, ANON_EMAIL, now, now, expiresAt, await sha256Hex(token))
        .run();
      await env.DB.prepare("INSERT INTO anon_creations (ip, slug, created_at) VALUES (?, ?, ?)").bind(ip, slug, now).run().catch(() => undefined);
      return ok({
        slug,
        url: siteUrl(env, slug),
        claimToken: token,
        claimUrl: `${rootOrigin(env)}/claim/${token}`,
        expiresAt,
        limits: { quotaBytes: anonQuotaBytes(env), ttlHours: ANON_TTL_SEC / 3600 },
      });
    } catch {
      /* slug collision (including with an expired row not yet swept): try another */
    }
  }
  return fail("conflict", "could not allocate a slug, try again");
}

/** The unclaimed site a claim token belongs to, or null (wrong token, already claimed, or expired). */
export async function siteByClaimToken(env: Env, token: string): Promise<Site | null> {
  if (!token.startsWith(ANON_TOKEN_PREFIX) || token.length > 120) return null;
  const row = await env.DB.prepare("SELECT slug FROM sites WHERE claim_hash = ? AND expires_at > ?").bind(await sha256Hex(token), nowSec()).first<{ slug: string }>();
  return row ? getSite(env, row.slug) : null;
}

/** Makes `email` the owner and removes the expiry. Same site count and storage limits as any account. */
export async function claimSite(env: Env, email: string, token: string, expectSlug?: string): Promise<Result<{ slug: string; url: string }>> {
  const site = await siteByClaimToken(env, token);
  if (!site || (expectSlug !== undefined && site.slug !== expectSlug)) return fail("not_found", "this claim link is invalid, already used, or the site has expired");
  const owned = await env.DB.prepare("SELECT COUNT(*) AS c FROM sites WHERE owner_email = ?").bind(email).first<{ c: number }>();
  if ((owned?.c ?? 0) >= maxSitesPerUser(env)) return fail("quota_exceeded", `site limit reached: one account can have ${maxSitesPerUser(env)} sites. Delete one to make room, then claim again.`);
  const used = (await liveUsage(env, ANON_EMAIL)).find((u) => u.slug === site.slug)?.bytes ?? 0;
  const elsewhere = await usedElsewhere(env, email, site.slug);
  if (elsewhere + used > quotaOf(env)) return fail("too_large", quotaMessage(env, elsewhere, used));
  const res = await env.DB
    .prepare("UPDATE sites SET owner_email = ?, expires_at = NULL, claim_hash = NULL, policy_version = policy_version + 1, updated_at = ? WHERE slug = ? AND claim_hash = ? AND expires_at > ?")
    .bind(email, nowSec(), site.slug, await sha256Hex(token), nowSec())
    .run();
  if (res.meta.changes !== 1) return fail("not_found", "this claim link is invalid, already used, or the site has expired");
  const fresh = await getSite(env, site.slug);
  if (fresh) await appDb(env, site.slug).syncPolicy(policyOf(fresh));
  return ok({ slug: site.slug, url: siteUrl(env, site.slug) });
}

/** Deletes every anonymous site past its expiry (files, data, rows). Run hourly; reads already treat them as gone. */
export async function sweepExpired(env: Env): Promise<number> {
  const rows = await env.DB.prepare("SELECT slug FROM sites WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT 200").bind(nowSec()).all<{ slug: string }>();
  let n = 0;
  for (const r of rows.results) {
    try {
      await deleteSite(env, { slug: r.slug });
      n++;
    } catch (e) {
      console.log(`[sweep] could not delete an expired site: ${e instanceof Error ? e.message : "unknown"}`);
    }
  }
  return n;
}

/** Removes D1 rows, the R2 prefix and the AppDB data. The caller has already checked ownership. */
export async function deleteSite(env: Env, site: { slug: string }): Promise<void> {
  await deletePrefix(env.SITES, `sites/${site.slug}/`);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM versions WHERE slug = ?").bind(site.slug),
    env.DB.prepare("DELETE FROM magic_links WHERE slug = ? AND purpose = 'site'").bind(site.slug),
    env.DB.prepare("DELETE FROM oauth_states WHERE slug = ?").bind(site.slug),
    env.DB.prepare("DELETE FROM sites WHERE slug = ?").bind(site.slug),
  ]);
  await appDb(env, site.slug).destroy();
}

export async function restoreVersion(env: Env, site: Site, versionId: string): Promise<Result<{ versionId: string; url: string }>> {
  const v = await env.DB
    .prepare("SELECT id, manifest FROM versions WHERE id = ? AND slug = ? AND finalized_at IS NOT NULL")
    .bind(versionId, site.slug)
    .first<{ id: string; manifest: string }>();
  if (!v) return fail("not_found", "no such version");
  const elsewhere = await usedElsewhere(env, site.owner_email, site.slug);
  if (elsewhere + sumSizes(v.manifest) > quotaFor(env, site.owner_email)) return fail("too_large", quotaMessage(env, elsewhere, sumSizes(v.manifest), site.owner_email));
  let rules: object = {};
  const files = JSON.parse(v.manifest) as ManifestFile[];
  if (files.some((f) => f.path === ".omee/app.json")) {
    const obj = await env.SITES.get(`sites/${site.slug}/${v.id}/.omee/app.json`);
    const r = parseManifest(obj ? await obj.text() : "");
    if (!r.ok) return fail("invalid", r.message);
    rules = r.manifest;
  }
  await activate(env, site, v.id, rules);
  return ok({ versionId: v.id, url: siteUrl(env, site.slug) });
}

export const MAX_PAGE_BYTES = 512 * 1024;

/**
 * Publishes `html` as the whole site (a single index.html) from the dashboard, as a normal finalized version:
 * same quota check, activation and pruning as the API publish. Replaces the live version.
 */
export async function publishHtml(env: Env, site: Site, html: string): Promise<Result<{ versionId: string; url: string }>> {
  const bytes = new TextEncoder().encode(html);
  if (!html.trim()) return fail("invalid", "paste some HTML first");
  if (bytes.byteLength > MAX_PAGE_BYTES) return fail("too_large", `that page is ${fmtBytes(bytes.byteLength)}; pasted pages can be up to ${fmtBytes(MAX_PAGE_BYTES)}. Publish bigger sites from the command line.`);
  const elsewhere = await usedElsewhere(env, site.owner_email, site.slug);
  if (elsewhere + bytes.byteLength > quotaFor(env, site.owner_email)) return fail("too_large", quotaMessage(env, elsewhere, bytes.byteLength, site.owner_email));
  const file: ManifestFile = { path: "index.html", size: bytes.byteLength, sha256: await sha256Hex(bytes), contentType: "text/html; charset=utf-8" };
  const versionId = ulid();
  await env.SITES.put(`sites/${site.slug}/${versionId}/index.html`, bytes, { httpMetadata: { contentType: file.contentType } });
  const now = nowSec();
  await env.DB
    .prepare("INSERT INTO versions (id, slug, manifest, created_at, finalized_at) VALUES (?, ?, ?, ?, ?)")
    .bind(versionId, site.slug, JSON.stringify([file]), now, now)
    .run();
  await activate(env, site, versionId, {}); // a pasted page has no data rules
  await pruneVersions(env, site.slug);
  return ok({ versionId, url: siteUrl(env, site.slug) });
}

/** The page a site shows until its owner publishes something. Self-contained: no scripts, no external requests. */
export function starterPage(slug: string): string {
  const name = slug.replace(/[&<>"']/g, "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:18px/1.6 system-ui,sans-serif;background:#faf8f5;color:#1d1b19}
main{max-width:32rem;padding:2rem}
h1{font-size:2rem;margin:0 0 .5rem}
p{margin:.5rem 0;color:#57524c}
</style>
</head>
<body>
<main>
<h1>${name}</h1>
<p>This site is live and ready for its first page.</p>
<p>The owner can replace this from the site's page in the omee dashboard.</p>
</main>
</body>
</html>
`;
}

// ------------------------------------------------------------------- access

export const AccessInput = z.object({
  mode: z.enum(["public", "restricted"]),
  allowedEmails: z.array(z.string()).max(200).optional(),
  allowedDomains: z.array(z.string()).max(20).optional(),
  methods: z.array(z.enum(["magic", "otp", "password", "google"])).optional(),
  /** The site's shared password (8 to 200 characters). Omit to keep the current one. */
  password: z.string().min(8, "password must be at least 8 characters").max(200, "password must be at most 200 characters").optional(),
  notify: z.boolean().optional(),
});
export type AccessInputT = z.infer<typeof AccessInput>;

/**
 * Turns the "Built with omee" badge on or off. Takes effect on the next page request; no republish.
 * Anonymous sites always show it: claiming the site is what unlocks this setting.
 */
export async function setBadge(env: Env, site: Site, on: unknown): Promise<Result<Site>> {
  if (typeof on !== "boolean") return fail("invalid", "badge must be true or false");
  if (site.expires_at !== null) return fail("forbidden", "anonymous sites always show the omee badge; claim the site to turn it off");
  await env.DB.prepare("UPDATE sites SET badge = ?, updated_at = ? WHERE slug = ?").bind(on ? 1 : 0, nowSec(), site.slug).run();
  return ok({ ...site, badge: on });
}

/**
 * Replaces the site's access settings. Same validation for the API and the dashboard. Bumps
 * policy_version, which signs everyone out and closes sockets issued under the old policy.
 */
export async function setAccess(env: Env, ctx: WaitCtx | null, site: Site, input: unknown): Promise<Result<Site>> {
  const p = AccessInput.safeParse(input);
  if (!p.success) return fail("invalid", `bad request: ${p.error.issues[0]?.message ?? "invalid"} (max 200 emails, 20 domains)`);

  let emails = site.allowed_emails;
  if (p.data.allowedEmails) {
    emails = [...new Set(p.data.allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const bad = emails.find((e) => !EMAIL_RE.test(e) || e.length > 254);
    if (bad !== undefined) return fail("invalid", `invalid email: ${bad.slice(0, 80)}`);
  }
  let domains = site.allowed_domains;
  if (p.data.allowedDomains) {
    domains = [...new Set(p.data.allowedDomains.map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
    const bad = domains.find((d) => !DOMAIN_RE.test(d));
    if (bad !== undefined) return fail("invalid", `invalid domain: ${bad.slice(0, 80)}`);
  }
  let methods: AuthMethod[] = site.auth_methods;
  if (p.data.methods) {
    methods = AUTH_METHODS.filter((m) => p.data.methods!.includes(m));
    if (!methods.length) return fail("invalid", "methods must include at least one of magic, otp, password, google");
  }
  // The password method needs a password: a new one in this request, or the one already stored.
  let credential: { salt: string; hash: string } | null | undefined; // undefined keeps the stored one
  if (methods.includes("password")) {
    if (p.data.password) credential = await newPasswordHash(p.data.password);
    else if (!site.has_password) return fail("invalid", "set a password to turn on password sign-in");
  } else {
    credential = null; // method off: the password is forgotten
  }

  const pw = credential === undefined ? "" : ", password_hash = ?, password_salt = ?";
  const pwBinds = credential === undefined ? [] : [credential?.hash ?? null, credential?.salt ?? null];
  await env.DB
    .prepare(`UPDATE sites SET mode = ?, allowed_emails = ?, allowed_domains = ?, auth_methods = ?${pw}, policy_version = policy_version + 1, updated_at = ? WHERE slug = ?`)
    .bind(p.data.mode, JSON.stringify(emails), JSON.stringify(domains), JSON.stringify(methods), ...pwBinds, nowSec(), site.slug)
    .run();
  const fresh = (await getSite(env, site.slug))!;
  await appDb(env, site.slug).syncPolicy(policyOf(fresh));

  if (p.data.notify) {
    const added = emails.filter((e) => !site.allowed_emails.includes(e));
    const sender = pickSender(env);
    const msg = inviteEmail(site.slug, siteUrl(env, site.slug));
    const work = Promise.all(added.map((to) => sender.send({ to, ...msg }).catch(() => undefined))).then(() => undefined);
    if (ctx) ctx.waitUntil(work);
    else await work;
  }
  return ok(fresh);
}

// --------------------------------------------------------------------- keys

export interface KeyRow {
  id: string;
  label: string;
  prefix: string;
  createdAt: number;
  lastUsedAt: number | null;
  status: "active" | "revoked";
}

export async function listKeys(env: Env, email: string): Promise<KeyRow[]> {
  const rows = await env.DB
    .prepare("SELECT id, label, prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE email = ? ORDER BY created_at DESC, id DESC")
    .bind(email)
    .all<{ id: string; label: string; prefix: string; created_at: number; last_used_at: number | null; revoked_at: number | null }>();
  return rows.results.map((r) => ({
    id: r.id,
    label: r.label,
    prefix: r.prefix,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    status: r.revoked_at === null ? "active" : "revoked",
  }));
}

const activeKeys = async (env: Env, email: string): Promise<number> =>
  (await env.DB.prepare("SELECT COUNT(*) AS c FROM api_keys WHERE email = ? AND revoked_at IS NULL").bind(email).first<{ c: number }>())?.c ?? 0;

/**
 * `explicit` keys (dashboard, POST /v1/keys) are refused past the quota and rate limited.
 * Login-created keys (CLI code, device flow) never fail on quota: the oldest key is retired instead,
 * so signing in on a new machine always works.
 */
export async function createKey(
  env: Env,
  email: string,
  rawLabel: string,
  opts: { explicit: boolean },
): Promise<Result<{ id: string; apiKey: string; prefix: string; label: string }>> {
  const label = rawLabel.trim();
  if (opts.explicit) {
    if (label.length < 1 || label.length > 40 || /[\u0000-\u001f]/.test(label)) return fail("invalid", "label must be 1 to 40 characters");
    if (!(await hit(env.DB, `key:create:${email}`, 10, 3600))) return fail("rate_limited", "too many keys created, try again later");
    if ((await activeKeys(env, email)) >= maxKeysPerUser(env)) return fail("quota_exceeded", `key limit reached: up to ${maxKeysPerUser(env)} active keys. Revoke one first.`);
  } else if ((await activeKeys(env, email)) >= maxKeysPerUser(env)) {
    await env.DB
      .prepare("UPDATE api_keys SET revoked_at = ? WHERE id = (SELECT id FROM api_keys WHERE email = ? AND revoked_at IS NULL ORDER BY (label = 'cli') DESC, created_at ASC, id ASC LIMIT 1)")
      .bind(nowSec(), email)
      .run();
  }
  const secret = randomToken(32);
  const apiKey = `omee_${secret}`;
  const prefix = secret.slice(0, 8);
  const id = ulid();
  await env.DB
    .prepare("INSERT INTO api_keys (id, email, key_hash, created_at, label, prefix) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, email, await sha256Hex(apiKey), nowSec(), label, prefix)
    .run();
  return ok({ id, apiKey, prefix, label });
}

export async function revokeKey(env: Env, email: string, id: string): Promise<Result<{ id: string }>> {
  const row = await env.DB.prepare("SELECT id FROM api_keys WHERE id = ? AND email = ?").bind(id, email).first<{ id: string }>();
  if (!row) return fail("not_found", "no such key");
  await env.DB.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(nowSec(), id).run();
  return ok({ id });
}
