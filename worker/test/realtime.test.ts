import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { api, originOf, restrictedSite, setAccess, siteUrl } from "./helpers";

const RULES = {
  collections: {
    leads: { read: "viewer", create: "viewer", update: "viewer", delete: "viewer" },
    ord: { read: "viewer", create: "viewer", update: "viewer", delete: "viewer" },
    secret: { read: "owner", create: "owner" },
  },
};

type Msg = Record<string, any>;

async function connect(slug: string, cookie: string | null, origin: string | null = originOf(slug)) {
  const headers: Record<string, string> = { Upgrade: "websocket" };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  const res = await SELF.fetch(siteUrl(slug, "/.omee/ws"), { headers });
  if (res.status !== 101) return { res, ws: null as any, msgs: [] as Msg[], send: (_: object) => {}, until: async (_: (m: Msg[]) => boolean, _ms?: number) => {}, flush: async () => {}, closed: () => false };
  const ws = res.webSocket!;
  ws.accept();
  const msgs: Msg[] = [];
  let isClosed = false;
  ws.addEventListener("message", (e: MessageEvent) => msgs.push(JSON.parse(e.data as string)));
  ws.addEventListener("close", () => (isClosed = true));
  const send = (o: object) => ws.send(JSON.stringify(o));
  const until = async (pred: (m: Msg[]) => boolean, ms = 3000) => {
    const t0 = Date.now();
    while (!pred(msgs)) {
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting; got ${JSON.stringify(msgs)}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  /** Round-trip a ping: every change sent before the pong has been delivered. */
  const flush = async () => {
    const before = msgs.filter((m) => m.t === "pong").length;
    send({ t: "ping" });
    await until((m) => m.filter((x) => x.t === "pong").length > before);
  };
  return { res, ws, msgs, send, until, flush, closed: () => isClosed };
}

const admin = (key: string, slug: string, method: string, path: string, body?: object) =>
  api(`/v1/sites/${slug}/data/${path}`, key, { method, ...(body ? { json: body } : {}) });

describe("10. realtime", () => {
  it("a filtered subscription sees added, modified, removed exactly once each", async () => {
    const t = await restrictedSite(RULES, 2);
    const a = await connect(t.slug, t.cookies[0]);
    const b = await connect(t.slug, t.cookies[1]); // unfiltered observer
    a.send({ t: "sub", sid: "s1", col: "leads", where: [["stage", "==", "Sent"]] });
    b.send({ t: "sub", sid: "all", col: "leads" });
    await a.until((m) => m.some((x) => x.t === "snapshot" && x.sid === "s1"));
    await b.until((m) => m.some((x) => x.t === "snapshot"));
    expect(a.msgs.find((m) => m.t === "snapshot")!.records).toEqual([]);

    await admin(t.owner.key, t.slug, "POST", "leads", { id: "L1", data: { stage: "New", name: "x" } }); // outside filter
    await admin(t.owner.key, t.slug, "PATCH", "leads/L1", { data: { stage: "Sent" } }); // enters
    await admin(t.owner.key, t.slug, "PATCH", "leads/L1", { data: { name: "renamed" } }); // stays in
    await admin(t.owner.key, t.slug, "PATCH", "leads/L1", { data: { stage: "Done" } }); // leaves
    await admin(t.owner.key, t.slug, "PATCH", "leads/L1", { data: { name: "again" } }); // still out
    await a.flush();
    await b.flush();

    const changes = a.msgs.filter((m) => m.t === "change");
    expect(changes.map((c) => c.kind)).toEqual(["added", "modified", "removed"]);
    expect(changes[0].record).toMatchObject({ id: "L1", data: { stage: "Sent" }, version: 2 });
    expect(changes[1].record.data.name).toBe("renamed");
    expect(changes[2].record.data.stage).toBe("Done"); // removed carries the record as it is now
    // the unfiltered observer saw every write: 1 added + 4 modified
    expect(b.msgs.filter((m) => m.t === "change").map((c) => c.kind)).toEqual(["added", "modified", "modified", "modified", "modified"]);

    // deleting a record that matches the filter removes it from the view
    await admin(t.owner.key, t.slug, "PATCH", "leads/L1", { data: { stage: "Sent" } });
    await admin(t.owner.key, t.slug, "DELETE", "leads/L1");
    await a.flush();
    expect(a.msgs.filter((m) => m.t === "change").map((c) => c.kind)).toEqual(["added", "modified", "removed", "added", "removed"]);
    a.ws.close();
    b.ws.close();
  });

  it("writes made by a viewer over REST reach other sockets too (single write path)", async () => {
    const t = await restrictedSite(RULES, 2);
    const watcher = await connect(t.slug, t.cookies[1]);
    watcher.send({ t: "sub", sid: "w", col: "leads" });
    await watcher.until((m) => m.some((x) => x.t === "snapshot"));
    const r = await SELF.fetch(siteUrl(t.slug, "/.omee/data/leads"), {
      method: "POST",
      headers: { cookie: t.cookies[0], origin: originOf(t.slug), "content-type": "application/json" },
      body: JSON.stringify({ id: "v1", data: { stage: "New" } }),
    });
    expect(r.status).toBe(201);
    await watcher.until((m) => m.some((x) => x.t === "change"));
    expect(watcher.msgs.find((m) => m.t === "change")).toMatchObject({ kind: "added", record: { id: "v1", createdBy: t.viewers[0] } });
    watcher.ws.close();
  });

  it("a limit:2 subscription reorders correctly as the window shifts", async () => {
    const t = await restrictedSite(RULES, 1);
    const c = await connect(t.slug, t.cookies[0]);
    c.send({ t: "sub", sid: "top", col: "ord", orderBy: "n:asc", limit: 2 });
    await c.until((m) => m.some((x) => x.t === "snapshot"));

    // Client-side view: apply snapshot + changes, order by n.
    const view = new Map<string, any>();
    const apply = () => {
      view.clear();
      for (const m of c.msgs) {
        if (m.t === "snapshot") for (const r of m.records) view.set(r.id, r);
        if (m.t === "change") m.kind === "removed" ? view.delete(m.record.id) : view.set(m.record.id, m.record);
      }
      return [...view.values()].sort((x, y) => x.data.n - y.data.n).map((r) => r.id);
    };
    const step = async (method: string, path: string, body?: object) => {
      await admin(t.owner.key, t.slug, method, path, body);
      await c.flush();
      return apply();
    };

    expect(await step("POST", "ord", { id: "a", data: { n: 10 } })).toEqual(["a"]);
    expect(await step("POST", "ord", { id: "b", data: { n: 20 } })).toEqual(["a", "b"]);
    expect(await step("POST", "ord", { id: "c", data: { n: 30 } })).toEqual(["a", "b"]); // outside the window: no change
    expect(c.msgs.filter((m) => m.t === "change" && m.record.id === "c")).toHaveLength(0);
    expect(await step("POST", "ord", { id: "z", data: { n: 5 } })).toEqual(["z", "a"]); // pushes b out
    expect(c.msgs.filter((m) => m.t === "change" && m.kind === "removed" && m.record.id === "b")).toHaveLength(1);
    expect(await step("PATCH", "ord/a", { data: { n: 99 } })).toEqual(["z", "b"]); // a falls out, b returns
    expect(await step("PATCH", "ord/z", { data: { n: 25 } })).toEqual(["b", "z"]); // reorder inside the window
    expect(await step("DELETE", "ord/b")).toEqual(["z", "c"]); // delete pulls the next one in
    c.ws.close();
  });

  it("a viewer without read access gets forbidden; max 20 subs per socket; bad input is rejected", async () => {
    const t = await restrictedSite(RULES, 1);
    const v = await connect(t.slug, t.cookies[0]);
    v.send({ t: "sub", sid: "nope", col: "secret" });
    await v.until((m) => m.some((x) => x.t === "error"));
    expect(v.msgs.find((m) => m.t === "error")).toMatchObject({ sid: "nope", code: "forbidden" });
    await admin(t.owner.key, t.slug, "POST", "secret", { data: { k: 1 } });
    await v.flush();
    expect(v.msgs.filter((m) => m.t === "change" || m.t === "snapshot")).toHaveLength(0); // never leaked

    const o = await connect(t.slug, t.ownerCookie);
    o.send({ t: "sub", sid: "ok", col: "secret" });
    await o.until((m) => m.some((x) => x.t === "snapshot"));
    expect(o.msgs.find((m) => m.t === "snapshot")!.records).toHaveLength(1);

    for (let i = 0; i < 21; i++) v.send({ t: "sub", sid: `s${i}`, col: "leads" });
    await v.until((m) => m.filter((x) => x.t === "snapshot").length >= 20);
    await v.until((m) => m.some((x) => x.t === "error" && x.sid === "s20"));
    expect(v.msgs.find((m) => m.t === "error" && m.sid === "s20")).toMatchObject({ code: "invalid" });

    v.send({ t: "sub", sid: "bad", col: "leads", where: [["x'; DROP TABLE docs;--", "==", 1]] });
    await v.until((m) => m.some((x) => x.t === "error" && x.sid === "bad"));
    v.send({ t: "unsub", sid: "s0" });
    v.send("not json" as any);
    v.ws.send("not json");
    await v.flush();
    v.ws.close();
    o.ws.close();
  });

  it("rejects cross-origin and anonymous upgrades", async () => {
    const t = await restrictedSite(RULES, 1);
    expect((await connect(t.slug, t.cookies[0], "http://evil.example")).res.status).toBe(403);
    expect((await connect(t.slug, t.cookies[0], null)).res.status).toBe(403); // no Origin at all
    expect((await connect(t.slug, null)).res.status).toBe(403); // restricted + anonymous
    const plain = await SELF.fetch(siteUrl(t.slug, "/.omee/ws"), { headers: { cookie: t.cookies[0] } });
    expect(plain.status).toBe(426);
    const ok = await connect(t.slug, t.cookies[0]);
    expect(ok.res.status).toBe(101);
    ok.ws.close();
  });

  it("client-supplied identity headers are ignored", async () => {
    const t = await restrictedSite(RULES, 1);
    const res = await SELF.fetch(siteUrl(t.slug, "/.omee/ws"), {
      headers: { Upgrade: "websocket", Origin: originOf(t.slug), Cookie: t.cookies[0], "x-omee-level": "owner", "x-omee-email": t.owner.email },
    });
    const ws = res.webSocket!;
    ws.accept();
    const msgs: Msg[] = [];
    ws.addEventListener("message", (e: MessageEvent) => msgs.push(JSON.parse(e.data as string)));
    ws.send(JSON.stringify({ t: "sub", sid: "x", col: "secret" })); // owner-only collection
    await new Promise((r) => setTimeout(r, 300));
    expect(msgs.find((m) => m.t === "error")).toMatchObject({ code: "forbidden" });
    ws.close();
  });

  it("changing the allowlist closes sockets issued under the old policy", async () => {
    const t = await restrictedSite(RULES, 2);
    const a = await connect(t.slug, t.cookies[0]);
    a.send({ t: "sub", sid: "s", col: "leads" });
    await a.until((m) => m.some((x) => x.t === "snapshot"));
    await setAccess(t.owner.key, t.slug, { mode: "restricted", allowedEmails: [t.viewers[1]] });
    const t0 = Date.now();
    while (!a.closed() && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
    expect(a.closed()).toBe(true);
    // and the old cookie cannot reconnect
    expect((await connect(t.slug, t.cookies[0])).res.status).toBe(403);
  });

  it("deleting the site closes its sockets", async () => {
    const t = await restrictedSite(RULES, 1);
    const a = await connect(t.slug, t.cookies[0]);
    a.send({ t: "ping" });
    await a.until((m) => m.some((x) => x.t === "pong"));
    expect((await api(`/v1/sites/${t.slug}`, t.owner.key, { method: "DELETE" })).status).toBe(200);
    const t0 = Date.now();
    while (!a.closed() && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
    expect(a.closed()).toBe(true);
  });
});
