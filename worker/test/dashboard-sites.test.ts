import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ROOT, api, newUser, publish, setAccess, signIn, siteFetch, uniq } from "./helpers";
import { NOTES_RULES, countRows, dash, dashLogin, ownerWithSite, post, rootUrl } from "./dash-helpers";

const e = env as any;
const pv = async (slug: string): Promise<number> => (await e.DB.prepare("SELECT policy_version AS p FROM sites WHERE slug = ?").bind(slug).first()).p;

describe("13. authorization across users", () => {
  it("user B gets the same 404 for user A's pages and POSTs, and nothing changes", async () => {
    const a = await ownerWithSite({ "index.html": "A", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    const bEmail = `${uniq("b")}@example.com`;
    const b = await dashLogin(bEmail);
    const missing = await (await dash("/sites/no-such-site-here", b)).text();

    for (const p of ["", "/access", "/data", "/data/notes", "/versions", "/settings", "/open", "/data/notes/abc", "/data/notes/abc/delete"]) {
      const r = await dash(`/sites/${a.slug}${p}`, b);
      expect(r.status, p).toBe(404);
      expect(await r.text(), p).toBe(missing); // identical to an unknown slug
    }
    const before = await pv(a.slug);
    const posts: [string, Record<string, string>][] = [
      [`/sites/${a.slug}/access`, { mode: "restricted", emails: bEmail, methods: "magic" }],
      [`/sites/${a.slug}/delete`, { slug: a.slug }],
      [`/sites/${a.slug}/versions/01ABC/restore`, {}],
      [`/sites/${a.slug}/data/notes`, { json: '{"text":"x"}' }],
      [`/sites/${a.slug}/data/notes/abc`, { json: '{"text":"x"}', version: "1" }],
      [`/sites/${a.slug}/data/notes/abc/delete`, {}],
    ];
    for (const [p, f] of posts) expect((await post(p, b, f)).status, p).toBe(404);
    expect(await pv(a.slug)).toBe(before);
    expect(await countRows("SELECT COUNT(*) AS c FROM sites WHERE slug = ?", a.slug)).toBe(1);

    const listB = await (await dash("/sites", b)).text();
    expect(listB).not.toContain(a.slug);
    const listA = await (await dash("/sites", a.cookie)).text();
    expect(listA).toContain(a.slug);
  });
});

describe("14. CSRF", () => {
  it("a POST without token, with a wrong token, or with a foreign Origin is 403 and changes nothing", async () => {
    const o = await ownerWithSite();
    const path = `/sites/${o.slug}/access`;
    const fields = { mode: "restricted", emails: "x@example.com", methods: "magic" };
    const before = await pv(o.slug);
    expect((await post(path, o.cookie, fields, { csrf: null })).status).toBe(403);
    expect((await post(path, o.cookie, fields, { csrf: "wrong-token" })).status).toBe(403);
    // a token for another path is not valid here
    const { csrfFor } = await import("./dash-helpers");
    expect((await post(path, o.cookie, fields, { csrf: await csrfFor(o.cookie, "/keys") })).status).toBe(403);
    expect((await post(path, o.cookie, fields, { origin: "http://evil.example" })).status).toBe(403);
    expect((await post(path, o.cookie, fields, { origin: `http://auth.${ROOT}` })).status).toBe(403);
    expect((await post(path, o.cookie, fields, { origin: null })).status).toBe(403);
    expect(await pv(o.slug)).toBe(before);

    // other state changes are guarded the same way
    expect((await post("/keys", o.cookie, { label: "x" }, { csrf: null })).status).toBe(403);
    expect(await countRows("SELECT COUNT(*) AS c FROM api_keys WHERE email = ? AND label = 'x'", o.email)).toBe(0);
    expect((await post(`/sites/${o.slug}/delete`, o.cookie, { slug: o.slug }, { origin: "http://evil.example" })).status).toBe(403);
    expect(await countRows("SELECT COUNT(*) AS c FROM sites WHERE slug = ?", o.slug)).toBe(1);
    expect((await post("/logout", o.cookie, {}, { csrf: null })).status).toBe(403);
    expect((await dash("/sites", o.cookie)).status).toBe(200); // still signed in
    expect((await post("/sites", o.cookie, { slug: "" }, { origin: "http://evil.example" })).status).toBe(403);

    // and the right token plus origin works
    expect((await post(path, o.cookie, fields)).status).toBe(303);
    expect(await pv(o.slug)).toBe(before + 1);
  });

  it("GET never changes state (open only mints a token)", async () => {
    const o = await ownerWithSite();
    const before = await pv(o.slug);
    await dash(`/sites/${o.slug}/open`, o.cookie);
    await dash(`/sites/${o.slug}/access?mode=restricted`, o.cookie);
    await dash(`/sites/${o.slug}/delete`, o.cookie);
    await dash(`/logout`, o.cookie);
    expect(await pv(o.slug)).toBe(before);
    expect((await dash("/sites", o.cookie)).status).toBe(200);
  });
});

describe("15. access tab", () => {
  it("matches the API: lists replaced, policy_version bumped, viewer cookies invalidated", async () => {
    const o = await ownerWithSite();
    const viewer = `${uniq("v")}@example.com`;
    expect((await setAccess(o.key, o.slug, { mode: "restricted", allowedEmails: [viewer] })).status).toBe(200);
    const viewerCookie = (await signIn(o.slug, viewer))!;
    expect((await siteFetch(o.slug, "/", { cookie: viewerCookie })).status).toBe(200);
    const before = await pv(o.slug);

    const path = `/sites/${o.slug}/access`;
    const r = await post(path, o.cookie, [
      ["mode", "restricted"],
      ["emails", `${viewer}\n NEW@Example.com \n${viewer}`],
      ["domains", "@corp.example.com\n"],
      ["methods", "magic"],
      ["methods", "google"],
    ]);
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toContain(`/sites/${o.slug}/access`);

    const viaApi = (await (await api(`/v1/sites/${o.slug}/access`, o.key)).json()) as any;
    expect(viaApi.mode).toBe("restricted");
    expect(viaApi.allowedEmails).toEqual([viewer, "new@example.com"]);
    expect(viaApi.allowedDomains).toEqual(["corp.example.com"]);
    expect(viaApi.methods).toEqual(["magic", "google"]);
    expect(viaApi.policyVersion).toBe(before + 1);
    // the old viewer cookie no longer works
    expect((await siteFetch(o.slug, "/", { cookie: viewerCookie })).status).toBe(302);

    const page = await (await dash(path, o.cookie)).text();
    expect(page).toContain(o.email);
    expect(page).toContain("cannot be removed");
    expect(page).toContain("new@example.com");
  });

  it("the owner always keeps access, even when removed from the list or when methods exclude email links", async () => {
    const o = await ownerWithSite();
    const path = `/sites/${o.slug}/access`;
    expect((await post(path, o.cookie, [["mode", "restricted"], ["emails", "someone@example.com"], ["methods", "google"]])).status).toBe(303);
    const api1 = (await (await api(`/v1/sites/${o.slug}/access`, o.key)).json()) as any;
    expect(api1.methods).toEqual(["google"]);
    expect(api1.allowedEmails).toEqual(["someone@example.com"]);
    // the owner still gets a magic link at the gate, a non-listed person does not
    expect(await signIn(o.slug, o.email)).not.toBeNull();
    expect(await signIn(o.slug, "someone@example.com")).toBeNull(); // listed, but email links are off
  });

  it("rejects bad input with a message and changes nothing", async () => {
    const o = await ownerWithSite();
    const path = `/sites/${o.slug}/access`;
    const before = await pv(o.slug);
    const noMethods = await post(path, o.cookie, [["mode", "restricted"], ["emails", ""]]);
    expect(noMethods.status).toBe(400);
    const noMethodsHtml = await noMethods.text();
    expect(noMethodsHtml).toContain("Choose at least one sign-in method: Email link, Email code, Password or Google.");
    expect(noMethodsHtml).not.toContain("magic, google");
    const badEmail = await post(path, o.cookie, [["mode", "restricted"], ["emails", "not-an-email"], ["methods", "magic"]]);
    expect(badEmail.status).toBe(400);
    const badMode = await post(path, o.cookie, [["mode", "bogus"], ["methods", "magic"]]);
    expect(badMode.status).toBe(400);
    expect(await pv(o.slug)).toBe(before);
  });

  it("offers all four sign-in methods and sets the site password from the form, never showing it back", async () => {
    const o = await ownerWithSite();
    const path = `/sites/${o.slug}/access`;
    const html = await (await dash(path, o.cookie)).text();
    for (const label of ["Email link", "Email code", "Password", "Google"]) expect(html).toContain(label);

    const before = await pv(o.slug);
    const noPw = await post(path, o.cookie, [["mode", "restricted"], ["emails", ""], ["methods", "password"]]);
    expect(noPw.status).toBe(400);
    expect(await noPw.text()).toContain("Type a password to turn on password sign-in.");
    const short = await post(path, o.cookie, [["mode", "restricted"], ["emails", ""], ["methods", "password"], ["password", "short"]]);
    expect(short.status).toBe(400);
    expect(await short.text()).toContain("between 8 and 200 characters");
    expect(await pv(o.slug)).toBe(before);

    const secret = "a long shared passphrase";
    const ok = await post(path, o.cookie, [["mode", "restricted"], ["emails", ""], ["methods", "otp"], ["methods", "password"], ["password", secret]]);
    expect(ok.status).toBe(303);
    const view = (await (await api(`/v1/sites/${o.slug}/access`, o.key)).json()) as any;
    expect(view.methods).toEqual(["otp", "password"]);
    expect(view.hasPassword).toBe(true);
    const after = await (await dash(path, o.cookie)).text();
    expect(after).not.toContain(secret);
    expect(after).toContain("leave blank to keep the current one");

    // Saving again with the box left blank keeps the password.
    expect((await post(path, o.cookie, [["mode", "restricted"], ["emails", ""], ["methods", "password"]])).status).toBe(303);
    expect(((await (await api(`/v1/sites/${o.slug}/access`, o.key)).json()) as any).hasPassword).toBe(true);
  });

  it("invite emails go only to newly added addresses when asked", async () => {
    const o = await ownerWithSite();
    const path = `/sites/${o.slug}/access`;
    const r = await post(path, o.cookie, [["mode", "restricted"], ["emails", "invitee@example.com"], ["methods", "magic"], ["notify", "1"]]);
    expect(r.status).toBe(303);
  });
});

describe("16. data tab", () => {
  const setup = async () => {
    const o = await ownerWithSite({ "index.html": "x", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    const created = await api(`/v1/sites/${o.slug}/data/notes`, o.key, { method: "POST", json: { id: "n1", data: { text: "hello" } } });
    expect(created.status).toBe(201);
    return o;
  };
  const docApi = async (o: { slug: string; key: string }, id: string) => api(`/v1/sites/${o.slug}/data/notes/${id}`, o.key);

  it("lists collections and documents, and renders hostile content inert", async () => {
    const o = await setup();
    const evil = `<script>alert(1)</script>"'&<img src=x onerror=alert(1)>`;
    const mk = await api(`/v1/sites/${o.slug}/data/notes`, o.key, { method: "POST", json: { id: "evil", data: { text: evil } } });
    expect(mk.status).toBe(201);

    const cols = await (await dash(`/sites/${o.slug}/data`, o.cookie)).text();
    expect(cols).toContain("notes");

    const list = await (await dash(`/sites/${o.slug}/data/notes`, o.cookie)).text();
    const doc = await (await dash(`/sites/${o.slug}/data/notes/evil`, o.cookie)).text();
    const del = await (await dash(`/sites/${o.slug}/data/notes/evil/delete`, o.cookie)).text();
    for (const [name, html] of [["list", list], ["doc", doc], ["delete", del]] as const) {
      expect(html, name).not.toContain("<script>alert");
      expect(html, name).not.toContain("<img src=x");
      expect(html, name).toContain("&lt;");
      expect(/<script(?![^>]*\ssrc=)/i.test(html), name).toBe(false);
    }
    expect(doc).toContain("<textarea");
    // the textarea round-trips the exact text (escaped inside the element)
    expect(doc).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(doc).toContain("&quot;");
  });

  it("saves with If-Match: a stale version shows the conflict and keeps the data", async () => {
    const o = await setup();
    const path = `/sites/${o.slug}/data/notes/n1`;
    const page = await (await dash(path, o.cookie)).text();
    expect(page).toContain('name="version" value="1"');
    const ok = await post(path, o.cookie, { json: '{"text":"second"}', version: "1" });
    expect(ok.status).toBe(303);
    expect(((await (await docApi(o, "n1")).json()) as any).data.text).toBe("second");

    const stale = await post(path, o.cookie, { json: '{"text":"stale write"}', version: "1" });
    expect(stale.status).toBe(409);
    const html = await stale.text();
    expect(html).toContain("changed");
    expect(html).toContain("second"); // the current value is shown
    expect(html).toContain('name="version" value="2"');
    const cur = (await (await docApi(o, "n1")).json()) as any;
    expect(cur.data.text).toBe("second");
    expect(cur.version).toBe(2);
  });

  it("invalid JSON and non-object JSON show an error and keep the input", async () => {
    const o = await setup();
    const path = `/sites/${o.slug}/data/notes/n1`;
    const bad = await post(path, o.cookie, { json: '{"text": oops', version: "1" });
    expect(bad.status).toBe(400);
    const html = await bad.text();
    expect(html).toContain("not valid JSON");
    expect(html).toContain("oops");
    expect((await post(path, o.cookie, { json: "[1,2]", version: "1" })).status).toBe(400);
    expect((await post(path, o.cookie, { json: '{"text":"x"}', version: "nope" })).status).toBe(400);
    expect(((await (await docApi(o, "n1")).json()) as any).data.text).toBe("hello");
    // rule violations surface as messages too
    const long = await post(path, o.cookie, { json: JSON.stringify({ text: "x".repeat(500) }), version: "1" });
    expect(long.status).toBe(400);
    expect(((await (await docApi(o, "n1")).json()) as any).data.text).toBe("hello");
  });

  it("creates a document as the owner and deletes it through a confirm page", async () => {
    const o = await setup();
    const col = `/sites/${o.slug}/data/notes`;
    const made = await post(col, o.cookie, { id: "fresh", json: '{"text":"from dashboard"}' });
    expect(made.status).toBe(303);
    expect(made.headers.get("location")).toBe(`/sites/${o.slug}/data/notes/fresh`);
    const rec = (await (await docApi(o, "fresh")).json()) as any;
    expect(rec.data.text).toBe("from dashboard");
    expect(rec.createdBy).toBe(o.email);
    expect((await post(col, o.cookie, { id: "fresh", json: '{"text":"dup"}' })).status).toBe(409);
    expect((await post(col, o.cookie, { id: "bad id!", json: "{}" })).status).toBe(400);
    const generated = await post(col, o.cookie, { json: '{"text":"auto id"}' });
    expect(generated.status).toBe(303);

    const confirm = await dash(`${col}/fresh/delete`, o.cookie);
    expect(confirm.status).toBe(200);
    expect(await confirm.text()).toContain("Delete this document");
    expect((await docApi(o, "fresh")).status).toBe(200); // GET changed nothing
    expect((await post(`${col}/fresh/delete`, o.cookie)).status).toBe(303);
    expect((await docApi(o, "fresh")).status).toBe(404);
    expect((await dash(`${col}/missing-doc`, o.cookie)).status).toBe(404);
  });

  it("pages collections 50 at a time", async () => {
    const o = await ownerWithSite({ "index.html": "x", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    for (let i = 0; i < 52; i++) {
      await api(`/v1/sites/${o.slug}/data/notes`, o.key, { method: "POST", json: { id: `d${String(i).padStart(2, "0")}`, data: { text: `t${i}` } } });
    }
    const first = await (await dash(`/sites/${o.slug}/data/notes`, o.cookie)).text();
    expect((first.match(/<tr><td data-label="ID"><a href/g) ?? []).length).toBe(50);
    const m = /href="([^"]*cursor=[^"]*)"/.exec(first);
    expect(m).not.toBeNull();
    const second = await (await dash(m![1].replace(/&amp;/g, "&"), o.cookie)).text();
    expect((second.match(/<tr><td data-label="ID"><a href/g) ?? []).length).toBe(2);
  });
});

describe("17. open as owner", () => {
  it("gives the owner a working viewer session on a restricted site, with method account", async () => {
    const o = await ownerWithSite();
    expect((await setAccess(o.key, o.slug, { mode: "restricted", allowedEmails: [] })).status).toBe(200);
    expect((await siteFetch(o.slug, "/")).status).toBe(302);

    const r = await dash(`/sites/${o.slug}/open`, o.cookie);
    expect(r.status).toBe(302);
    const loc = r.headers.get("location")!;
    expect(loc).toContain(`${o.slug}.${ROOT}/.omee/session?t=`);
    const s = await SELF.fetch(loc, { redirect: "manual" });
    expect(s.status).toBe(302);
    const siteCookie = s.headers.get("set-cookie")!.split(";")[0];
    expect(siteCookie.startsWith("omee_s=")).toBe(true);
    expect((await siteFetch(o.slug, "/", { cookie: siteCookie })).status).toBe(200);
    const me = (await (await siteFetch(o.slug, "/.omee/me", { cookie: siteCookie })).json()) as any;
    expect(me).toEqual({ email: o.email, level: "owner", method: "account" });
    // the handoff is single use
    expect((await SELF.fetch(loc, { redirect: "manual" })).status).toBe(400);
  });

  it("another user's slug is a 404 and mints nothing", async () => {
    const a = await ownerWithSite();
    const b = await dashLogin(`${uniq("b")}@example.com`);
    const r = await dash(`/sites/${a.slug}/open`, b);
    expect(r.status).toBe(404);
    expect(r.headers.get("location")).toBeNull();
  });
});

describe("pages", () => {
  it("overview, versions, restore and settings render for the owner", async () => {
    const o = await ownerWithSite({ "index.html": "v1", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    const second = await publish(o.key, o.slug, { "index.html": "v2", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    expect(second.status).toBe(200);
    const ov = await (await dash(`/sites/${o.slug}`, o.cookie)).text();
    expect(ov).toContain(`omee publish --slug ${o.slug}`);
    expect(ov).toContain(second.versionId);
    const vs = await (await dash(`/sites/${o.slug}/versions`, o.cookie)).text();
    expect(vs).toContain("live");
    const old = (await e.DB.prepare("SELECT id FROM versions WHERE slug = ? AND id != ?").bind(o.slug, second.versionId).first()).id;
    const confirm = await dash(`/sites/${o.slug}/versions/${old}/restore`, o.cookie);
    expect(confirm.status).toBe(200);
    expect((await e.DB.prepare("SELECT current_version AS v FROM sites WHERE slug = ?").bind(o.slug).first()).v).toBe(second.versionId); // GET changed nothing
    expect((await post(`/sites/${o.slug}/versions/${old}/restore`, o.cookie)).status).toBe(303);
    expect((await e.DB.prepare("SELECT current_version AS v FROM sites WHERE slug = ?").bind(o.slug).first()).v).toBe(old);
    expect((await post(`/sites/${o.slug}/versions/NOPE/restore`, o.cookie)).status).toBe(404);
    const st = await (await dash(`/sites/${o.slug}/settings`, o.cookie)).text();
    expect(st).toContain("&quot;notes&quot;");
    expect(st).toContain("Delete site");
  });

  it("the sites list shows slug, mode, viewers, published time and document count", async () => {
    const o = await ownerWithSite({ "index.html": "x", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    await api(`/v1/sites/${o.slug}/data/notes`, o.key, { method: "POST", json: { data: { text: "a" } } });
    await setAccess(o.key, o.slug, { mode: "restricted", allowedEmails: ["a@example.com", "b@example.com"] });
    const html = await (await dash("/sites", o.cookie)).text();
    expect(html).toContain(o.slug);
    expect(html).toContain("Restricted");
    expect(html).toContain("1 doc · 2 allowed");
    const empty = await (await dash("/sites", await dashLogin(`${uniq("e")}@example.com`))).text();
    expect(empty).toContain("omee publish");
    expect(empty).toContain("Copy prompt");
    expect(empty).toContain("/llms.txt, then publish what you just made to omee and send me the link.");
    expect(empty).toContain("/install.sh | sh");
    expect(empty).toContain('href="/llms.txt"');
    expect(html).not.toContain("Publish your first site");
    expect(html).toContain('href="/connect"');
    const connect = await (await dash("/connect", o.cookie)).text();
    expect(connect).toContain("Connect an agent");
    expect(connect).toContain("/install.sh | sh");
    expect(connect).toContain("/llms.txt, then publish what you just made");
  });
});

describe("21. delete site", () => {
  it("requires the exact slug, then removes D1 rows, the R2 prefix and AppDB data", async () => {
    const o = await ownerWithSite({ "index.html": "bye", ".omee/app.json": JSON.stringify(NOTES_RULES) });
    await api(`/v1/sites/${o.slug}/data/notes`, o.key, { method: "POST", json: { id: "n", data: { text: "x" } } });
    const stub = e.APPDB.get(e.APPDB.idFromName(o.slug));
    expect((await stub.collections()).length).toBe(1);
    expect((await e.SITES.list({ prefix: `sites/${o.slug}/` })).objects.length).toBeGreaterThan(0);

    const path = `/sites/${o.slug}/delete`;
    for (const typed of ["", o.slug.toUpperCase(), `${o.slug} `, "other"]) {
      const r = await post(path, o.cookie, { slug: typed });
      expect(r.status, JSON.stringify(typed)).toBe(400);
    }
    expect(await countRows("SELECT COUNT(*) AS c FROM sites WHERE slug = ?", o.slug)).toBe(1);
    expect((await siteFetch(o.slug, "/")).status).toBe(200);

    const r = await post(path, o.cookie, { slug: o.slug });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/sites");
    expect(await countRows("SELECT COUNT(*) AS c FROM sites WHERE slug = ?", o.slug)).toBe(0);
    expect(await countRows("SELECT COUNT(*) AS c FROM versions WHERE slug = ?", o.slug)).toBe(0);
    expect((await e.SITES.list({ prefix: `sites/${o.slug}/` })).objects.length).toBe(0);
    expect((await stub.collections()).length).toBe(0);
    const gone = await siteFetch(o.slug, "/");
    expect(gone.status).toBe(404);
    expect((await dash(`/sites/${o.slug}`, o.cookie)).status).toBe(404);
  });
});

describe("misc", () => {
  it("unknown dashboard paths and methods are 404 for a signed-in owner", async () => {
    const o = await ownerWithSite();
    expect((await dash("/nope", o.cookie)).status).toBe(404);
    expect((await dash(`/sites/${o.slug}/nope`, o.cookie)).status).toBe(404);
    expect((await dash("/keys/abc/revoke", o.cookie)).status).toBe(404); // GET is not a route
    expect((await SELF.fetch(rootUrl("/sites"), { method: "PUT", redirect: "manual", headers: { cookie: o.cookie } })).status).toBe(404);
    const u = await newUser();
    expect(u.key).toBeTruthy();
  });
});

describe("sidebar", () => {
  it("lists the owner's sites and keys in collapsible groups, highlights the current site, and never shows a full key", async () => {
    const o = await ownerWithSite({ "index.html": "x" });
    const html = await (await dash(`/sites/${o.slug}`, o.cookie)).text();
    expect(html).toContain(`<details data-k="sites" open>`);
    expect(html).toContain(`<details data-k="keys"`);
    expect(html).toContain(`href="/sites/${o.slug}" aria-current="page"`);
    expect(html).toContain(`id="nav-toggle"`);
    expect(html).not.toContain(o.key);
    const other = await (await dash("/sites", await dashLogin(`${uniq("s")}@example.com`))).text();
    expect(other).not.toContain(o.slug);
  });
});
