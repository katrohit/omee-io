/** The dashboard's one stylesheet and one script, served by the Worker (CSP: style-src 'self'; script-src 'self'). */

export const APP_CSS = `:root{color-scheme:light dark;--fg:#16171a;--bg:#f6f7f9;--panel:#fff;--side:#fff;--mut:#697079;--line:#e3e5e9;--card:#f1f2f5;--acc:#16171a;--on:#fff;--brand:#4f46e5;--brand-soft:#eef0ff;--err:#c0213a;--ok:#0a7a33;--shadow:0 1px 2px rgba(16,24,40,.06);--side-w:16.5rem}
@media (prefers-color-scheme:dark){:root{--fg:#ececf0;--bg:#0f1012;--panel:#17181b;--side:#131416;--mut:#9aa0a8;--line:#27292e;--card:#1e2024;--acc:#ececf0;--on:#111;--brand:#8b93ff;--brand-soft:#23253a;--err:#ff6b81;--ok:#4cd07d;--shadow:none}}
*{box-sizing:border-box}
body{margin:0;-webkit-font-smoothing:antialiased;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);background:var(--bg)}
a{color:inherit}
:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.shell{display:flex;min-height:100vh}
.side{position:fixed;inset:0 auto 0 0;width:var(--side-w);max-width:85vw;background:var(--side);border-right:1px solid var(--line);display:flex;flex-direction:column;z-index:30;transform:translateX(-100%);transition:transform .2s ease,visibility .2s;visibility:hidden}
.side .brand{display:flex;align-items:center;gap:.55rem;padding:1rem 1.1rem .75rem;font-weight:700;font-size:1.1rem;text-decoration:none;letter-spacing:-.01em}
.logo{width:1.5rem;height:1.5rem;border-radius:7px;background:var(--brand);color:#fff;display:inline-grid;place-items:center;font-size:.85rem;font-weight:700}
.side nav{flex:1;overflow-y:auto;padding:.25rem .6rem 1rem}
.side summary{display:flex;align-items:center;gap:.5rem;padding:.45rem .6rem;border-radius:8px;color:var(--fg);cursor:pointer;list-style:none;font-weight:600}
.side summary::-webkit-details-marker{display:none}
.side summary::before{content:"";width:.4rem;height:.4rem;border-right:2px solid var(--mut);border-bottom:2px solid var(--mut);transform:rotate(-45deg);transition:transform .15s;margin:0 .35rem 0 .1rem;flex:none}
.side details[open]>summary::before{transform:rotate(45deg)}
.side summary:hover,.side li a:hover{background:var(--card)}
.side summary a{text-decoration:none;flex:1}
.side .count{margin-left:auto;font-size:.75rem;font-weight:600;color:var(--mut);background:var(--card);border-radius:99px;padding:0 .5rem}
.side ul{list-style:none;margin:.1rem 0 .4rem 1.05rem;padding:0 0 0 .5rem;border-left:1px solid var(--line)}
.side li a{display:flex;align-items:center;gap:.45rem;padding:.3rem .55rem;border-radius:7px;text-decoration:none;color:var(--mut);overflow:hidden}
.side li a span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.side li a[aria-current]{background:var(--brand-soft);color:var(--brand);font-weight:600}
.side summary.on{color:var(--brand)}
.side .navlink{display:block;margin:.15rem 0;padding:.45rem .6rem;border-radius:8px;font-weight:600;text-decoration:none}
.side .navlink:hover{background:var(--card)}
.side .navlink.on{color:var(--brand)}
.side .cta{display:flex;align-items:center;justify-content:center;gap:.45rem;margin:.25rem 0 .75rem;padding:.6rem .8rem;border-radius:10px;background:var(--brand);color:#fff;font-weight:650;text-decoration:none;box-shadow:0 1px 2px rgba(79,70,229,.35);transition:filter .15s,transform .1s}.side .cta span{font-size:1.15rem;line-height:1;font-weight:500}.side .cta:hover{filter:brightness(1.1)}.side .cta:active{transform:translateY(1px)}
.side .more{font-size:.85rem;color:var(--mut);padding:.25rem .55rem;display:block;text-decoration:none}
.side .more:hover{color:var(--fg)}
.dot{width:.5rem;height:.5rem;border-radius:50%;background:var(--ok);flex:none}
.dot.lock{background:var(--mut)}
.side .me{border-top:1px solid var(--line);padding:.75rem 1rem;display:flex;flex-direction:column;gap:.5rem}
.side .me span{font-size:.85rem;color:var(--mut);overflow-wrap:anywhere}
.side .me form{margin:0}
.nav-toggle:checked~.shell .side{transform:none;visibility:visible}
.scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:20;display:none}
.nav-toggle:checked~.shell .scrim{display:block}
.content{flex:1;min-width:0;display:flex;flex-direction:column}
.bar{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:.75rem;padding:.6rem 1rem;background:var(--panel);border-bottom:1px solid var(--line)}
.burger{display:inline-grid;place-items:center;width:2.4rem;height:2.4rem;border:1px solid var(--line);border-radius:8px;cursor:pointer;font-size:1.2rem;line-height:1}
.bar .brand{font-weight:700;text-decoration:none;display:flex;align-items:center;gap:.5rem}
.nav-toggle:focus-visible~.shell .burger{outline:2px solid var(--brand)}
@media (min-width:60rem){.side{transform:none;visibility:visible}.content{margin-left:var(--side-w)}.content>.bar,.scrim{display:none!important}main{padding-top:1.75rem}}
main{width:100%;max-width:60rem;margin:0 auto;padding:1.25rem 1rem 4rem}
main.narrow{max-width:26rem;margin-top:10vh}
@media (min-width:60rem){main{padding-left:2rem;padding-right:2rem}}
h1{font-size:1.45rem;margin:.1rem 0 .25rem;letter-spacing:-.01em;overflow-wrap:anywhere}
h2{font-size:1.05rem;margin:1.75rem 0 .5rem}
p,li{overflow-wrap:anywhere}
.mut{color:var(--mut)}
.head{display:flex;flex-wrap:wrap;gap:.75rem 1rem;align-items:center;justify-content:space-between;margin-bottom:1rem}
.head p{margin:0}
.crumb{font-size:.85rem;color:var(--mut);margin:0 0 .25rem}
.crumb a{text-decoration:none}.crumb a:hover{text-decoration:underline}
.msg{padding:.65rem .85rem;border-radius:8px;margin:.75rem 0;border:1px solid var(--line);background:var(--panel)}
.msg.err{border-color:var(--err);color:var(--err)}
.msg.ok{border-color:var(--ok);color:var(--ok)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem;box-shadow:var(--shadow);margin:.75rem 0}
.card>h2:first-child{margin-top:0}
.cards{display:grid;gap:.75rem;grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))}
.cards .card{margin:0}
.stats{display:grid;gap:.75rem;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));margin-bottom:1rem}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:.8rem 1rem;box-shadow:var(--shadow);min-width:0}
.stat .k{font-size:.8rem;color:var(--mut)}
.stat .v{font-size:1.35rem;font-weight:650;overflow-wrap:anywhere}
.stat .v.sm{font-size:1rem}
a.site{display:block;text-decoration:none;transition:border-color .15s,transform .15s}
a.site:hover{border-color:var(--brand);transform:translateY(-1px)}
.site .t{display:flex;align-items:center;justify-content:space-between;gap:.5rem;font-weight:650}
.site .t span:first-child{overflow:hidden;text-overflow:ellipsis}
.site .m{font-size:.85rem;color:var(--mut);margin-top:.35rem}
.tabs{display:flex;gap:.25rem;border-bottom:1px solid var(--line);margin:0 0 1.25rem;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.tabs a{padding:.55rem .85rem;text-decoration:none;border-bottom:2px solid transparent;color:var(--mut);white-space:nowrap}
.tabs a:hover{color:var(--fg)}
.tabs a.on{color:var(--fg);border-color:var(--brand);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:.92rem}
th,td{text-align:left;padding:.6rem .75rem;border-bottom:1px solid var(--line);vertical-align:middle;overflow-wrap:anywhere}
th{color:var(--mut);font-weight:600;font-size:.78rem;text-transform:uppercase;letter-spacing:.03em}
tbody tr:hover{background:var(--card)}
tr:last-child td{border-bottom:0}
.scroll{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:auto;box-shadow:var(--shadow)}
@media (max-width:40rem){.stack thead{display:none}.stack,.stack tbody,.stack tr,.stack td{display:block;width:100%}.stack tr{padding:.6rem .85rem;border-bottom:1px solid var(--line)}.stack tr:last-child{border-bottom:0}.stack td{border:0;padding:.15rem 0;display:flex;gap:.75rem;justify-content:space-between;align-items:center}.stack td::before{content:attr(data-label);color:var(--mut);font-size:.8rem;flex:none}.stack td:empty{display:none}.stack td.row{justify-content:flex-start;padding-top:.4rem}.stack td.row::before{content:none}}
input,select,textarea,button,.btn{font:inherit;padding:.55rem .8rem;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--fg);max-width:100%}
input[type=text],input[type=email],select,textarea{width:100%;margin:.25rem 0}
input[type=checkbox]{width:auto;margin-right:.5rem}
textarea{font:14px/1.45 ui-monospace,Menlo,monospace;min-height:8rem}
textarea.json{min-height:16rem}
button,.btn{background:var(--acc);color:var(--on);border:0;cursor:pointer;text-decoration:none;display:inline-block;text-align:center;font-weight:550}
button,.btn{transition:opacity .15s,transform .1s,border-color .15s,background .15s}button:hover,.btn:hover{opacity:.88}button:active,.btn:active{transform:translateY(1px)}
input:focus,select:focus,textarea:focus{outline:2px solid var(--brand);outline-offset:0;border-color:var(--brand)}
.btn.alt:hover,button.alt:hover{opacity:1;border-color:var(--mut)}
.card{transition:border-color .15s}
.btn.alt,button.alt{background:var(--panel);color:var(--fg);border:1px solid var(--line)}
.btn.brand,button.brand{background:var(--brand);color:#fff}
button.danger{background:var(--err);color:#fff}
.btn.sm,button.sm{padding:.3rem .65rem;font-size:.88rem}
form.inline{display:inline;margin:0}
label{display:block;margin:.8rem 0 .15rem;font-weight:600;font-size:.92rem}
label.chk{font-weight:400;display:flex;align-items:center;margin:.35rem 0;font-size:1rem}
.card form>button[type=submit]{margin-top:.75rem}
pre,code{font-family:ui-monospace,Menlo,monospace;font-size:.88rem}
pre{background:var(--card);padding:.75rem;border-radius:8px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:.4rem 0}
code{background:var(--card);padding:.05rem .3rem;border-radius:5px}
pre code{background:none;padding:0}
.copyrow{display:flex;gap:.5rem;align-items:center;background:var(--card);border-radius:8px;padding:.4rem .4rem .4rem .75rem;margin:.4rem 0}
.copyrow code,.copyrow a{flex:1;min-width:0;overflow-wrap:anywhere;background:none;padding:0;font-family:ui-monospace,Menlo,monospace;font-size:.88rem}
.key{font:600 1rem ui-monospace,Menlo,monospace;background:var(--card);padding:.75rem;border-radius:8px;overflow-wrap:anywhere;user-select:all;margin:.5rem 0}
.row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
.or{display:flex;align-items:center;gap:.75rem;color:var(--mut);margin:.75rem 0}
.or:before,.or:after{content:"";flex:1;border-top:1px solid var(--line)}
main.narrow .btn{display:block}
.pill{font-size:.75rem;padding:.1rem .55rem;border-radius:99px;border:1px solid var(--line);color:var(--mut);white-space:nowrap;font-weight:600}
.pill.ok{color:var(--ok);border-color:var(--ok)}
.pill.warn{color:var(--err);border-color:var(--err)}
.pill.brand{color:var(--brand);border-color:var(--brand);background:var(--brand-soft)}
.empty{text-align:center;padding:2rem 1rem;border:1px dashed var(--line);border-radius:12px;color:var(--mut)}
.empty b{display:block;color:var(--fg);margin-bottom:.25rem}
.danger-zone{border-color:var(--err)}
.danger-zone>h2{color:var(--err)}
.card>.head:first-child{margin-bottom:.25rem}.card>.head:first-child>h2{margin:0}
.setting{display:flex;align-items:center;justify-content:space-between;gap:1rem}.setting h2{margin:0 0 .2rem;display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}.setting p{margin:0}.setting form{margin:0}.card form>.setting button{margin-top:0}
.hero{padding:1.5rem 1.6rem;margin:0 0 1.25rem;border-radius:16px;background:linear-gradient(180deg,var(--brand-soft),var(--panel))}.hero>h2{font-size:1.6rem;letter-spacing:-.02em;margin:0 0 .35rem}.small{font-size:.88rem}
details.card>summary{cursor:pointer;font-weight:600;list-style:none}details.card>summary::-webkit-details-marker{display:none}details.card[open]>summary{margin-bottom:.5rem}
.grid{display:grid;gap:.75rem}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
`;

