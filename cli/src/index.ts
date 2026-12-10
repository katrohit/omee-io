#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

class CliError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const HOME = process.env.OMEE_HOME ?? path.join(homedir(), ".omee");
const DEFAULT_API = "https://api.omee.io";
const BOOLEAN_FLAGS = new Set(["notify", "help", "web"]);

// ------------------------------------------------------------------ args

interface Args {
  pos: string[];
  flags: Record<string, string | true>;
}

function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = (eq === -1 ? a.slice(2) : a.slice(2, eq)).trim();
      if (eq !== -1) flags[name] = a.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(name)) flags[name] = true;
      else {
        const next = argv[++i];
        if (next === undefined) throw new CliError("usage", `--${name} needs a value`);
        flags[name] = next;
      }
    } else pos.push(a);
  }
  return { pos, flags };
}

const flag = (a: Args, n: string): string | undefined => (typeof a.flags[n] === "string" ? (a.flags[n] as string) : undefined);
const need = (v: string | undefined, what: string): string => {
  if (!v) throw new CliError("usage", `missing ${what}`);
  return v;
};

// ---------------------------------------------------------------- config

async function apiBase(): Promise<string> {
  if (process.env.OMEE_API) return process.env.OMEE_API.replace(/\/+$/, "");
  try {
    const c = JSON.parse(await readFile(path.join(HOME, "config.json"), "utf8"));
    if (typeof c.apiBase === "string") return c.apiBase.replace(/\/+$/, "");
  } catch {
    /* no config */
  }
  return DEFAULT_API;
}

/** `OMEE_API_KEY` wins over the saved credentials file, so CI and sandboxed agents need no `omee login`. */
async function readKey(): Promise<string> {
  const fromEnv = process.env.OMEE_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    return (await readFile(path.join(HOME, "credentials"), "utf8")).trim();
  } catch {
    throw new CliError("not_logged_in", "not logged in: run `omee login <email>`, or set OMEE_API_KEY");
  }
}

async function haveKey(): Promise<boolean> {
  return readKey().then(
    () => true,
    () => false,
  );
}

async function saveKey(key: string): Promise<void> {
  await mkdir(HOME, { recursive: true, mode: 0o700 });
  const file = path.join(HOME, "credentials");
  await writeFile(file, key + "\n", { mode: 0o600 });
  await chmod(file, 0o600);
}

// ------------------------------------------------------------------ http

interface CallOpts {
  /** Bearer to use instead of the saved key (an anonymous site's claim token). */
  token?: string;
  json?: unknown;
  body?: Uint8Array;
  headers?: Record<string, string>;
  auth?: boolean;
}

async function call(method: string, p: string, o: CallOpts = {}): Promise<any> {
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.auth !== false) headers.authorization = `Bearer ${o.token ?? (await readKey())}`;
  let body: BodyInit | undefined;
  if (o.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(o.json);
  } else if (o.body) body = o.body as unknown as BodyInit;
  let res: Response;
  try {
    res = await fetch((await apiBase()) + p, { method, headers, body });
  } catch (e) {
    throw new CliError("network_error", `could not reach ${await apiBase()}: ${(e as Error).message}`);
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) throw new CliError(data?.error?.code ?? `http_${res.status}`, data?.error?.message ?? (text.slice(0, 200) || res.statusText));
  return data;
}

const enc = (s: string) => encodeURIComponent(s);
const encPath = (p: string) => p.split("/").map(enc).join("/");

// -------------------------------------------------------------- publish

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json",
  map: "application/json",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  pdf: "application/pdf",
  wasm: "application/wasm",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  webm: "video/webm",
};
const contentType = (p: string) => TYPES[path.extname(p).slice(1).toLowerCase()] ?? "application/octet-stream";

const SKIP_DIRS = new Set([".git", "node_modules"]);
const SKIP_FILES = new Set([".DS_Store"]);

async function walk(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      out.push(...(await walk(root, r)));
    } else if (e.isFile() && !SKIP_FILES.has(e.name) && r !== ".omee/state.json") out.push(r);
  }
  return out;
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

