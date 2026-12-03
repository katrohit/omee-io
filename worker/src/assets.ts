/** The dashboard's one stylesheet and one script, served by the Worker (CSP: style-src 'self'; script-src 'self'). */

export const APP_CSS = `:root{color-scheme:light dark;--fg:#111;--bg:#fff;--mut:#666;--line:#ddd;--card:#f6f6f7;--acc:#111;--on:#fff;--err:#b00020;--ok:#0a7a33}
@media (prefers-color-scheme:dark){:root{--fg:#eee;--bg:#111;--mut:#9a9a9a;--line:#333;--card:#1b1b1c;--acc:#eee;--on:#111;--err:#ff6b81;--ok:#4cd07d}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:var(--fg);background:var(--bg)}
a{color:inherit}
header.top{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;padding:.75rem 1rem;border-bottom:1px solid var(--line)}
header.top .brand{font-weight:700;text-decoration:none}
header.top nav{display:flex;gap:1rem;flex:1}
header.top form{margin:0}
main{max-width:52rem;margin:0 auto;padding:1.25rem 1rem 4rem}
main.narrow{max-width:26rem;margin-top:10vh}
h1{font-size:1.5rem;margin:.25rem 0 1rem}
h2{font-size:1.1rem;margin:1.75rem 0 .5rem}
p,li{overflow-wrap:anywhere}
.mut{color:var(--mut)}
.msg{padding:.6rem .8rem;border-radius:6px;margin:.75rem 0;border:1px solid var(--line);background:var(--card)}
.msg.err{border-color:var(--err);color:var(--err)}
.msg.ok{border-color:var(--ok);color:var(--ok)}
.tabs{display:flex;flex-wrap:wrap;gap:.25rem;border-bottom:1px solid var(--line);margin:0 0 1rem}
.tabs a{padding:.45rem .8rem;text-decoration:none;border-bottom:2px solid transparent;color:var(--mut)}
.tabs a.on{color:var(--fg);border-color:var(--acc)}
table{width:100%;border-collapse:collapse;font-size:.95rem}
th,td{text-align:left;padding:.5rem .4rem;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
th{color:var(--mut);font-weight:600}
.scroll{overflow-x:auto}
input,select,textarea,button,.btn{font:inherit;padding:.55rem .75rem;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--fg);max-width:100%}
input[type=text],input[type=email],select,textarea{width:100%;margin:.25rem 0}
input[type=checkbox]{width:auto;margin-right:.4rem}
textarea{font:14px/1.45 ui-monospace,Menlo,monospace;min-height:8rem}
textarea.json{min-height:16rem}
button,.btn{background:var(--acc);color:var(--on);border:0;cursor:pointer;text-decoration:none;display:inline-block;text-align:center}
.btn.alt,button.alt{background:transparent;color:var(--fg);border:1px solid var(--line)}
button.danger{background:var(--err);color:#fff}
.btn.sm,button.sm{padding:.3rem .6rem;font-size:.9rem}
form.inline{display:inline;margin:0}
label{display:block;margin:.6rem 0 .1rem;font-weight:600}
label.chk{font-weight:400;display:flex;align-items:center;margin:.3rem 0}
pre,code{font-family:ui-monospace,Menlo,monospace;font-size:.9rem}
pre{background:var(--card);padding:.75rem;border-radius:6px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.key{font:600 1rem ui-monospace,Menlo,monospace;background:var(--card);padding:.75rem;border-radius:6px;overflow-wrap:anywhere;user-select:all}
.row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
.or{display:flex;align-items:center;gap:.75rem;color:var(--mut);margin:.75rem 0}
.or:before,.or:after{content:"";flex:1;border-top:1px solid var(--line)}
.btn.alt{display:block}
.pill{font-size:.8rem;padding:.1rem .45rem;border-radius:99px;border:1px solid var(--line);color:var(--mut)}
.grid{display:grid;gap:.75rem}
`;

/** Progressive enhancement only: every page works without it. */
export const APP_JS = `(function(){
  var k=document.querySelector(".key");
  if(k){k.addEventListener("click",function(){var s=window.getSelection(),r=document.createRange();r.selectNodeContents(k);s.removeAllRanges();s.addRange(r);});}
})();
`;

export function serveAsset(pathname: string): Response | null {
  const body = pathname === "/assets/app.css" ? APP_CSS : pathname === "/assets/app.js" ? APP_JS : null;
  if (body === null) return null;
  return new Response(body, {
    headers: {
      "content-type": pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
    },
  });
}
