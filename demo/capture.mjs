// Publishes a real anonymous site on omee.io, adds RSVPs and screenshots the live page.
// Writes public/*.png and public/session.json (real output; the claim link is never saved).
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "omee-demo-"));
const site = join(dir, "rsvp");
cpSync("../examples/rsvp", site, { recursive: true, filter: (s) => !s.endsWith("state.json") });
const html = readFileSync(join(site, "index.html"), "utf8")
  .replace("<title>RSVP</title>", "<title>Friday dinner</title>")
  .replace("<h1>RSVP</h1>", "<h1>Friday dinner</h1>")
  .replace("</style>", `
  body{font:15px/1.5 Geist,Inter,system-ui,sans-serif;background:#FAF9F7;color:#1C1B1A;margin:28px 24px;padding:0;max-width:none}
  h1{font-size:28px;letter-spacing:-.02em;margin:0} h2{font-size:15px;margin:24px 0 8px}
  form{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:18px}
  #name{flex:1 1 100%;box-sizing:border-box;border:1px solid #D9D6D0;border-radius:8px;background:#fff}
  label{flex:1} button{background:#3730A3;color:#fff;border:0;border-radius:8px;padding:.5rem 1.2rem}
  ul{list-style:none;margin:0;padding:0} li{background:#fff;border:1px solid #E6E4E0;border-radius:8px;padding:9px 12px;margin-bottom:8px}
  </style>`);
writeFileSync(join(site, "index.html"), html);

const env = { ...process.env, OMEE_HOME: join(dir, "home") };
delete env.OMEE_API_KEY;
delete env.OMEE_API;
writeFileSync(join(dir, "omee.mjs"), await (await fetch("https://omee.io/omee.mjs")).text());
const omee = (...a) => execFileSync("node", [join(dir, "omee.mjs"), ...a], { cwd: dir, env, encoding: "utf8" });
const publish = omee("publish", "./rsvp").split("\n").filter((l) => l && !/claim/i.test(l));
const url = publish.join("\n").match(/url=(https:\/\/[a-z0-9-]+\.omee\.io\/)/)[1];
const slug = new URL(url).host.split(".")[0];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 460 }, deviceScaleFactor: 2 });
await page.goto(url);
await page.waitForSelector("text=viewing anonymously");
await page.screenshot({ path: "public/page0.png" });
let n = 0;
for (const name of ["Maya", "Arjun", "Sam"]) {
  await page.fill("#name", name);
  await page.click("button");
  await page.waitForSelector(`li:has-text("${name}")`);
  await page.screenshot({ path: `public/page${++n}.png` });
}
await browser.close();
const data = await (await fetch(`${url}.omee/data/entries`)).json();
const names = data.records.map((r) => ({ name: r.data.name, attending: r.data.attending })).reverse();
writeFileSync("public/session.json", JSON.stringify({ publish, url, slug, names }, null, 2));
rmSync(dir, { recursive: true, force: true });
console.log(readFileSync("public/session.json", "utf8"));