async function cmdPublish(a: Args): Promise<void> {
  const dir = path.resolve(a.pos[0] ?? ".");
  if (!(await lstat(dir).catch(() => null))?.isDirectory()) throw new CliError("usage", `not a directory: ${dir}`);
  const statePath = path.join(dir, ".omee", "state.json");
  let slug = flag(a, "slug");
  let state: { slug?: string; claimToken?: string; claimUrl?: string; expiresAt?: number } = {};
  try {
    state = JSON.parse(await readFile(statePath, "utf8"));
  } catch {
    /* first publish */
  }
  if (!slug) slug = state.slug;
  const rels = (await walk(dir)).sort();
  if (rels.length === 0) throw new CliError("usage", "nothing to publish: the folder has no files");
  if (rels.length > 200) throw new CliError("too_large", `${rels.length} files; the limit is 200`);

  // Signed in: a leftover anonymous site from an earlier publish here is claimed into the account first.
  const loggedIn = await haveKey();
  if (loggedIn && state.claimToken && state.slug && (!slug || slug === state.slug)) {
    try {
      await call("POST", `/v1/sites/${enc(state.slug)}/claim`, { json: { claimToken: state.claimToken } });
      console.log(`claimed ${state.slug} into your account`);
    } catch (e) {
      if (!(e instanceof CliError) || e.code !== "not_found") throw e;
      slug = undefined; // expired or already claimed elsewhere: start a fresh site
    }
    state = slug ? { slug } : {};
  }

  // Not signed in: publish anonymously (public, 2 MB, deleted in 24 hours unless claimed).
  let token: string | undefined;
  if (!loggedIn) {
    if (flag(a, "slug")) throw new CliError("not_logged_in", "custom slugs need an account: run `omee login <email>`, or drop --slug to publish anonymously");
    token = state.claimToken;
    if (token && slug) {
      // An earlier anonymous site here may have expired or been claimed by now: then start a fresh one.
      await call("GET", `/v1/sites/${enc(slug)}`, { token }).catch(() => {
        token = undefined;
      });
    }
    if (!token || !slug) {
      const anon = await call("POST", "/v1/anonymous/sites", { auth: false, json: {} });
      slug = anon.slug as string;
      token = anon.claimToken as string;
      state = { slug, claimToken: token, claimUrl: anon.claimUrl, expiresAt: anon.expiresAt };
      console.log(`created anonymous site ${slug}`);
    }
  } else if (!slug) {
    const created = await call("POST", "/v1/sites", { json: {} });
    slug = created.slug as string;
    console.log(`created site ${slug}`);
  } else {
    // A requested slug that doesn't exist yet is claimed now. Someone else's slug gives a clear
    // `conflict` from the server; our own existing site is simply updated.
    try {
      await call("GET", `/v1/sites/${enc(slug)}`);
    } catch (e) {
      if (!(e instanceof CliError) || e.code !== "not_found") throw e;
      await call("POST", "/v1/sites", { json: { slug } });
      console.log(`created site ${slug}`);
    }
  }
  const uploadId = randomBytes(12).toString("base64url");
  const manifest: { path: string; size: number; sha256: string; contentType: string }[] = [];
  await pool(rels, 4, async (rel) => {
    const bytes = await readFile(path.join(dir, rel));
    const ct = contentType(rel);
    await call("PUT", `/v1/sites/${enc(slug!)}/files/${encPath(rel)}`, { token, body: bytes, headers: { "content-type": ct, "x-omee-upload": uploadId } });
    manifest.push({ path: rel, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), contentType: ct });
  });
  const fin = await call("POST", `/v1/sites/${enc(slug)}/finalize`, { token, json: { files: manifest }, headers: { "x-omee-upload": uploadId } });
  await mkdir(path.dirname(statePath), { recursive: true });
  await writeFile(statePath, JSON.stringify({ ...state, slug }, null, 2) + "\n");
  console.log(fin.unchanged ? `no changes (${manifest.length} files already live)` : `published ${manifest.length} files`);
  console.log(`url=${fin.url}`);
  if (token) {
    const exp = new Date((state.expiresAt ?? 0) * 1000).toISOString();
    console.log(`anonymous=true expires=${exp}`);
    console.log(`claim=${state.claimUrl}`);
    console.log("This site is deleted in 24 hours unless claimed. Give the human the claim link (it is a secret), or run `omee login <email>` then `omee publish` again.");
    console.log("Anonymous sites show a small \"Built with omee\" badge; once claimed, it can be hidden (omee badge <slug> off).");
  }
}