/** Progressive enhancement only: every page works without it (sidebar groups are native <details>, the mobile drawer is a checkbox). */
export const APP_JS = `(function(){
  var k=document.querySelector(".key");
  if(k){k.addEventListener("click",function(){var s=window.getSelection(),r=document.createRange();r.selectNodeContents(k);s.removeAllRanges();s.addRange(r);});}
  var store=null;try{store=window.localStorage;}catch(e){}
  document.querySelectorAll("details[data-k]").forEach(function(d){
    var name="omee.nav."+d.getAttribute("data-k"),here=d.querySelector("[aria-current]");
    var v=store&&store.getItem(name);
    if(v!==null&&!here)d.open=v==="1";
    d.addEventListener("toggle",function(){if(store)store.setItem(name,d.open?"1":"0");});
  });
  document.querySelectorAll("[data-copy]").forEach(function(b){
    b.addEventListener("click",function(){
      var t=b.getAttribute("data-copy"),done=function(){var o=b.textContent;b.textContent="Copied";setTimeout(function(){b.textContent=o;},1500);};
      var legacy=function(){var a=document.createElement("textarea");a.value=t;a.setAttribute("readonly","");a.style.position="fixed";a.style.opacity="0";document.body.appendChild(a);a.select();var ok=false;try{ok=document.execCommand("copy");}catch(e){}document.body.removeChild(a);if(ok)done();};
      if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(done,legacy);}else{legacy();}
    });
  });
  var tg=document.getElementById("nav-toggle");
  if(tg){document.addEventListener("keydown",function(e){if(e.key==="Escape")tg.checked=false;});
    document.querySelectorAll(".side a").forEach(function(a){a.addEventListener("click",function(){tg.checked=false;});});}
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
