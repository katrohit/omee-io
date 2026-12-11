/** The dashboard's one stylesheet and one script, served by the Worker (CSP: style-src 'self'; script-src 'self'). */

/* Tokens: warm canvas, white cards on hairlines, one indigo accent. Webfonts are not loaded (the CSP has no font-src), so Geist and JetBrains Mono apply when installed and the system stacks otherwise. */
export const TOKENS_CSS = `:root{color-scheme:light dark;--fg:#1c1b19;--bg:#faf9f7;--panel:#fff;--side:#faf9f7;--mut:#6b6862;--line:#e6e4e0;--card:#f3f2ef;--acc:#1c1b19;--on:#fff;--brand:#3730a3;--brand-h:#4338ca;--brand-soft:#eeedfb;--err:#b42318;--ok:#047857;--live:#10b981;--warn:#b45309;--amber:#f59e0b;--ink:#1c1b19;--ink-fg:#ecebe8;--shadow:0 1px 2px rgba(28,27,25,.04);--side-w:15rem;--r1:4px;--r2:8px;--r3:12px;--sans:Geist,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--fg:#ecebe8;--bg:#141413;--panel:#1b1a19;--side:#141413;--mut:#a09d96;--line:#2b2a28;--card:#232220;--acc:#ecebe8;--on:#141413;--brand:#a5a0ff;--brand-h:#bbb7ff;--brand-soft:#26244a;--err:#ff8b7e;--ok:#34d399;--live:#34d399;--warn:#fbbf24;--amber:#fbbf24;--ink:#0d0d0c;--ink-fg:#ecebe8;--shadow:none}}`;