// ------------------------------------------------------------- commands

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Best effort: never fails the login if there is no browser (remote boxes, containers). */
function openBrowser(url: string): void {
  try {
    const [cmd, args]: [string, string[]] =
      process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    /* no browser */
  }
}

// `omee login --web`: a person signs in in any browser (Google or an emailed link); this process polls for the key.
async function cmdLoginWeb(): Promise<void> {
  const d = await call("POST", "/v1/auth/device", { auth: false });
  console.log(`Open this page in a browser and sign in:\n  ${d.verificationUrl}`);
  console.log(`Code: ${d.userCode} (check it matches the page)`);
  openBrowser(d.verificationUrl);
  let wait = Math.max(1, Number(d.interval) || 5) * 1000;
  const deadline = Date.now() + (Number(d.expiresIn) || 600) * 1000;
  while (Date.now() < deadline) {
    await sleep(wait);
    const r = await call("POST", "/v1/auth/device/poll", { json: { deviceCode: d.deviceCode }, auth: false });
    if (r.status === "done") {
      await saveKey(r.apiKey); // never printed
      console.log(`logged in as ${r.email}`);
      console.log(`email=${r.email}`);
      return;
    }
    if (r.status === "expired") break;
    if (r.status === "slow_down") wait += 5000;
  }
  throw new CliError("expired", "the sign-in code expired before it was completed; run `omee login --web` again");
}

async function cmdLogin(a: Args): Promise<void> {
  if (a.flags.web === true) return cmdLoginWeb();
  const email = need(a.pos[0], "email: omee login <email>  (or: omee login --web)").trim().toLowerCase();
  let code = flag(a, "code");
  if (!code) {
    await call("POST", "/v1/auth/request-code", { json: { email }, auth: false });
    console.log(`we emailed a 6-digit code to ${email}`);
    if (!process.stdin.isTTY) throw new CliError("usage", "pass the emailed code with --code <code>");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    code = (await rl.question("code: ")).trim();
    rl.close();
  }
  const r = await call("POST", "/v1/auth/verify-code", { json: { email, code }, auth: false });
  await saveKey(r.apiKey); // never printed
  console.log(`logged in as ${r.email}`);
  console.log(`email=${r.email}`);
}

async function cmdWhoami(): Promise<void> {
  const r = await call("GET", "/v1/whoami");
  console.log(`logged in as ${r.email}`);
  console.log(`email=${r.email}`);
}

async function cmdSites(): Promise<void> {
  const r = await call("GET", "/v1/sites");
  for (const s of r.sites) console.log(`${s.slug}  ${s.mode}  ${s.url}`);
  console.log(`count=${r.sites.length}`);
}

async function cmdUsage(): Promise<void> {
  const r = await call("GET", "/v1/usage");
  for (const u of r.sites) console.log(`${u.slug}  ${u.bytes} bytes`);
  console.log(`using ${r.usedBytes} of ${r.limitBytes} bytes across your sites (the latest ${r.versionsKept} versions of each site are kept)`);
  console.log(`used=${r.usedBytes} limit=${r.limitBytes}`);
}

const list = (s: string | undefined) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : undefined);

const METHODS = ["magic", "otp", "password", "google"];

