import { describe, expect, it } from "vitest";
import { RSVP_RULES, api, restrictedSite, siteFetch } from "./helpers";

const RULES = {
  collections: {
    ...RSVP_RULES.collections,
    locked: { read: "none", create: "none", update: "none", delete: "none" },
    adm: { read: "owner", create: "owner", update: "owner", delete: "owner" },
    notes: { read: "viewer", create: "viewer", update: "own", delete: "own" },
    pub: { read: "public", create: "public" },
    limited: { create: "viewer", rateLimit: "3/min" },
    strictc: { read: "viewer", create: "viewer", strict: true, fields: { a: { type: "number", min: 1, max: 5 } } },
    q: { read: "viewer", create: "viewer", update: "viewer", delete: "viewer" },
  },
};

const post = (slug: string, cookie: string, col: string, data: unknown, id?: string) =>
  siteFetch(slug, `/.omee/data/${col}`, { method: "POST", cookie, json: { id, data } });

describe("7. rules", () => {
  it("none, owner, viewer and own are each enforced for create/update/delete", async () => {
    const t = await restrictedSite(RULES, 2);
    const [v1, v2] = t.cookies;

    // none: denied to everyone on the site host, including the owner; the control plane (API key) administers it
    expect((await post(t.slug, v1, "locked", { a: 1 })).status).toBe(403);
    expect((await post(t.slug, t.ownerCookie, "locked", { a: 1 })).status).toBe(403);
    expect((await siteFetch(t.slug, "/.omee/data/locked", { cookie: t.ownerCookie })).status).toBe(403);
    expect((await api(`/v1/sites/${t.slug}/data/locked`, t.owner.key, { method: "POST", json: { data: { a: 1 } } })).status).toBe(201);

    // owner: viewers denied, owner allowed
    expect((await post(t.slug, v1, "adm", { a: 1 }, "x1")).status).toBe(403);
    expect((await post(t.slug, t.ownerCookie, "adm", { a: 1 }, "x1")).status).toBe(201);
    expect((await siteFetch(t.slug, "/.omee/data/adm/x1", { cookie: v1 })).status).toBe(403);
    expect((await siteFetch(t.slug, "/.omee/data/adm/x1", { cookie: t.ownerCookie })).status).toBe(200);

    // unlisted collection: owner only
    expect((await post(t.slug, v1, "unlisted", { a: 1 })).status).toBe(403);
    expect((await post(t.slug, t.ownerCookie, "unlisted", { a: 1 })).status).toBe(201);

    // viewer create + own update/delete
    const made = await post(t.slug, v1, "notes", { text: "mine" }, "n1");
    expect(made.status).toBe(201);
    expect(((await made.json()) as any).createdBy).toBe(t.viewers[0]);
    const patch = (cookie: string) => siteFetch(t.slug, "/.omee/data/notes/n1", { method: "PATCH", cookie, json: { data: { text: "edited" } } });
    expect((await patch(v2)).status).toBe(403); // own blocks another viewer
    expect((await patch(v1)).status).toBe(200);
    expect((await patch(t.ownerCookie)).status).toBe(200); // owner may edit anything
    const del = (cookie: string) => siteFetch(t.slug, "/.omee/data/notes/n1", { method: "DELETE", cookie });
    expect((await del(v2)).status).toBe(403);
    expect((await del(v1)).status).toBe(200);
    expect((await siteFetch(t.slug, "/.omee/data/notes/n1", { cookie: v1 })).status).toBe(404);

    // entries: update is own, delete is owner
    await post(t.slug, v1, "entries", { name: "A" }, "e1");
    expect((await siteFetch(t.slug, "/.omee/data/entries/e1", { method: "PUT", cookie: v2, json: { data: { name: "Z" } } })).status).toBe(403);
    expect((await siteFetch(t.slug, "/.omee/data/entries/e1", { method: "PUT", cookie: v1, json: { data: { name: "B" } } })).status).toBe(200);
    expect((await siteFetch(t.slug, "/.omee/data/entries/e1", { method: "DELETE", cookie: v1 })).status).toBe(403);
    expect((await siteFetch(t.slug, "/.omee/data/entries/e1", { method: "DELETE", cookie: t.ownerCookie })).status).toBe(200);
  });

  it("on a restricted site anonymous is always denied, even for `public` collections", async () => {
    const t = await restrictedSite(RULES, 1);
    expect((await siteFetch(t.slug, "/.omee/data/pub")).status).toBe(403);
  });

  it("validates fields, reserved keys, strict mode, ids and collection names", async () => {
    const t = await restrictedSite(RULES, 1);
    const [v] = t.cookies;
    const bad = async (col: string, data: unknown, id?: string) => {
      const r = await post(t.slug, v, col, data, id);
      return { status: r.status, code: ((await r.json()) as any).error?.code };
    };
    expect(await bad("entries", { name: 5 })).toEqual({ status: 400, code: "invalid" });
    expect(await bad("entries", { attending: true })).toEqual({ status: 400, code: "invalid" }); // required
    expect(await bad("entries", { name: "x".repeat(81) })).toEqual({ status: 400, code: "invalid" });
    expect(await bad("entries", { name: "ok", attending: "yes" })).toEqual({ status: 400, code: "invalid" });
    expect(await bad("entries", { name: "ok", extra: 1 })).toMatchObject({ status: 201 }); // unknown ok when not strict
    expect(await bad("strictc", { a: 3, b: 1 })).toEqual({ status: 400, code: "invalid" });
    expect(await bad("strictc", { a: 9 })).toEqual({ status: 400, code: "invalid" });
    expect(await bad("strictc", { a: 3 })).toMatchObject({ status: 201 });
    expect(await bad("notes", { _secret: 1 })).toEqual({ status: 400, code: "invalid" });
    expect(await bad("notes", [1, 2] as any)).toEqual({ status: 400, code: "invalid" });
    expect(await bad("notes", { t: 1 }, "bad id!")).toEqual({ status: 400, code: "invalid" });
    expect(await bad("Bad-Col", { t: 1 })).toEqual({ status: 400, code: "invalid" });
    // duplicate id on create
    await post(t.slug, v, "notes", { t: 1 }, "dup");
    expect(await bad("notes", { t: 2 }, "dup")).toEqual({ status: 409, code: "conflict" });
  });

  it("returns too_large for oversized documents", async () => {
    const t = await restrictedSite(RULES, 1);
    const r = await post(t.slug, t.cookies[0], "notes", { blob: "x".repeat(270 * 1024) });
    expect(r.status).toBe(413);
    expect(((await r.json()) as any).error.code).toBe("too_large");
    const huge = await post(t.slug, t.cookies[0], "notes", { blob: "x".repeat(400 * 1024) });
    expect(huge.status).toBe(413);
  });

  it("enforces the same-origin check on writes", async () => {
    const t = await restrictedSite(RULES, 1);
    const [v] = t.cookies;
    const noOrigin = await siteFetch(t.slug, "/.omee/data/notes", { method: "POST", cookie: v, json: { data: { a: 1 } }, headers: { origin: "" } });
    expect(noOrigin.status).toBe(403);
    const evil = await siteFetch(t.slug, "/.omee/data/notes", { method: "POST", cookie: v, json: { data: { a: 1 } }, headers: { origin: "http://evil.example" } });
    expect(evil.status).toBe(403);
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("PATCH shallow-merges (arrays replace wholesale) and PUT replaces", async () => {
    const t = await restrictedSite(RULES, 1);
    const [v] = t.cookies;
    await post(t.slug, v, "q", { a: 1, tags: ["x", "y"], nested: { k: 1 } }, "m1");
    const p = (await (await siteFetch(t.slug, "/.omee/data/q/m1", { method: "PATCH", cookie: v, json: { data: { b: 2, tags: ["z"], nested: { j: 2 } } } })).json()) as any;
    expect(p.data).toEqual({ a: 1, b: 2, tags: ["z"], nested: { j: 2 } });
    expect(p.version).toBe(2);
    const put = (await (await siteFetch(t.slug, "/.omee/data/q/m1", { method: "PUT", cookie: v, json: { data: { only: true } } })).json()) as any;
    expect(put.data).toEqual({ only: true });
    expect(put.version).toBe(3);
    expect(put.createdBy).toBe(t.viewers[0]);
  });
});

describe("8. queries", () => {
  async function seeded() {
    const t = await restrictedSite(RULES, 1);
    const docs = [
      { id: "d1", n: 1, tag: "a", tags: ["red", "blue"], ok: true },
      { id: "d2", n: 2, tag: "b", tags: ["red"], ok: false },
      { id: "d3", n: 3, tag: "a", tags: ["green"], ok: true },
      { id: "d4", n: 4, tag: "c", tags: [], ok: false },
      { id: "d5", n: 5, tag: "b", tags: ["blue", "green"], ok: true },
      { id: "d6", n: 6, tag: "a", tags: ["red"] },
      { id: "d7", n: 7, tag: "c", tags: ["blue"], ok: true },
    ];
    for (const d of docs) {
      const { id, ...data } = d;
      const r = await api(`/v1/sites/${t.slug}/data/q`, t.owner.key, { method: "POST", json: { id, data } });
      expect(r.status).toBe(201);
    }
    const q = async (params: Record<string, string>, via: "api" | "site" = "site") => {
      const qs = new URLSearchParams(params).toString();
      const r =
        via === "api"
          ? await api(`/v1/sites/${t.slug}/data/q?${qs}`, t.owner.key)
          : await siteFetch(t.slug, `/.omee/data/q?${qs}`, { cookie: t.cookies[0] });
      return { status: r.status, body: (await r.json()) as any };
    };
    const ids = async (where: unknown, extra: Record<string, string> = {}) => {
      const r = await q({ where: JSON.stringify(where), orderBy: "n:asc", ...extra });
      expect(r.status, JSON.stringify(where)).toBe(200);
      return r.body.records.map((x: any) => x.id) as string[];
    };
    return { t, q, ids };
  }

  it("supports every where operator", async () => {
    const { ids } = await seeded();
    expect(await ids([["tag", "==", "a"]])).toEqual(["d1", "d3", "d6"]);
    expect(await ids([["tag", "!=", "a"]])).toEqual(["d2", "d4", "d5", "d7"]);
    expect(await ids([["n", "<", 3]])).toEqual(["d1", "d2"]);
    expect(await ids([["n", "<=", 3]])).toEqual(["d1", "d2", "d3"]);
    expect(await ids([["n", ">", 5]])).toEqual(["d6", "d7"]);
    expect(await ids([["n", ">=", 5]])).toEqual(["d5", "d6", "d7"]);
    expect(await ids([["tag", "in", ["b", "c"]]])).toEqual(["d2", "d4", "d5", "d7"]);
    expect(await ids([["tags", "array-contains", "red"]])).toEqual(["d1", "d2", "d6"]);
    expect(await ids([["tags", "array-contains", "blue"]])).toEqual(["d1", "d5", "d7"]);
    expect(await ids([["ok", "==", true]])).toEqual(["d1", "d3", "d5", "d7"]);
    expect(await ids([["ok", "==", false]])).toEqual(["d2", "d4"]);
    expect(await ids([["ok", "==", null]])).toEqual(["d6"]);
    expect(await ids([["tag", "==", "a"], ["n", ">", 1]])).toEqual(["d3", "d6"]); // AND
    expect(await ids([["tag", "==", "nobody"]])).toEqual([]);
  });

  it("supports orderBy, limit and default ordering", async () => {
    const { q } = await seeded();
    const asc = await q({ orderBy: "n:asc", limit: "3" });
    expect(asc.body.records.map((r: any) => r.id)).toEqual(["d1", "d2", "d3"]);
    const desc = await q({ orderBy: "n:desc", limit: "2" });
    expect(desc.body.records.map((r: any) => r.id)).toEqual(["d7", "d6"]);
    const byTag = await q({ orderBy: "tag:asc,", limit: "2" });
    expect(byTag.status).toBe(400);
    const dflt = await q({}); // updated_at desc
    expect(dflt.body.records).toHaveLength(7);
    expect(dflt.body.nextCursor).toBeNull();
    expect((await q({ limit: "0" })).status).toBe(400);
    expect((await q({ limit: "5000" })).body.records).toHaveLength(7); // clamped to max, not an error
    expect((await q({ orderBy: "n:asc" }, "api")).status).toBe(200); // control plane uses the same engine
  });

  it("pages with a cursor that stays stable across inserts", async () => {
    const { t, q } = await seeded();
    const page1 = await q({ orderBy: "n:asc", limit: "3" });
    expect(page1.body.nextCursor).toBeTruthy();
    // a write lands between pages: must not cause duplicates or skips of the remaining rows
    await api(`/v1/sites/${t.slug}/data/q`, t.owner.key, { method: "POST", json: { id: "d0", data: { n: 0, tag: "z" } } });
    await api(`/v1/sites/${t.slug}/data/q`, t.owner.key, { method: "POST", json: { id: "d8", data: { n: 8, tag: "z" } } });
    const seen = page1.body.records.map((r: any) => r.id);
    let cursor: string | null = page1.body.nextCursor;
    let guard = 0;
    while (cursor && guard++ < 10) {
      const p = await q({ orderBy: "n:asc", limit: "3", cursor });
      expect(p.status).toBe(200);
      seen.push(...p.body.records.map((r: any) => r.id));
      cursor = p.body.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length); // no duplicates
    expect(seen).toEqual(["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"]); // d0 sorts before the cursor
    expect((await q({ cursor: "!!!" })).status).toBe(400);
  });

  it("pages descending by the default updated_at order", async () => {
    const { q } = await seeded();
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const p = await q({ limit: "2", ...(cursor ? { cursor } : {}) });
      seen.push(...p.body.records.map((r: any) => r.id));
      cursor = p.body.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it("rejects SQL injection attempts in field names, operators and cursors", async () => {
    const { t, q } = await seeded();
    const attacks = [
      "n') OR 1=1 --",
      "n; DROP TABLE docs",
      "n' OR '1'='1",
      "data) FROM docs --",
      "a..b",
      "a.",
      "1abc",
      "n\u0000",
      "x".repeat(65),
      "$.n",
      "n-1",
      "n space",
    ];
    for (const f of attacks) {
      expect((await q({ where: JSON.stringify([[f, "==", 1]]) })).status, `where field ${JSON.stringify(f)}`).toBe(400);
      expect((await q({ orderBy: `${f}:asc` })).status, `orderBy ${JSON.stringify(f)}`).toBe(400);
    }
    expect((await q({ where: JSON.stringify([["n", "== 1 OR 1=1 --", 1]]) })).status).toBe(400);
    expect((await q({ where: JSON.stringify([["n", "in", "notarray"]]) })).status).toBe(400);
    expect((await q({ where: JSON.stringify([["n", "in", []]]) })).status).toBe(400);
    expect((await q({ where: JSON.stringify([["n", "==", { a: 1 }]]) })).status).toBe(400);
    expect((await q({ where: "not json" })).status).toBe(400);
    expect((await q({ where: JSON.stringify({ n: 1 }) })).status).toBe(400);
    // hostile VALUES are just values
    const hostile = await q({ where: JSON.stringify([["tag", "==", "a' OR '1'='1"]]) });
    expect(hostile.status).toBe(200);
    expect(hostile.body.records).toEqual([]);
    // table is still intact
    expect((await q({})).body.records).toHaveLength(7);
    void t;
  });
});

describe("9. If-Match", () => {
  it("rejects stale versions with version_mismatch for PUT, PATCH and DELETE", async () => {
    const t = await restrictedSite(RULES, 1);
    const [v] = t.cookies;
    const created = (await (await post(t.slug, v, "q", { n: 1 }, "i1")).json()) as any;
    expect(created.version).toBe(1);
    const call = (method: string, ifMatch: string, data?: object) =>
      siteFetch(t.slug, "/.omee/data/q/i1", { method, cookie: v, headers: { "if-match": ifMatch }, ...(data ? { json: { data } } : {}) });

    const ok = await call("PUT", "1", { n: 2 });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as any).version).toBe(2);

    const stale = await call("PUT", "1", { n: 3 });
    expect(stale.status).toBe(412);
    expect(((await stale.json()) as any).error.code).toBe("version_mismatch");
    expect((await call("PATCH", "1", { n: 3 })).status).toBe(412);
    expect((await call("DELETE", "1")).status).toBe(412);
    expect((await call("PUT", "abc", { n: 3 })).status).toBe(400);
    expect((await call("PATCH", '"2"', { n: 9 })).status).toBe(200); // quoted etag form
    const cur = (await (await siteFetch(t.slug, "/.omee/data/q/i1", { cookie: v })).json()) as any;
    expect(cur.data.n).toBe(9);
    expect(cur.version).toBe(3);
    expect((await call("DELETE", "3")).status).toBe(200);
  });
});

describe("12. per-collection rateLimit", () => {
  it("allows 3 writes per minute per viewer, then rate_limited; other viewers are unaffected", async () => {
    const t = await restrictedSite(RULES, 2);
    const [v1, v2] = t.cookies;
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await post(t.slug, v1, "limited", { i })).status);
    expect(codes).toEqual([201, 201, 201, 429, 429]);
    const r = await post(t.slug, v1, "limited", { i: 99 });
    expect(((await r.json()) as any).error.code).toBe("rate_limited");
    expect((await post(t.slug, v2, "limited", { i: 1 })).status).toBe(201);
    // the control plane is not rate limited
    expect((await api(`/v1/sites/${t.slug}/data/limited`, t.owner.key, { method: "POST", json: { data: { i: 1 } } })).status).toBe(201);
  });
});
