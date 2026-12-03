import { DurableObject } from "cloudflare:workers";
import type { Env } from "./types";
import { fail, ok, type Result } from "./result";
import {
  COL_RE,
  ID_RE,
  checkAccess,
  collectionRules,
  parseRateLimit,
  ruleFor,
  validateFields,
  type Action,
  type Policy,
  type Principal,
} from "./rules";
import {
  QueryError,
  buildSelect,
  encodeCursor,
  parseOrderBy,
  parseWhere,
  clampLimit,
  whereFragment,
  type QuerySpec,
} from "./query";

export interface DocRecord {
  id: string;
  data: Record<string, unknown>;
  version: number;
  createdAt: number;
  updatedAt: number;
  createdBy: string | null;
}

interface Row {
  id: string;
  data: string;
  version: number;
  created_at: number;
  updated_at: number;
  created_by: string | null;
  _sv?: unknown;
}

export interface CallCtx {
  principal: Principal;
  policy: Policy;
  /** Identity used for per-collection rate limits (email, or an ip: key for anonymous). */
  actor: string;
}

export interface WriteReq {
  op: "create" | "set" | "update" | "delete";
  col: string;
  id?: string;
  data?: unknown;
  ifMatch?: number;
}

interface Attachment {
  email: string | null;
  level: Principal["level"];
  conn: string;
  pv: number;
}

interface SubRow {
  conn: string;
  sid: string;
  col: string;
  spec: string;
  last_ids: string | null;
}

interface SubSpec {
  where: ReturnType<typeof parseWhere>;
  orderBy?: string;
  limit: number | null;
}

const MAX_DOC_BYTES = 256 * 1024;
const MAX_DOCS_PER_COLLECTION = 25_000;
const MAX_DOCS_PER_APP = 100_000;
const MAX_SUBS_PER_SOCKET = 20;
const encoder = new TextEncoder();

const toRecord = (r: Row): DocRecord => ({
  id: r.id,
  data: JSON.parse(r.data),
  version: r.version,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  createdBy: r.created_by,
});