async function cmdAccess(a: Args): Promise<void> {
  const [sub, slug] = a.pos;
  need(slug, "slug: omee access get|set <slug>");
  const summary = (r: any) => `mode=${r.mode} emails=${r.allowedEmails.length} domains=${r.allowedDomains.length} methods=${(r.methods ?? []).join(",")}`;
  if (sub === "get") {
    const r = await call("GET", `/v1/sites/${enc(slug)}/access`);
    console.log(`mode=${r.mode}`);
    console.log(`emails: ${r.allowedEmails.join(", ") || "(none)"}`);
    console.log(`domains: ${r.allowedDomains.join(", ") || "(none)"}`);
    console.log(`methods=${(r.methods ?? []).join(",")}`);
    console.log(summary(r));
  } else if (sub === "set") {
    const methods = list(flag(a, "methods"));
    if (methods && (!methods.length || methods.some((m) => !METHODS.includes(m)))) throw new CliError("usage", "--methods takes a comma list of: magic, otp, password, google");
    const password = flag(a, "password");
    let mode = flag(a, "mode");
    let emails = list(flag(a, "emails"));
    let domains = list(flag(a, "domains"));
    if (!mode) {
      // Changing only the sign-in methods: keep mode and lists exactly as they are.
      if (!methods && !password) throw new CliError("usage", "missing --mode public|restricted (or --methods magic,otp,password,google, or --password)");
      const cur = await call("GET", `/v1/sites/${enc(slug)}/access`);
      mode = cur.mode;
      emails ??= cur.allowedEmails;
      domains ??= cur.allowedDomains;
    }
    const r = await call("PATCH", `/v1/sites/${enc(slug)}/access`, {
      json: { mode, allowedEmails: emails, allowedDomains: domains, methods, password, notify: a.flags.notify === true },
    });
    console.log(`access updated; everyone signed in before this change must sign in again`);
    console.log(summary(r));
  } else throw new CliError("usage", "omee access get|set <slug>");
}

async function cmdBadge(a: Args): Promise<void> {
  const [slug, want] = a.pos;
  need(slug, "slug: omee badge <slug> [on|off]");
  let r: any;
  if (want === undefined) r = await call("GET", `/v1/sites/${enc(slug)}`);
  else if (want === "on" || want === "off") r = await call("PATCH", `/v1/sites/${enc(slug)}`, { json: { badge: want === "on" } });
  else throw new CliError("usage", "omee badge <slug> [on|off]");
  console.log(r.badge ? `the "Built with omee" badge is shown on ${r.url}` : `the "Built with omee" badge is hidden on ${r.url}`);
  console.log(`badge=${r.badge ? "on" : "off"}`);
}

async function cmdKeys(a: Args): Promise<void> {
  const [sub, arg] = a.pos;
  if (sub === "list") {
    const r = await call("GET", "/v1/keys");
    for (const k of r.keys) console.log(`${k.id}  ${k.label || "(no label)"}  omee_${k.prefix}…  ${k.status}`);
    console.log(`count=${r.keys.length}`);
  } else if (sub === "create") {
    const r = await call("POST", "/v1/keys", { json: { label: need(arg, "label: omee keys create <label>") } });
    // The one place a key is shown: once, to stdout, never written to disk by the CLI.
    console.log("Copy this key now. It is shown only once and cannot be recovered:");
    console.log(`apiKey=${r.apiKey}`);
    console.log("In CI or a sandboxed agent, skip `omee login` and set it instead: export OMEE_API_KEY=<the key above>");
    console.log(`id=${r.id} label=${r.label}`);
  } else if (sub === "revoke") {
    const id = need(arg, "id: omee keys revoke <id>");
    await call("DELETE", `/v1/keys/${enc(id)}`);
    console.log(`revoked ${id}`);
    console.log(`id=${id} revoked=true`);
  } else throw new CliError("usage", "omee keys list|create <label>|revoke <id>");
}

