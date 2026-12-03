// Minimal websocket client for scripts/e2e.sh. Node 22+ (global WebSocket accepts headers).
// usage: node e2e-ws.mjs <ws-url> <origin> <cookie> <col> <expect-snapshot-count> <expect-change-after-ms>
const [url, origin, cookie, col, expectSnap, triggerFile] = process.argv.slice(2);
import { existsSync, readFileSync } from "node:fs";
const ws = new WebSocket(url, { headers: { Origin: origin, Cookie: cookie } });
const done = (code, msg) => { console.log(msg); try { ws.close(); } catch {} process.exit(code); };
const timer = setTimeout(() => done(1, "ws: timed out"), 20000);
let snap = false;
ws.onopen = () => ws.send(JSON.stringify({ t: "sub", sid: "e2e", col, orderBy: "createdAt:asc", limit: 100 }));
ws.onerror = (e) => done(1, `ws: error ${e.message ?? ""}`);
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.t === "snapshot") {
    snap = true;
    if (m.records.length !== Number(expectSnap)) return done(1, `ws: expected ${expectSnap} records in snapshot, got ${m.records.length}`);
    console.log(`ws: snapshot ok (${m.records.length})`);
    // tell the shell script we're subscribed so it can trigger a write
    import("node:fs").then((fs) => fs.writeFileSync(triggerFile, "ready"));
  } else if (m.t === "change" && snap) {
    clearTimeout(timer);
    done(m.kind === "added" ? 0 : 1, `ws: live change received kind=${m.kind} name=${m.record?.data?.name}`);
  } else if (m.t === "error") done(1, `ws: server error ${m.code}`);
};
