/**
 * Operator usage panel at ROOT_DOMAIN/admin. Read-only. Visible only to a signed-in account whose
 * email is listed in ADMIN_LOGINS (comma separated; falls back to ADMIN_EMAIL when unset); everyone else gets the ordinary not-found page.
 * Renders HTML body fragments; dashboard.ts wraps them in the page layout.
 */
import { ANON_EMAIL, nowSec, siteUrl } from "./config";
import { appDb } from "./data-routes";
import { escapeHtml } from "./email";
import { fmtBytes, sumSizes } from "./services";
import type { Env } from "./types";

const esc = escapeHtml;
const when = (sec: number | null | undefined): string => (sec ? `${new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : "never");

export function isAdmin(env: Env, email: string): boolean {
  const list = (env.ADMIN_LOGINS?.trim() || env.ADMIN_EMAIL || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return list.includes(email.toLowerCase());
}

const stat = (k: string, v: string | number): string => `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(String(v))}</div></div>`;
const table = (head: string[], rows: string[][], empty: string): string =>
  rows.length
    ? `<div class="scroll"><table class="stack"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((cell, i) => `<td data-label="${esc(head[i])}">${cell}</td>`).join("")}</tr>`)
        .join("")}</tbody></table></div>`
    : `<div class="empty"><b>${esc(empty)}</b></div>`;

const TABS: [string, string][] = [
  ["/admin", "Users"],
  ["/admin/anonymous", "Anonymous"],
  ["/admin/sites", "All sites"],
];
const tabsHtml = (active: string): string =>
  `<div class="head"><h1>Admin</h1></div><nav class="tabs" aria-label="Admin sections">${TABS.map(([p, l]) => `<a href="${p}"${p === active ? ' class="on" aria-current="page"' : ""}>${l}</a>`).join("")}</nav>`;

const userLink = (email: string): string => (email === ANON_EMAIL ? '<span class="mut">anonymous</span>' : `<a href="/admin/users/${encodeURIComponent(email)}">${esc(email)}</a>`);
const siteLink = (slug: string): string => `<a href="/admin/sites/${encodeURIComponent(slug)}">${esc(slug)}</a>`;
const ipLink = (ip: string | null): string => (ip ? `<a href="/admin/anonymous/${encodeURIComponent(ip)}"><code>${esc(ip)}</code></a>` : '<span class="mut">unknown</span>');

interface SiteRow {
  slug: string;
  owner_email: string;
  mode: string;
  created_at: number;
  updated_at: number;
  expires_at: number | null;
  ip: string | null;
  manifest: string | null;
}

/** Every site with its creator IP (anonymous only) and live manifest. */
async function siteRows(env: Env, where = "", bind: unknown[] = [], limit = 5000): Promise<SiteRow[]> {
  const r = await env.DB
    .prepare(
      `SELECT s.slug, s.owner_email, s.mode, s.created_at, s.updated_at, s.expires_at, v.manifest AS manifest,
        (SELECT a.ip FROM anon_creations a WHERE a.slug = s.slug AND a.created_at = s.created_at LIMIT 1) AS ip
       FROM sites s LEFT JOIN versions v ON v.id = s.current_version ${where} ORDER BY s.created_at DESC LIMIT ${limit}`,
    )
    .bind(...bind)
    .all<SiteRow>();
  return r.results;
}
const bytesOf = (r: SiteRow): number => (r.manifest ? sumSizes(r.manifest) : 0);
const isLiveAnon = (r: SiteRow, now: number): boolean => r.owner_email === ANON_EMAIL && (r.expires_at ?? 0) > now;

function sitesTable(rows: SiteRow[], now: number): string {
  return table(
    ["Site", "Owner", "IP", "Storage", "Access", "Created", "Status"],
    rows.map((r) => [
      siteLink(r.slug),
      userLink(r.owner_email),
      r.owner_email === ANON_EMAIL || r.ip ? ipLink(r.ip) : "—",
      esc(fmtBytes(bytesOf(r))),
      esc(r.mode),
      esc(when(r.created_at)),
      r.owner_email === ANON_EMAIL ? ((r.expires_at ?? 0) > now ? `<span class="pill">expires ${esc(when(r.expires_at))}</span>` : '<span class="pill">expired</span>') : '<span class="pill ok">live</span>',
    ]),
    "No sites",
  );
}