/** The sign-in card shared by the owner login (linked as /assets/app.css) and the auth host (inlined by ui.ts). Uses only the tokens above. */
export const AUTH_CSS = `.gate{--on-brand:#fff;--note-bg:#fffbeb;--note-line:#f3d98b;--note-fg:#7a4a03;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;padding:2rem 1rem}
@media (prefers-color-scheme:dark){.gate{--on-brand:#141413;--note-bg:#2a2210;--note-line:#5c4a14;--note-fg:#fbbf24}}
.gate-card{width:100%;max-width:25rem;background:var(--panel);border:1px solid var(--line);border-radius:var(--r3);padding:1.75rem;box-shadow:0 1px 2px rgba(28,27,25,.04),0 8px 24px rgba(55,48,163,.05)}
.gate-brand{display:inline-flex;align-items:center;gap:.55rem;font-weight:650;font-size:1.1rem;letter-spacing:-.02em;text-decoration:none;color:var(--fg);margin-bottom:1.25rem}
.gate-logo{width:1.75rem;height:1.75rem;border-radius:var(--r2);background:var(--brand);color:var(--on-brand);display:inline-grid;place-items:center;font-size:.9rem;font-weight:700}
.gate-card h1{font-size:1.35rem;line-height:1.3;margin:0 0 .4rem;font-weight:650;letter-spacing:-.02em;overflow-wrap:anywhere}
.gate-card p{margin:.25rem 0 1rem;color:var(--mut);overflow-wrap:anywhere}
.gate-card .slug,.gate-card .mono{font:500 .88em var(--mono);color:var(--fg)}
.gate-card .slug{display:inline-block;max-width:100%;vertical-align:bottom;background:var(--card);border:1px solid var(--line);border-radius:var(--r1);padding:.05rem .35rem}
.gate-card form{margin:0}
.gate-card label{display:block;font-size:.82rem;font-weight:550;margin:.85rem 0 .3rem;color:var(--fg)}
.gate-card input:not([type=hidden]){display:block;width:100%;height:2.5rem;margin:0;padding:0 .75rem;border:1px solid var(--line);border-radius:var(--r2);background:var(--panel);color:var(--fg);font:inherit}
.gate-card input::placeholder{color:var(--mut);opacity:.8}
.gate-card input:focus{outline:2px solid var(--brand);outline-offset:0;border-color:var(--brand)}
.gate-card input.codein{height:3rem;text-align:center;font:600 1.5rem var(--mono);letter-spacing:.3em}
.gate-card button,.gate-card .gbtn{display:flex;align-items:center;justify-content:center;width:100%;height:2.5rem;margin:.75rem 0 0;padding:0 .8rem;border:1px solid transparent;border-radius:var(--r2);background:var(--brand);color:var(--on-brand);font:inherit;font-weight:550;text-decoration:none;cursor:pointer;transition:background .15s,border-color .15s}
.gate-card button:hover,.gate-card .gbtn:hover{background:var(--brand-h);opacity:1}
.gate-card .ghost,.gate-card .ghost:hover{background:var(--panel);color:var(--fg);border-color:var(--line)}
.gate-card .ghost:hover{border-color:var(--mut)}
.gate-card :focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.gate-card .gate-link{display:inline-block;color:var(--brand);font-weight:550;text-decoration:none}.gate-card .gate-link:hover{text-decoration:underline}
.gate-or{display:flex;align-items:center;gap:.75rem;color:var(--mut);font-size:.85rem;margin:1rem 0 .25rem}
.gate-or:before,.gate-or:after{content:"";flex:1;border-top:1px solid var(--line)}
.gate-trust{margin:1.1rem 0 0!important;padding-top:.9rem;border-top:1px solid var(--line);font-size:.8rem;text-align:center}
.gate-card .gate-notice{margin:0 0 1rem;padding:.65rem .8rem;border:1px solid var(--note-line);border-radius:var(--r2);background:var(--note-bg);color:var(--note-fg);font-size:.9rem;font-weight:500}
.gate-notice p{margin:0;color:inherit}
.gate-center{text-align:center}
.gate-mail{width:2.75rem;height:2.75rem;margin:0 auto .9rem;border-radius:50%;background:var(--brand-soft);color:var(--brand);display:grid;place-items:center}
.gate-mail svg{width:1.3rem;height:1.3rem;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.gate-sub{margin-top:1rem;font-size:.9rem}
.gate-card .code{font:600 1.6rem var(--mono);letter-spacing:.15em;text-align:center;margin:1rem 0;color:var(--fg)}
.gate-card small{display:block;color:var(--mut);margin-top:.9rem;font-size:.8rem}
.gate-foot{font-size:.8rem;color:var(--mut);display:flex;gap:1rem}
.gate-foot a{text-decoration:none}.gate-foot a:hover{color:var(--fg);text-decoration:underline}
@media (max-width:30rem){.gate{justify-content:flex-start;padding-top:1.25rem}.gate-card{padding:1.25rem}}
`;

