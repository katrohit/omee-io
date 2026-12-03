/**
 * Query building for the per-app document store. Every user-supplied value is bound as a
 * parameter; field paths are validated against FIELD_RE and passed as a bound JSON path.
 * Nothing user-controlled is ever concatenated into SQL text.
 */
export class QueryError extends Error {}

export const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_.]{0,63}$/;
const OPS = ["==", "!=", "<", "<=", ">", ">=", "in", "array-contains"] as const;
type Op = (typeof OPS)[number];
export type Scalar = string | number | boolean | null;
export type Cond = [string, Op, Scalar | Scalar[]];

export interface QuerySpec {
  where?: Cond[];
  orderBy?: string;
  limit?: number | null;
  cursor?: string;
}

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

function checkField(f: unknown): string {
  if (typeof f !== "string" || !FIELD_RE.test(f) || f.includes("..") || f.endsWith(".")) {
    throw new QueryError(`invalid field path`);
  }
  return f;
}

const isScalar = (v: unknown): v is Scalar =>
  v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));

export function parseWhere(raw: unknown): Cond[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new QueryError("where must be an array of [field, op, value]");
  if (raw.length > 10) throw new QueryError("too many where conditions (max 10)");
  return raw.map((c) => {
    if (!Array.isArray(c) || c.length !== 3) throw new QueryError("each where condition is [field, op, value]");
    const [f, op, v] = c;
    const field = checkField(f);
    if (!OPS.includes(op)) throw new QueryError(`unknown operator`);
    if (op === "in") {
      if (!Array.isArray(v) || v.length === 0 || v.length > 50 || !v.every(isScalar)) {
        throw new QueryError(`"in" needs a non-empty array of up to 50 scalar values`);
      }
    } else if (!isScalar(v)) {
      throw new QueryError("value must be a string, number, boolean or null");
    }
    return [field, op as Op, v as Scalar | Scalar[]];
  });
}

const bind = (v: Scalar): string | number | null => (typeof v === "boolean" ? (v ? 1 : 0) : v);
const path = (f: string) => `$.${f}`;

export interface Frag {
  sql: string;
  params: unknown[];
}

export function whereFragment(conds: Cond[]): Frag {
  const parts: string[] = [];
  const params: unknown[] = [];
  for (const [field, op, v] of conds) {
    const p = path(field);
    const x = "json_extract(docs.data, ?)";
    switch (op) {
      case "==":
        if (v === null) parts.push(`${x} IS NULL`), params.push(p);
        else parts.push(`${x} = ?`), params.push(p, bind(v as Scalar));
        break;
      case "!=":
        if (v === null) parts.push(`${x} IS NOT NULL`), params.push(p);
        else parts.push(`${x} IS NOT ?`), params.push(p, bind(v as Scalar));
        break;
      case "<":
      case "<=":
      case ">":
      case ">=":
        if (v === null) throw new QueryError(`cannot compare null with ${op}`);
        parts.push(`${x} ${op} ?`);
        params.push(p, bind(v as Scalar));
        break;
      case "in": {
        const arr = v as Scalar[];
        parts.push(`${x} IN (${arr.map(() => "?").join(",")})`);
        params.push(p, ...arr.map(bind));
        break;
      }
      case "array-contains":
        if (v === null) throw new QueryError("array-contains needs a non-null value");
        parts.push(
          `(json_type(docs.data, ?) = 'array' AND EXISTS (SELECT 1 FROM json_each(docs.data, ?) WHERE json_each.value = ?))`,
        );
        params.push(p, p, bind(v as Scalar));
        break;
    }
  }
  return { sql: parts.length ? " AND " + parts.join(" AND ") : "", params };
}

const COLUMN_FIELDS: Record<string, string> = {
  updated_at: "updated_at",
  updatedAt: "updated_at",
  created_at: "created_at",
  createdAt: "created_at",
  id: "id",
};

export function parseOrderBy(raw: string | undefined): { field: string; dir: "asc" | "desc" } {
  if (!raw) return { field: "updated_at", dir: "desc" };
  const m = /^([A-Za-z_][A-Za-z0-9_.]{0,63})(?::(asc|desc))?$/.exec(raw);
  if (!m) throw new QueryError("orderBy must be field[:asc|desc]");
  checkField(m[1]);
  return { field: m[1], dir: (m[2] as "asc" | "desc") ?? (m[1] in COLUMN_FIELDS ? "desc" : "asc") };
}

function sortExpr(field: string): Frag {
  const col = COLUMN_FIELDS[field];
  if (col) return { sql: `docs.${col}`, params: [] };
  return { sql: "json_extract(docs.data, ?)", params: [path(field)] };
}

export function encodeCursor(sv: unknown, id: string): string {
  return btoa(JSON.stringify([sv ?? null, id])).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(c: string): [Scalar, string] {
  try {
    const b = c.replace(/-/g, "+").replace(/_/g, "/");
    const v = JSON.parse(atob(b + "=".repeat((4 - (b.length % 4)) % 4)));
    if (Array.isArray(v) && v.length === 2 && (v[0] === null || typeof v[0] === "string" || typeof v[0] === "number") && typeof v[1] === "string") {
      return [v[0], v[1]];
    }
  } catch {
    /* fallthrough */
  }
  throw new QueryError("invalid cursor");
}

export function clampLimit(limit: unknown, dflt = DEFAULT_LIMIT): number {
  if (limit === undefined || limit === null || limit === "") return dflt;
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 1) throw new QueryError("limit must be a positive integer");
  return Math.min(n, MAX_LIMIT);
}

export interface Select {
  sql: string;
  params: unknown[];
  limit: number;
}

/** Builds a keyset-paginated SELECT. Fetches limit+1 rows so the caller can derive nextCursor. */
export function buildSelect(col: string, spec: QuerySpec, dfltLimit = DEFAULT_LIMIT): Select {
  const limit = clampLimit(spec.limit, dfltLimit);
  const { field, dir } = parseOrderBy(spec.orderBy);
  const S = sortExpr(field);
  const D = dir === "asc" ? "ASC" : "DESC";
  const params: unknown[] = [...S.params, col];
  let sql = `SELECT id, data, version, created_at, updated_at, created_by, ${S.sql} AS _sv FROM docs WHERE col = ?`;

  const w = whereFragment(spec.where ?? []);
  sql += w.sql;
  params.push(...w.params);

  if (spec.cursor) {
    const [sv, id] = decodeCursor(spec.cursor);
    if (dir === "asc") {
      if (sv !== null) {
        sql += ` AND (${S.sql} > ? OR (${S.sql} = ? AND id > ?))`;
        params.push(...S.params, sv, ...S.params, sv, id);
      } else {
        sql += ` AND ((${S.sql} IS NULL AND id > ?) OR ${S.sql} IS NOT NULL)`;
        params.push(...S.params, id, ...S.params);
      }
    } else if (sv !== null) {
      sql += ` AND (${S.sql} < ? OR (${S.sql} = ? AND id < ?) OR ${S.sql} IS NULL)`;
      params.push(...S.params, sv, ...S.params, sv, id, ...S.params);
    } else {
      sql += ` AND (${S.sql} IS NULL AND id < ?)`;
      params.push(...S.params, id);
    }
  }

  sql += ` ORDER BY ${S.sql} ${D}, id ${D} LIMIT ?`;
  params.push(...S.params, limit + 1);
  return { sql, params, limit };
}