async function cmdData(a: Args): Promise<void> {
  const [sub, slug, col, id] = a.pos;
  need(slug, "slug");
  need(col, "collection");
  const base = `/v1/sites/${enc(slug)}/data/${enc(col)}`;
  const body = () => {
    const raw = need(flag(a, "json"), "--json '{...}'");
    try {
      return { data: JSON.parse(raw) };
    } catch {
      throw new CliError("usage", "--json must be valid JSON");
    }
  };
  if (sub === "list") {
    const q = new URLSearchParams();
    if (flag(a, "where")) q.set("where", flag(a, "where")!);
    if (flag(a, "limit")) q.set("limit", flag(a, "limit")!);
    if (flag(a, "order")) q.set("orderBy", flag(a, "order")!);
    const r = await call("GET", `${base}${q.size ? `?${q}` : ""}`);
    for (const rec of r.records) console.log(JSON.stringify(rec));
    console.log(`count=${r.records.length}${r.nextCursor ? ` next=${r.nextCursor}` : ""}`);
  } else if (sub === "get") {
    const r = await call("GET", `${base}/${enc(need(id, "id"))}`);
    console.log(JSON.stringify(r));
    console.log(`id=${r.id} version=${r.version}`);
  } else if (sub === "set" || sub === "update") {
    const r = await call(sub === "set" ? "PUT" : "PATCH", `${base}/${enc(need(id, "id"))}`, { json: body() });
    console.log(JSON.stringify(r));
    console.log(`id=${r.id} version=${r.version}`);
  } else if (sub === "delete") {
    await call("DELETE", `${base}/${enc(need(id, "id"))}`);
    console.log(`deleted ${id}`);
    console.log(`id=${id} deleted=true`);
  } else throw new CliError("usage", "omee data list|get|set|update|delete <slug> <col> [id]");
}

async function cmdVersions(a: Args): Promise<void> {
  const slug = need(a.pos[0], "slug");
  const r = await call("GET", `/v1/sites/${enc(slug)}/versions`);
  for (const v of r.versions) console.log(`${v.id}  ${v.files} files${v.current ? "  (live)" : ""}`);
  console.log(`count=${r.versions.length}`);
}

async function cmdRestore(a: Args): Promise<void> {
  const slug = need(a.pos[0], "slug");
  const id = need(a.pos[1], "versionId");
  const r = await call("POST", `/v1/sites/${enc(slug)}/versions/${enc(id)}/restore`);
  console.log(`restored ${r.versionId}`);
  console.log(`url=${r.url}`);
}

const HELP = `omee: publish folders, control access, store page data

  omee login <email> [--code 123456]
  omee login --web                      sign in through a browser (Google or email link); for remote boxes
  omee whoami
  omee publish [dir=.] [--slug s]       not signed in? publishes anonymously: public, 2 MB, deleted in 24 hours unless claimed
  omee sites
  omee access get <slug>
  omee access set <slug> --mode public|restricted [--emails a@x.com,b@y.com] [--domains y.com] [--methods magic,otp,password,google] [--password pw] [--notify]
  omee access set <slug> --methods magic                  change only the sign-in methods
  omee access set <slug> --methods password --password pw   turn on the shared site password (8+ characters)
  omee badge <slug> [on|off]            show or hide the "Built with omee" badge (on by default; always on for anonymous sites)
  omee keys list|create <label>|revoke <id>
  omee data list <slug> <col> [--where '[["f","==",1]]'] [--limit n] [--order field:asc]
  omee data get|set|update|delete <slug> <col> <id> [--json '{...}']
  omee versions <slug>
  omee restore <slug> <versionId>

Auth: $OMEE_API_KEY (an API key from omee.io/keys or "omee keys create") takes precedence over ~/.omee/credentials; no login needed in CI.
API base: $OMEE_API, or ~/.omee/config.json {"apiBase"}, default ${DEFAULT_API}`;

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") return void console.log(HELP);
  const a = parseArgs(rest);
  switch (cmd) {
    case "login":
      return cmdLogin(a);
    case "whoami":
      return cmdWhoami();
    case "publish":
      return cmdPublish(a);
    case "sites":
      return cmdSites();
    case "usage":
      return cmdUsage();
    case "access":
      return cmdAccess({ ...a, pos: a.pos });
    case "badge":
      return cmdBadge(a);
    case "keys":
      return cmdKeys(a);
    case "data":
      return cmdData(a);
    case "versions":
      return cmdVersions(a);
    case "restore":
      return cmdRestore(a);
    default:
      throw new CliError("usage", `unknown command: ${cmd}\n\n${HELP}`);
  }
}

main().catch((e) => {
  if (e instanceof CliError) console.error(`error=${e.code}: ${e.message}`);
  else console.error(`error=internal: ${(e as Error).message}`);
  process.exit(1);
});