export class AppDB extends DurableObject<Env> {
  private sql: SqlStorage;
  private policy: Policy | null = null;
  private policyJson = "";

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.init();
  }

  private init(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS docs (
      col TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      version INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      created_by TEXT,
      PRIMARY KEY (col, id)
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS docs_col_updated ON docs(col, updated_at)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS subs (
      conn TEXT NOT NULL, sid TEXT NOT NULL, col TEXT NOT NULL, spec TEXT NOT NULL, last_ids TEXT,
      PRIMARY KEY (conn, sid)
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS subs_col ON subs(col)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS rate (k TEXT NOT NULL, at INTEGER NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS rate_k_at ON rate(k, at)");
    const stored = this.sql.exec("SELECT v FROM meta WHERE k = 'policy'").toArray()[0] as { v: string } | undefined;
    if (stored) {
      this.policyJson = stored.v;
      this.policy = JSON.parse(stored.v);
    }
  }

  // ---------------------------------------------------------------- policy

  /**
   * Called by the Worker whenever it knows the site's current policy (every data call, and on
   * publish / restore / access changes). Re-validates live websockets against it.
   */
  async syncPolicy(policy: Policy): Promise<void> {
    this.usePolicy(policy);
  }

  private usePolicy(policy: Policy): void {
    const json = JSON.stringify(policy);
    if (json === this.policyJson) return;
    this.policyJson = json;
    this.policy = policy;
    this.sql.exec("INSERT INTO meta (k, v) VALUES ('policy', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", json);
    this.revalidateSockets();
  }

  /** Close sockets issued under an older policy_version; drop subs that lost read access. */
  private revalidateSockets(): void {
    const policy = this.policy;
    if (!policy) return;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att || att.pv !== policy.pv) {
        try {
          ws.close(1008, "policy changed");
        } catch {
          /* already closed */
        }
        if (att) this.sql.exec("DELETE FROM subs WHERE conn = ?", att.conn);
        continue;
      }
      const p: Principal = { email: att.email, level: att.level };
      const subs = this.sql.exec("SELECT * FROM subs WHERE conn = ?", att.conn).toArray() as unknown as SubRow[];
      for (const s of subs) {
        if (!checkAccess(ruleFor(policy, s.col, "read"), "read", p, policy.mode, null)) {
          this.send(ws, { t: "error", sid: s.sid, code: "forbidden" });
          this.sql.exec("DELETE FROM subs WHERE conn = ? AND sid = ?", s.conn, s.sid);
        }
      }
    }
  }

  // ----------------------------------------------------------------- reads

  async list(
    col: string,
    q: { where?: unknown; orderBy?: string; limit?: unknown; cursor?: string },
    cx: CallCtx,
  ): Promise<Result<{ records: DocRecord[]; nextCursor: string | null }>> {
    this.usePolicy(cx.policy);
    if (!COL_RE.test(col)) return fail("invalid", "invalid collection name");
    if (!checkAccess(ruleFor(cx.policy, col, "read"), "read", cx.principal, cx.policy.mode, null)) {
      return fail("forbidden", "read not allowed");
    }
    try {
      const spec: QuerySpec = {
        where: parseWhere(q.where),
        orderBy: q.orderBy,
        limit: clampLimit(q.limit),
        cursor: q.cursor,
      };
      return ok(this.runQuery(col, spec));
    } catch (e) {
      if (e instanceof QueryError) return fail("invalid", e.message);
      throw e;
    }
  }

  async get(col: string, id: string, cx: CallCtx): Promise<Result<DocRecord>> {
    this.usePolicy(cx.policy);
    if (!COL_RE.test(col) || !ID_RE.test(id)) return fail("invalid", "invalid collection or id");
    if (!checkAccess(ruleFor(cx.policy, col, "read"), "read", cx.principal, cx.policy.mode, null)) {
      return fail("forbidden", "read not allowed");
    }
    const row = this.getRow(col, id);
    return row ? ok(toRecord(row)) : fail("not_found", "no such document");
  }

  private runQuery(col: string, spec: QuerySpec, dfltLimit?: number): { records: DocRecord[]; nextCursor: string | null } {
    const sel = buildSelect(col, spec, dfltLimit);
    const rows = this.sql.exec(sel.sql, ...(sel.params as SqlStorageValue[])).toArray() as unknown as Row[];
    let nextCursor: string | null = null;
    if (rows.length > sel.limit) {
      rows.length = sel.limit;
      const last = rows[rows.length - 1];
      nextCursor = encodeCursor(last._sv, last.id);
    }
    return { records: rows.map(toRecord), nextCursor };
  }

  private getRow(col: string, id: string): Row | undefined {
    return this.sql.exec("SELECT * FROM docs WHERE col = ? AND id = ?", col, id).toArray()[0] as unknown as Row | undefined;
  }

  // ----------------------------------------------------------------- write

  /**
   * The ONE write path: validates, authorizes, rate-limits, writes, versions and fans out to
   * live subscriptions. Used by the site-host routes and the control-plane data routes.
   */
  async write(req: WriteReq, cx: CallCtx): Promise<Result<DocRecord | { deleted: true }>> {
    this.usePolicy(cx.policy);
    const { op, col } = req;
    const { principal: p, policy } = cx;
    if (!COL_RE.test(col)) return fail("invalid", "invalid collection name");

    let id = req.id;
    if (op === "create") id = id ?? crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    else if (!id) return fail("invalid", "id is required");
    if (!ID_RE.test(id)) return fail("invalid", "invalid document id");

    const existing = this.getRow(col, id);
    const action: Action = op === "create" ? "create" : op === "delete" ? "delete" : op === "update" ? "update" : existing ? "update" : "create";
    if (!checkAccess(ruleFor(policy, col, action), action, p, policy.mode, existing?.created_by ?? null)) {
      return fail("forbidden", `${action} not allowed`);
    }

    if (op === "create" && existing) return fail("conflict", "document already exists");
    if ((op === "update" || op === "delete") && !existing) return fail("not_found", "no such document");
    if (req.ifMatch !== undefined && (!existing || existing.version !== req.ifMatch)) {
      return fail("version_mismatch", "document version does not match If-Match");
    }

    // Validate payload (not needed for delete).
    let next: Record<string, unknown> | null = null;
    if (op !== "delete") {
      const d = req.data;
      if (!d || typeof d !== "object" || Array.isArray(d)) return fail("invalid", "data must be a JSON object");
      if (Object.keys(d).some((k) => k.startsWith("_"))) return fail("invalid", 'top-level keys may not start with "_"');
      next = op === "update" ? { ...JSON.parse(existing!.data), ...(d as object) } : (d as Record<string, unknown>);
      if (encoder.encode(JSON.stringify(next)).length > MAX_DOC_BYTES) {
        return fail("too_large", `document exceeds ${MAX_DOC_BYTES} bytes`);
      }
      const bad = validateFields(collectionRules(policy, col), next!);
      if (bad) return fail("invalid", bad);
      if (!existing) {
        const inCol = (this.sql.exec("SELECT COUNT(*) AS c FROM docs WHERE col = ?", col).one() as { c: number }).c;
        if (inCol >= MAX_DOCS_PER_COLLECTION) return fail("conflict", `collection is full (${MAX_DOCS_PER_COLLECTION} documents)`);
        const inApp = (this.sql.exec("SELECT COUNT(*) AS c FROM docs").one() as { c: number }).c;
        if (inApp >= MAX_DOCS_PER_APP) return fail("conflict", `app is full (${MAX_DOCS_PER_APP} documents)`);
      }
    }

    // Per-collection rate limit (skipped for the control plane).
    const rl = collectionRules(policy, col)?.rateLimit;
    if (rl && !p.admin) {
      const { limit, windowMs } = parseRateLimit(rl);
      const now = Date.now();
      const key = `${col}:${cx.actor}`;
      const used = (this.sql.exec("SELECT COUNT(*) AS c FROM rate WHERE k = ? AND at > ?", key, now - windowMs).one() as { c: number }).c;
      if (used >= limit) return fail("rate_limited", `rate limit ${rl} exceeded`);
      this.sql.exec("INSERT INTO rate (k, at) VALUES (?, ?)", key, now);
      if (Math.random() < 0.05) this.sql.exec("DELETE FROM rate WHERE at < ?", now - 3_600_000);
    }

    // Snapshot membership of live subscriptions BEFORE the write.
    const subs = this.subsFor(col);
    const before = subs.length ? this.matchBefore(subs, col, id) : new Map<string, boolean>();
    const beforeRec = existing ? toRecord(existing) : null;

    const now = Date.now();
    let after: DocRecord | null = null;
    if (op === "delete") {
      this.sql.exec("DELETE FROM docs WHERE col = ? AND id = ?", col, id);
    } else {
      const version = existing ? existing.version + 1 : 1;
      this.sql.exec(
        `INSERT INTO docs (col, id, data, version, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(col, id) DO UPDATE SET data = excluded.data, version = excluded.version, updated_at = excluded.updated_at`,
        col,
        id,
        JSON.stringify(next),
        version,
        existing ? existing.created_at : now,
        now,
        existing ? existing.created_by : p.email,
      );
      after = toRecord(this.getRow(col, id)!);
    }

    if (subs.length) this.fanOut(subs, col, id, beforeRec, after, before);
    return ok(after ?? { deleted: true as const });
  }

  // -------------------------------------------------------------- realtime

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("expected websocket", { status: 426 });
    }
    const level = request.headers.get("x-omee-level");
    if (level !== "anonymous" && level !== "viewer" && level !== "owner") return new Response("bad request", { status: 400 });
    const pair = new WebSocketPair();
    const conn = crypto.randomUUID();
    this.ctx.acceptWebSocket(pair[1], [conn]);
    const att: Attachment = {
      email: request.headers.get("x-omee-email") || null,
      level,
      conn,
      pv: Number(request.headers.get("x-omee-pv")),
    };
    pair[1].serializeAttachment(att);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private send(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket closed */
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    const att = ws.deserializeAttachment() as Attachment | null;
    const policy = this.policy;
    if (!att || !policy || att.pv !== policy.pv) {
      ws.close(1008, "policy changed");
      return;
    }
    let m: any;
    try {
      m = JSON.parse(message);
    } catch {
      this.send(ws, { t: "error", code: "invalid", message: "bad json" });
      return;
    }
    if (m?.t === "ping") return void this.send(ws, { t: "pong" });
    if (m?.t === "unsub" && typeof m.sid === "string") {
      this.sql.exec("DELETE FROM subs WHERE conn = ? AND sid = ?", att.conn, m.sid);
      return;
    }
    if (m?.t !== "sub") return void this.send(ws, { t: "error", code: "invalid", message: "unknown message type" });

    const sid = m.sid;
    if (typeof sid !== "string" || sid.length < 1 || sid.length > 64) {
      return void this.send(ws, { t: "error", code: "invalid", message: "bad sid" });
    }
    const col = m.col;
    if (typeof col !== "string" || !COL_RE.test(col)) return void this.send(ws, { t: "error", sid, code: "invalid", message: "bad collection" });
    const principal: Principal = { email: att.email, level: att.level };
    if (!checkAccess(ruleFor(policy, col, "read"), "read", principal, policy.mode, null)) {
      return void this.send(ws, { t: "error", sid, code: "forbidden" });
    }
    const count = (this.sql.exec("SELECT COUNT(*) AS c FROM subs WHERE conn = ? AND sid <> ?", att.conn, sid).one() as { c: number }).c;
    if (count >= MAX_SUBS_PER_SOCKET) {
      return void this.send(ws, { t: "error", sid, code: "invalid", message: `max ${MAX_SUBS_PER_SOCKET} subscriptions per socket` });
    }
    let spec: SubSpec;
    try {
      parseOrderBy(m.orderBy);
      spec = {
        where: parseWhere(m.where),
        orderBy: typeof m.orderBy === "string" ? m.orderBy : undefined,
        limit: m.limit === undefined || m.limit === null ? null : clampLimit(m.limit),
      };
    } catch (e) {
      if (e instanceof QueryError) return void this.send(ws, { t: "error", sid, code: "invalid", message: e.message });
      throw e;
    }
    const { records } = this.runQuery(col, { where: spec.where, orderBy: spec.orderBy, limit: spec.limit ?? 200 });
    const lastIds = spec.limit !== null ? JSON.stringify(records.map((r) => r.id)) : null;
    this.sql.exec(
      `INSERT INTO subs (conn, sid, col, spec, last_ids) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(conn, sid) DO UPDATE SET col = excluded.col, spec = excluded.spec, last_ids = excluded.last_ids`,
      att.conn,
      sid,
      col,
      JSON.stringify(spec),
      lastIds,
    );
    this.send(ws, { t: "snapshot", sid, records });
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    this.dropConn(ws);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.dropConn(ws);
  }

  private dropConn(ws: WebSocket): void {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att) this.sql.exec("DELETE FROM subs WHERE conn = ?", att.conn);
  }

  private subsFor(col: string): SubRow[] {
    return this.sql.exec("SELECT * FROM subs WHERE col = ?", col).toArray() as unknown as SubRow[];
  }

  private matches(spec: SubSpec, col: string, id: string): boolean {
    const w = whereFragment(spec.where);
    const r = this.sql.exec(`SELECT 1 AS x FROM docs WHERE col = ? AND id = ?${w.sql}`, col, id, ...(w.params as SqlStorageValue[])).toArray();
    return r.length > 0;
  }

  private matchBefore(subs: SubRow[], col: string, id: string): Map<string, boolean> {
    const out = new Map<string, boolean>();
    for (const s of subs) {
      const spec = JSON.parse(s.spec) as SubSpec;
      if (spec.limit === null) out.set(`${s.conn}/${s.sid}`, this.matches(spec, col, id));
    }
    return out;
  }

  private fanOut(
    subs: SubRow[],
    col: string,
    id: string,
    beforeRec: DocRecord | null,
    afterRec: DocRecord | null,
    before: Map<string, boolean>,
  ): void {
    const policy = this.policy;
    if (!policy) return;
    for (const s of subs) {
      const ws = this.ctx.getWebSockets(s.conn)[0];
      if (!ws) {
        this.sql.exec("DELETE FROM subs WHERE conn = ?", s.conn);
        continue;
      }
      const att = ws.deserializeAttachment() as Attachment | null;
      const principal: Principal = { email: att?.email ?? null, level: att?.level ?? "anonymous" };
      if (!att || att.pv !== policy.pv || !checkAccess(ruleFor(policy, col, "read"), "read", principal, policy.mode, null)) {
        this.send(ws, { t: "error", sid: s.sid, code: "forbidden" });
        this.sql.exec("DELETE FROM subs WHERE conn = ? AND sid = ?", s.conn, s.sid);
        continue;
      }
      const spec = JSON.parse(s.spec) as SubSpec;
      const change = (kind: "added" | "modified" | "removed", record: unknown) =>
        this.send(ws, { t: "change", sid: s.sid, kind, record });

      if (spec.limit === null) {
        const wasIn = before.get(`${s.conn}/${s.sid}`) ?? false;
        const isIn = afterRec ? this.matches(spec, col, id) : false;
        if (!wasIn && isIn) change("added", afterRec);
        else if (wasIn && isIn) change("modified", afterRec);
        else if (wasIn && !isIn) change("removed", afterRec ?? beforeRec);
        continue;
      }

      // Limited subscription: re-run the query and diff against the ids last sent.
      const oldIds: string[] = JSON.parse(s.last_ids ?? "[]");
      const { records } = this.runQuery(col, { where: spec.where, orderBy: spec.orderBy, limit: spec.limit });
      const newIds = records.map((r) => r.id);
      const oldSet = new Set(oldIds);
      const newSet = new Set(newIds);
      for (const oid of oldIds) {
        if (newSet.has(oid)) continue;
        let rec: unknown = oid === id ? (afterRec ?? beforeRec) : null;
        if (!rec) {
          const row = this.getRow(col, oid);
          rec = row ? toRecord(row) : { id: oid };
        }
        change("removed", rec);
      }
      for (const r of records) {
        if (!oldSet.has(r.id)) change("added", r);
        else if (r.id === id) change("modified", r);
      }
      this.sql.exec("UPDATE subs SET last_ids = ? WHERE conn = ? AND sid = ?", JSON.stringify(newIds), s.conn, s.sid);
    }
  }

  /** Collections that hold documents, with counts. Control-plane only (the dashboard data tab). */
  async collections(): Promise<{ col: string; count: number }[]> {
    return (this.sql.exec("SELECT col, COUNT(*) AS c FROM docs GROUP BY col ORDER BY col").toArray() as { col: string; c: number }[]).map((r) => ({ col: r.col, count: r.c }));
  }

  // --------------------------------------------------------------- cleanup

  /** Remove every document and close every socket (site deletion). */
  async destroy(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1001, "site deleted");
      } catch {
        /* already closed */
      }
    }
    await this.ctx.storage.deleteAll();
    this.policy = null;
    this.policyJson = "";
    this.init();
  }
}