// ------------------------------------------------------------------ users

async function users(env: Env): Promise<string> {
  const now = nowSec();
  const [u, sites, keys] = await Promise.all([
    env.DB.prepare("SELECT email, created_at FROM users WHERE email != ? ORDER BY created_at DESC").bind(ANON_EMAIL).all<{ email: string; created_at: number }>(),
    siteRows(env, "WHERE s.owner_email != ?", [ANON_EMAIL]),
    env.DB.prepare("SELECT email, COUNT(*) AS n, MAX(last_used_at) AS last FROM api_keys WHERE revoked_at IS NULL GROUP BY email").all<{ email: string; n: number; last: number | null }>(),
  ]);
  const per = new Map<string, { sites: number; bytes: number; last: number }>();
  for (const s of sites) {
    const p = per.get(s.owner_email) ?? { sites: 0, bytes: 0, last: 0 };
    p.sites++;
    p.bytes += bytesOf(s);
    p.last = Math.max(p.last, s.updated_at);
    per.set(s.owner_email, p);
  }
  const keyBy = new Map(keys.results.map((k) => [k.email, k]));
  const anon = await siteRows(env, "WHERE s.owner_email = ?", [ANON_EMAIL]);
  const totalBytes = sites.reduce((a, s) => a + bytesOf(s), 0);
  const rows = u.results.map((x) => {
    const p = per.get(x.email);
    const k = keyBy.get(x.email);
    return [userLink(x.email), esc(when(x.created_at)), String(p?.sites ?? 0), esc(fmtBytes(p?.bytes ?? 0)), String(k?.n ?? 0), esc(k?.last ? when(k.last) : "never")];
  });
  return `${tabsHtml("/admin")}<div class="stats">${stat("Signed-up users", u.results.length)}${stat("Their sites", sites.length)}${stat("Their storage", fmtBytes(totalBytes))}${stat("Live anonymous sites", anon.filter((a) => isLiveAnon(a, now)).length)}</div>${table(["User", "Signed up", "Sites", "Storage", "Active keys", "Key last used"], rows, "No users yet")}`;
}

async function user(env: Env, email: string): Promise<string | null> {
  const u = await env.DB.prepare("SELECT email, created_at FROM users WHERE email = ? AND email != ?").bind(email, ANON_EMAIL).first<{ email: string; created_at: number }>();
  if (!u) return null;
  const sites = await siteRows(env, "WHERE s.owner_email = ?", [email]);
  const keys = await env.DB.prepare("SELECT COUNT(*) AS n, MAX(last_used_at) AS last FROM api_keys WHERE email = ? AND revoked_at IS NULL").bind(email).first<{ n: number; last: number | null }>();
  return `<p class="crumb"><a href="/admin">Admin</a> / ${esc(email)}</p><div class="head"><h1>${esc(email)}</h1></div><div class="stats">${stat("Signed up", when(u.created_at))}${stat("Sites", sites.length)}${stat("Storage", fmtBytes(sites.reduce((a, s) => a + bytesOf(s), 0)))}${stat("Active keys", keys?.n ?? 0)}${stat("Key last used", keys?.last ? when(keys.last) : "never")}</div><h2>Sites</h2>${sitesTable(sites, nowSec())}`;
}

// -------------------------------------------------------------- anonymous