export const APP_CSS = `${TOKENS_CSS}
*{box-sizing:border-box}
body{margin:0;-webkit-font-smoothing:antialiased;font:15px/1.5 var(--sans);color:var(--fg);background:var(--bg)}
a{color:inherit}
:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.shell{display:flex;min-height:100vh}
.side{position:fixed;inset:0 auto 0 0;width:var(--side-w);max-width:85vw;background:var(--side);border-right:1px solid var(--line);display:flex;flex-direction:column;z-index:30;transform:translateX(-100%);transition:transform .2s ease,visibility .2s;visibility:hidden}
.side .brand{display:flex;align-items:center;gap:.55rem;padding:1.1rem 1.1rem .75rem;font-weight:650;font-size:1.15rem;text-decoration:none;letter-spacing:-.02em}
.logo{width:1.5rem;height:1.5rem;border-radius:var(--r2);background:var(--brand);color:#fff;display:inline-grid;place-items:center;font-size:.8rem;font-weight:700}
.side nav{flex:1;overflow-y:auto;padding:.25rem .65rem 1rem}
.ico{width:1.05rem;height:1.05rem;flex:none;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.side summary{display:flex;align-items:center;gap:.5rem;padding:.45rem .6rem;border-radius:var(--r2);color:var(--fg);cursor:pointer;list-style:none;font-weight:550}
.side summary::-webkit-details-marker{display:none}
.side summary::before{content:"";width:.4rem;height:.4rem;border-right:2px solid var(--mut);border-bottom:2px solid var(--mut);transform:rotate(-45deg);transition:transform .15s;margin:0 .35rem 0 .1rem;flex:none}
.side details[open]>summary::before{transform:rotate(45deg)}
.side summary:hover,.side li a:hover{background:var(--card)}
.side summary a{text-decoration:none;flex:1}
.side .count{margin-left:auto;font:500 .75rem var(--mono);color:var(--mut);background:var(--card);border-radius:99px;padding:0 .5rem}
.side ul{list-style:none;margin:.1rem 0 .4rem 1.05rem;padding:0 0 0 .5rem;border-left:1px solid var(--line)}
.side li a{display:flex;align-items:center;gap:.45rem;padding:.3rem .55rem;border-radius:var(--r2);text-decoration:none;color:var(--mut);overflow:hidden;font:.82rem var(--mono)}
.side li a span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.side li a[aria-current]{background:var(--brand-soft);color:var(--brand);font-weight:600}
.side summary.on{background:var(--brand-soft);color:var(--brand)}
.side .navlink{display:flex;align-items:center;gap:.55rem;margin:.15rem 0;padding:.45rem .6rem;border-radius:var(--r2);font-weight:550;text-decoration:none}
.side .navlink:hover{background:var(--card)}
.side .navlink.on{background:var(--brand-soft);color:var(--brand)}
.side .cta{display:flex;align-items:center;justify-content:center;gap:.45rem;margin:.25rem 0 .75rem;padding:.55rem .8rem;border-radius:var(--r2);background:var(--brand);color:#fff;font-weight:600;text-decoration:none;transition:background .15s}.side .cta:hover{background:var(--brand-h)}
.side .more{font-size:.85rem;color:var(--mut);padding:.25rem .55rem;display:block;text-decoration:none}
.side .more:hover{color:var(--fg)}
.dot{width:.5rem;height:.5rem;border-radius:50%;background:var(--live);flex:none;display:inline-block}
.dot.lock{background:var(--amber)}
.side .me{border-top:1px solid var(--line);padding:.8rem 1rem;display:flex;flex-direction:column;gap:.5rem}
.side .me .em{font:.78rem var(--mono);color:var(--mut);overflow-wrap:anywhere}
.side .me form{margin:0}
.quota .k{display:flex;justify-content:space-between;gap:.5rem;font-size:.78rem;color:var(--mut)}.quota .k b{font:500 .78rem var(--mono);color:var(--fg);font-variant-numeric:tabular-nums}
progress.meter{appearance:none;-webkit-appearance:none;display:block;width:100%;height:.4rem;border:0;border-radius:99px;background:var(--line);overflow:hidden;margin:.3rem 0 0;padding:0}
progress.meter::-webkit-progress-bar{background:var(--line)}
progress.meter::-webkit-progress-value{background:var(--brand);border-radius:99px}
progress.meter::-moz-progress-bar{background:var(--brand);border-radius:99px}
.nav-toggle:checked~.shell .side{transform:none;visibility:visible}
.scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:20;display:none}
.nav-toggle:checked~.shell .scrim{display:block}
.content{flex:1;min-width:0;display:flex;flex-direction:column}
.bar{position:sticky;top:0;z-index:10;display:flex;align-items:center;gap:.6rem;padding:.6rem 1rem;background:var(--bg);border-bottom:1px solid var(--line)}
.bar .grow{flex:1}
.burger{display:inline-grid;place-items:center;width:2.4rem;height:2.4rem;border:1px solid var(--line);border-radius:var(--r2);background:var(--panel);cursor:pointer;font-size:1.2rem;line-height:1}
.bar .brand{font-weight:650;text-decoration:none;display:flex;align-items:center;gap:.5rem;letter-spacing:-.02em}
.avatar{width:2rem;height:2rem;border-radius:50%;background:var(--brand-soft);color:var(--brand);display:inline-grid;place-items:center;font:600 .75rem var(--sans);flex:none}
.nav-toggle:focus-visible~.shell .burger{outline:2px solid var(--brand)}
.hide-s{display:none}
@media (min-width:40rem){.hide-s{display:inline}}
@media (min-width:60rem){.side{transform:none;visibility:visible}.content{margin-left:var(--side-w)}.burger,.bar .brand,.scrim{display:none!important}.bar{padding:.7rem 2rem;justify-content:flex-end}.bar .grow{display:none}main{padding-top:1.75rem}}
main{width:100%;max-width:68rem;margin:0 auto;padding:1.25rem 1rem 4rem}
main.narrow{max-width:26rem;margin-top:10vh}
@media (min-width:60rem){main{padding-left:2rem;padding-right:2rem}}
h1{font-size:1.6rem;margin:.1rem 0 .25rem;letter-spacing:-.025em;font-weight:650;overflow-wrap:anywhere}
h1.mono{font:600 1.35rem var(--mono);letter-spacing:-.02em}
h2{font-size:1.05rem;margin:1.75rem 0 .5rem;letter-spacing:-.01em;font-weight:620}
h3{font-size:.8rem;margin:1.1rem 0 .25rem;color:var(--mut);text-transform:uppercase;letter-spacing:.05em;font-weight:600}
p,li{overflow-wrap:anywhere}
.mut{color:var(--mut)}
.head{display:flex;flex-wrap:wrap;gap:.75rem 1rem;align-items:center;justify-content:space-between;margin-bottom:1rem}
.head p{margin:0}
.crumb{font-size:.85rem;color:var(--mut);margin:0 0 .25rem}
.crumb a{text-decoration:none}.crumb a:hover{text-decoration:underline}
.msg{padding:.65rem .85rem;border-radius:var(--r2);margin:.75rem 0;border:1px solid var(--line);background:var(--panel)}
.msg.err{border-color:var(--err);color:var(--err)}
.msg.ok{border-color:var(--ok);color:var(--ok)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:var(--r3);padding:1.1rem 1.25rem;box-shadow:var(--shadow);margin:.9rem 0;transition:border-color .15s}
.card>h2:first-child,.card form>h2:first-child{margin-top:0}
.card h2+.mut{margin-top:-.2rem}
.cards{display:grid;gap:.9rem;grid-template-columns:repeat(auto-fill,minmax(19rem,1fr))}
.cards .card{margin:0}
.stats{display:grid;gap:.75rem;grid-template-columns:repeat(auto-fit,minmax(9.5rem,1fr));margin-bottom:1rem}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:var(--r3);padding:.8rem 1rem;box-shadow:var(--shadow);min-width:0}
.stat .k{font-size:.8rem;color:var(--mut)}
.stat .v{font-size:1.5rem;font-weight:620;overflow-wrap:anywhere;font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.stat .v.sm{font-size:1rem;letter-spacing:0}
.site{display:flex;flex-direction:column;gap:.5rem;position:relative}
.site:hover,.site:focus-within{border-color:var(--brand)}
.site .t{display:flex;align-items:center;justify-content:space-between;gap:.5rem}
.site .t a{font:600 .95rem var(--mono);text-decoration:none;overflow:hidden;text-overflow:ellipsis}
.site .t a::after{content:"";position:absolute;inset:0;border-radius:var(--r3)}
.site .m{font-size:.85rem;color:var(--mut);display:flex;flex-wrap:wrap;gap:.25rem .5rem;align-items:center}
.site .foot{display:flex;gap:1rem;align-items:center;border-top:1px solid var(--line);padding-top:.65rem;margin-top:.25rem;font-size:.88rem;position:relative;z-index:1}
.site .foot a,.linkbtn{color:var(--brand);text-decoration:none;font-weight:550;background:none;border:0;padding:0;cursor:pointer;font-size:inherit}
.site .foot a:hover,.linkbtn:hover{color:var(--brand-h);text-decoration:underline;opacity:1}
.site .foot .grow{flex:1}
.vchip{font:.75rem var(--mono);background:var(--card);border-radius:var(--r1);padding:.05rem .4rem;color:var(--mut)}
.tabs{display:flex;gap:.25rem;border-bottom:1px solid var(--line);margin:0 0 1.25rem;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.tabs a{padding:.55rem .85rem;text-decoration:none;border-bottom:2px solid transparent;color:var(--mut);white-space:nowrap;margin-bottom:-1px}
.tabs a:hover{color:var(--fg)}
.tabs a.on{color:var(--brand);border-color:var(--brand);font-weight:600}
.titlebar{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .6rem}
table{width:100%;border-collapse:collapse;font-size:.92rem}
th,td{text-align:left;padding:.65rem .85rem;border-bottom:1px solid var(--line);vertical-align:middle;overflow-wrap:anywhere}
th{color:var(--mut);font-weight:600;font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;background:var(--bg)}
td{font-variant-numeric:tabular-nums}
td[data-label=ID] a,td[data-label=Collection] a,td[data-label=Version] code{font-family:var(--mono);font-size:.85rem}
tbody tr:hover{background:var(--bg)}
tr:last-child td{border-bottom:0}
.scroll{background:var(--panel);border:1px solid var(--line);border-radius:var(--r3);overflow:auto;box-shadow:var(--shadow)}
@media (max-width:40rem){.stack thead{display:none}.stack,.stack tbody,.stack tr,.stack td{display:block;width:100%}.stack tr{padding:.6rem .85rem;border-bottom:1px solid var(--line)}.stack tr:last-child{border-bottom:0}.stack td{border:0;padding:.15rem 0;display:flex;gap:.75rem;justify-content:space-between;align-items:center}.stack td::before{content:attr(data-label);color:var(--mut);font-size:.8rem;flex:none}.stack td:empty{display:none}.stack td.row{justify-content:flex-start;padding-top:.4rem}.stack td.row::before{content:none}}
input,select,textarea,button,.btn{font:inherit;padding:.5rem .8rem;border-radius:var(--r2);border:1px solid var(--line);background:var(--panel);color:var(--fg);max-width:100%}
input[type=text],input[type=email],input[type=password],select,textarea{width:100%;margin:.25rem 0}
input[type=checkbox],input[type=radio]{width:auto;margin-right:.5rem;accent-color:var(--brand)}
textarea{font:13.5px/1.5 var(--mono);min-height:8rem}
textarea.json{min-height:16rem}
button,.btn{background:var(--acc);color:var(--on);border:1px solid transparent;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:.4rem;text-align:center;font-weight:550;transition:background .15s,border-color .15s,transform .1s}
button:hover,.btn:hover{opacity:.9}button:active,.btn:active{transform:translateY(1px)}
input:focus,select:focus,textarea:focus{outline:2px solid var(--brand);outline-offset:0;border-color:var(--brand)}
.btn.alt,button.alt{background:var(--panel);color:var(--fg);border:1px solid var(--line)}
.btn.alt:hover,button.alt:hover{opacity:1;border-color:var(--mut);background:var(--bg)}
.btn.brand,button.brand{background:var(--brand);color:#fff}
.btn.brand:hover,button.brand:hover{background:var(--brand-h);opacity:1}
button.danger{background:var(--err);color:#fff}
.btn.sm,button.sm{padding:.3rem .65rem;font-size:.88rem}
button .ico,.btn .ico{margin:0}
form.inline{display:inline;margin:0}
label{display:block;margin:.85rem 0 .15rem;font-weight:600;font-size:.9rem}
label.chk{font-weight:400;display:flex;align-items:center;margin:.35rem 0;font-size:.95rem}
.card form>button[type=submit]{margin-top:.75rem}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:var(--r2);background:var(--card);padding:2px;margin:.25rem 0}
.seg label{margin:0;font-weight:550}
.seg input{position:absolute;opacity:0;width:1px;height:1px}
.seg span{display:block;padding:.35rem .9rem;border-radius:6px;color:var(--mut);cursor:pointer}
.seg input:checked+span{background:var(--panel);color:var(--fg);box-shadow:0 0 0 1px var(--line)}
.seg input:focus-visible+span{outline:2px solid var(--brand);outline-offset:1px}
.sec{border-top:1px solid var(--line);margin-top:1.25rem;padding-top:.2rem}.sec>h2{margin-top:1rem}
pre,code{font-family:var(--mono);font-size:.85rem}
pre{background:var(--card);padding:.75rem;border-radius:var(--r2);overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:.4rem 0}
code{background:var(--card);padding:.05rem .3rem;border-radius:var(--r1)}
pre code{background:none;padding:0}
.copyrow{display:flex;gap:.5rem;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:var(--r2);padding:.4rem .4rem .4rem .75rem;margin:.4rem 0}
.copyrow code,.copyrow a{flex:1;min-width:0;overflow-wrap:anywhere;background:none;padding:0;font:.85rem var(--mono)}
.cli{background:var(--ink);color:var(--ink-fg);border-radius:var(--r3);padding:.85rem 1rem;margin:.9rem 0}
.cli h3{margin:0 0 .4rem;color:#a8a69f}
.cli .copyrow{background:transparent;border:0;padding:.1rem 0;margin:.1rem 0}
.cli .copyrow code{color:var(--ink-fg)}
.cli .copyrow code::before{content:"$ ";color:#8b87f0}
.cli button.alt{background:transparent;color:#cfcdc7;border-color:#3d3b38}
.cli button.alt:hover{background:#2b2a28;border-color:#6b6862}
.key{font:600 .95rem var(--mono);background:var(--panel);border:1px solid var(--line);padding:.75rem;border-radius:var(--r2);overflow-wrap:anywhere;user-select:all;margin:.5rem 0}
.row{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
.or{display:flex;align-items:center;gap:.75rem;color:var(--mut);margin:.75rem 0}
.or:before,.or:after{content:"";flex:1;border-top:1px solid var(--line)}
main.narrow .btn{display:block}
.pill{display:inline-flex;align-items:center;gap:.35rem;font-size:.75rem;padding:.1rem .55rem;border-radius:99px;border:1px solid var(--line);background:var(--panel);color:var(--mut);white-space:nowrap;font-weight:600}
.pill.ok{color:var(--ok)}
.pill.ok::before,.pill.amber::before{content:"";width:.45rem;height:.45rem;border-radius:50%;background:var(--live)}
.pill.amber{color:var(--warn)}.pill.amber::before{background:var(--amber)}
.pill.warn{color:var(--err);border-color:var(--err)}
.pill.brand{color:var(--brand);border-color:var(--brand);background:var(--brand-soft)}
.empty{text-align:center;padding:2rem 1rem;border:1px dashed var(--line);border-radius:var(--r3);color:var(--mut);background:var(--panel)}
.empty b{display:block;color:var(--fg);margin-bottom:.25rem}
.danger-zone{border-color:var(--err)}
.danger-zone>h2{color:var(--err)}
.card>.head:first-child{margin-bottom:.25rem}.card .head h2{margin:0}
.setting{display:flex;align-items:center;justify-content:space-between;gap:1rem}.setting h2{margin:0 0 .2rem;display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}.setting p{margin:0}.setting form{margin:0}.card form>.setting button{margin-top:0}
.hero{padding:1.5rem 1.6rem;margin:0 0 1.25rem}.hero>h2{font-size:1.5rem;letter-spacing:-.02em;margin:0 0 .35rem}.small{font-size:.88rem}
.kv{display:flex;justify-content:space-between;gap:1rem;align-items:baseline;padding:.6rem 0;border-top:1px solid var(--line)}.kv:first-of-type{border-top:0}.kv .v{font:.88rem var(--mono);font-variant-numeric:tabular-nums}
details.card>summary{cursor:pointer;font-weight:600;list-style:none}details.card>summary::-webkit-details-marker{display:none}details.card[open]>summary{margin-bottom:.5rem}
.grid{display:grid;gap:.75rem}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
${AUTH_CSS}`;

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
