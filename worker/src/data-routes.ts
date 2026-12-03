import type { CallCtx } from "./app-do";
import { fail, type Fail, type Result } from "./result";
import { policyOf, type Site } from "./site";
import type { Principal } from "./rules";
import type { Env } from "./types";

const MAX_BODY = 300 * 1024; // doc limit is 256 KiB; leave room for the envelope

export function jsonResponse(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

export function errorResponse(f: Fail): Response {
  return jsonResponse({ error: { code: f.code, message: f.message } }, f.status);
}

/** RPC returns lose the union narrowing, so results are funnelled through this one place. */
function respond(r: Result<unknown>, status = 200): Response {
  return r.ok ? jsonResponse(r.value, status) : errorResponse(r);
}

export const appDb = (env: Env, slug: string) => env.APPDB.get(env.APPDB.idFromName(slug));

function parseIfMatch(req: Request): number | undefined | Fail {
  const raw = req.headers.get("if-match");
  if (raw === null) return undefined;
  const n = Number(raw.replace(/^W\//, "").replace(/"/g, "").trim());
  if (!Number.isInteger(n) || n < 1) return fail("invalid", "If-Match must be a document version number");
  return n;
}

/**
 * Handles /data/{col}[/{id}] for both the site host (principal from cookie) and the
 * control plane (principal = owner admin). `rest` is the path after `data/`.
 */
export async function handleData(
  env: Env,
  req: Request,
  site: Site,
  principal: Principal,
  rest: string[],
  actor: string,
): Promise<Response> {
  const [col, id, ...extra] = rest;
  if (!col || extra.length) return errorResponse(fail("not_found", "no such route"));
  const stub = appDb(env, site.slug);
  const cx: CallCtx = { principal, policy: policyOf(site), actor };
  const method = req.method;
  const url = new URL(req.url);

  if (method === "GET") {
    if (id) {
      return respond((await stub.get(col, id, cx)) as Result<unknown>);
    }
    let where: unknown;
    const rawWhere = url.searchParams.get("where");
    if (rawWhere) {
      try {
        where = JSON.parse(rawWhere);
      } catch {
        return errorResponse(fail("invalid", "where must be URL-encoded JSON"));
      }
    }
    const r = (await stub.list(
      col,
      {
        where,
        orderBy: url.searchParams.get("orderBy") ?? undefined,
        limit: url.searchParams.get("limit") ?? undefined,
        cursor: url.searchParams.get("cursor") ?? undefined,
      },
      cx,
    )) as Result<unknown>;
    return respond(r);
  }

  const op = method === "POST" ? "create" : method === "PUT" ? "set" : method === "PATCH" ? "update" : method === "DELETE" ? "delete" : null;
  if (!op) return errorResponse(fail("invalid", "method not allowed"));
  if (op === "create" ? !!id : !id) return errorResponse(fail("not_found", "no such route"));

  const ifMatch = parseIfMatch(req);
  if (typeof ifMatch === "object") return errorResponse(ifMatch);

  let body: any = {};
  if (op !== "delete") {
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_BODY) return errorResponse(fail("too_large", "request body too large"));
    const text = await req.text();
    if (text.length > MAX_BODY) return errorResponse(fail("too_large", "request body too large"));
    try {
      body = JSON.parse(text);
    } catch {
      return errorResponse(fail("invalid", "body must be JSON"));
    }
    if (!body || typeof body !== "object") return errorResponse(fail("invalid", "body must be a JSON object"));
  }

  const r = (await stub.write(
    { op, col, id: op === "create" ? (typeof body.id === "string" ? body.id : undefined) : id, data: body.data, ifMatch },
    cx,
  )) as Result<unknown>;
  return respond(r, op === "create" ? 201 : 200);
}