async function anonymous(env: Env): Promise<string> {
  const now = nowSec();
  const log = await env.DB
    .prepare(
      `SELECT a.ip AS ip, a.created_at AS at, s.owner_email AS owner, s.expires_at AS expires, v.manifest AS manifest
       FROM anon_creations a LEFT JOIN sites s ON s.slug = a.slug AND s.created_at = a.created_at LEFT JOIN versions v ON v.id = s.current_version
       ORDER BY a.created_at DESC LIMIT 50000`,
    )
    .all<{ ip: string; at: number; owner: string | null; expires: number | null; manifest: string | null }>();
  const by = new Map<string, { total: number; live: number; claimed: number; bytes: number; first: number; last: number }>();
  for (const r of log.results) {
    const g = by.get(r.ip) ?? { total: 0, live: 0, claimed: 0, bytes: 0, first: r.at, last: r.at };
    g.total++;
    g.first = Math.min(g.first, r.at);
    g.last = Math.max(g.last, r.at);
    if (r.owner === ANON_EMAIL && (r.expires ?? 0) > now) {
      g.live++;
      g.bytes += r.manifest ? sumSizes(r.manifest) : 0;
    } else if (r.owner && r.owner !== ANON_EMAIL) g.claimed++;
    by.set(r.ip, g);
  }
  const rows = [...by.entries()].sort((a, b) => b[1].last - a[1].last).map(([ip, g]) => [ipLink(ip), String(g.total), String(g.live), String(g.claimed), esc(fmtBytes(g.bytes)), esc(when(g.first)), esc(when(g.last))]);
  const orphan = (await siteRows(env, "WHERE s.owner_email = ? AND NOT EXISTS (SELECT 1 FROM anon_creations a WHERE a.slug = s.slug AND a.created_at = s.created_at)", [ANON_EMAIL])).filter((r) => isLiveAnon(r, now));
  if (orphan.length) rows.push([ipLink(null), String(orphan.length), String(orphan.length), "0", esc(fmtBytes(orphan.reduce((a, r) => a + bytesOf(r), 0))), "—", "—"]);
  const total = [...by.values()].reduce((a, g) => a + g.total, 0) + orphan.length;
  const live = [...by.values()].reduce((a, g) => a + g.live, 0) + orphan.length;
  return `${tabsHtml("/admin/anonymous")}<div class="stats">${stat("Distinct IPs", by.size)}${stat("Anonymous sites created", total)}${stat("Live now", live)}</div><p class="mut">Created counts every anonymous site ever published from that address, including swept and claimed ones. "Unknown" is sites made before IP logging started.</p>${table(["IP", "Created", "Live", "Claimed", "Live storage", "First seen", "Last seen"], rows, "No anonymous sites yet")}`;
}

async function anonymousIp(env: Env, ip: string): Promise<string> {
  const now = nowSec();
  const known = ip !== "unknown";
  const rows = known
    ? await siteRows(env, "WHERE EXISTS (SELECT 1 FROM anon_creations a WHERE a.ip = ? AND a.slug = s.slug AND a.created_at = s.created_at)", [ip])
    : (await siteRows(env, "WHERE s.owner_email = ? AND NOT EXISTS (SELECT 1 FROM anon_creations a WHERE a.slug = s.slug AND a.created_at = s.created_at)", [ANON_EMAIL]));
  const made = known ? ((await env.DB.prepare("SELECT COUNT(*) AS c FROM anon_creations WHERE ip = ?").bind(ip).first<{ c: number }>())?.c ?? 0) : rows.length;
  return `<p class="crumb"><a href="/admin/anonymous">Anonymous</a> / ${esc(ip)}</p><div class="head"><h1>${esc(ip)}</h1></div><div class="stats">${stat("Sites ever created", made)}${stat("Still present", rows.length)}${stat("Live now", rows.filter((r) => isLiveAnon(r, now)).length)}${stat("Storage", fmtBytes(rows.reduce((a, r) => a + bytesOf(r), 0)))}</div><h2>Sites still present</h2>${sitesTable(rows, now)}`;
}

// ------------------------------------------------------------------ sites

async function allSites(env: Env, q: string): Promise<string> {
  const now = nowSec();
  const rows = await siteRows(env);
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => `${r.slug} ${r.owner_email} ${r.ip ?? ""}`.toLowerCase().includes(needle)) : rows;
  return `${tabsHtml("/admin/sites")}<div class="stats">${stat("Sites", rows.length)}${stat("Total storage", fmtBytes(rows.reduce((a, r) => a + bytesOf(r), 0)))}</div><form method="get" action="/admin/sites" class="row"><input name="q" value="${esc(q)}" placeholder="Filter by slug, owner or IP"><button class="alt sm" type="submit">Filter</button></form>${sitesTable(shown.slice(0, 500), now)}${shown.length > 500 ? `<p class="mut">Showing 500 of ${shown.length}. Narrow the filter.</p>` : ""}`;
}

async function site(env: Env, slug: string): Promise<string | null> {
  const s = await env.DB
    .prepare("SELECT slug, owner_email, mode, created_at, updated_at, expires_at, current_version, badge, policy_version FROM sites WHERE slug = ?")
    .bind(slug)
    .first<{ slug: string; owner_email: string; mode: string; created_at: number; updated_at: number; expires_at: number | null; current_version: string | null; badge: number; policy_version: number }>();
  if (!s) return null;
  const now = nowSec();
  const ip = (await env.DB.prepare("SELECT ip FROM anon_creations WHERE slug = ? AND created_at = ?").bind(slug, s.created_at).first<{ ip: string }>())?.ip ?? null;
  const vs = await env.DB.prepare("SELECT id, manifest, created_at, finalized_at FROM versions WHERE slug = ? ORDER BY id DESC LIMIT 200").bind(slug).all<{ id: string; manifest: string; created_at: number; finalized_at: number | null }>();
  const live = vs.results.find((v) => v.id === s.current_version);
  const files = (() => {
    try {
      return live ? (JSON.parse(live.manifest) as { path: string; size: number; contentType: string }[]) : [];
    } catch {
      return [];
    }
  })();
  const liveBytes = live ? sumSizes(live.manifest) : 0;
  const allBytes = vs.results.reduce((a, v) => a + sumSizes(v.manifest), 0);
  let cols: { col: string; count: number }[] = [];
  try {
    cols = await appDb(env, slug).collections();
  } catch {
    /* data store unreachable: show none */
  }
  const anon = s.owner_email === ANON_EMAIL;
  const status = anon ? ((s.expires_at ?? 0) > now ? `expires ${when(s.expires_at)}` : "expired, awaiting sweep") : s.expires_at ? "claimed" : "permanent";
  return `<p class="crumb"><a href="/admin/sites">All sites</a> / ${esc(slug)}</p><div class="head"><h1>${esc(slug)}</h1><div class="row"><a class="btn alt sm" href="${esc(siteUrl(env, slug))}" rel="noreferrer">Open site</a></div></div>
<div class="stats">${stat("Owner", anon ? "anonymous" : s.owner_email)}${stat("Creator IP", ip ?? (anon ? "unknown" : "n/a"))}${stat("Live storage", fmtBytes(liveBytes))}${stat("All versions", fmtBytes(allBytes))}${stat("Versions", vs.results.length)}${stat("Documents", cols.reduce((a, c) => a + c.count, 0))}</div>
<div class="card"><h2>Details</h2><p>Owner: ${userLink(s.owner_email)}${ip ? ` · IP: ${ipLink(ip)}` : ""}<br>Access: ${esc(s.mode)} · Badge: ${s.badge ? "on" : "off"} · Status: ${esc(status)}<br>Created ${esc(when(s.created_at))} · Updated ${esc(when(s.updated_at))}</p></div>
<h2>Live files</h2>${table(["Path", "Type", "Size"], files.map((f) => [`<code>${esc(f.path)}</code>`, esc(f.contentType ?? ""), esc(fmtBytes(f.size ?? 0))]), "Nothing published")}
<h2>Data collections</h2>${table(["Collection", "Documents"], cols.map((c) => [`<code>${esc(c.col)}</code>`, String(c.count)]), "No data stored")}
<h2>Versions</h2>${table(["Version", "Created", "Size", ""], vs.results.map((v) => [`<code>${esc(v.id)}</code>`, esc(when(v.created_at)), esc(fmtBytes(sumSizes(v.manifest))), v.id === s.current_version ? '<span class="pill ok">live</span>' : v.finalized_at ? "" : '<span class="pill">unfinished</span>']), "No versions")}`;
}

/** Route /admin/*. `segs` is the decoded path after "/admin". Null = not found. */
export async function adminBody(env: Env, segs: string[], url: URL): Promise<{ title: string; body: string } | null> {
  const [a, b] = segs;
  const done = (title: string, body: string | null) => (body === null ? null : { title, body });
  if (!a) return done("Admin", await users(env));
  if (a === "users" && b && segs.length === 2) return done("Admin user", await user(env, b.toLowerCase()));
  if (a === "anonymous" && segs.length === 1) return done("Admin anonymous", await anonymous(env));
  if (a === "anonymous" && b && segs.length === 2) return done("Admin IP", await anonymousIp(env, b));
  if (a === "sites" && segs.length === 1) return done("Admin sites", await allSites(env, url.searchParams.get("q") ?? ""));
  if (a === "sites" && b && segs.length === 2) return done("Admin site", await site(env, b));
  return null;
}
