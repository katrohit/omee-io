// Shared look for the public root-host pages (home, /terms, /privacy, /abuse):
// tokens, base type, header and footer. Plain CSS strings, no scripts, no external fonts.

export const THEME_CSS_BASE = `:root{--bg:#FAF9F7;--card:#fff;--line:#E6E4E0;--ink:#1B1B1E;--mute:#5B5A66;--accent:#3730A3;--accent-h:#4338CA;--sans:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 var(--sans);-webkit-font-smoothing:antialiased}
.wrap{max-width:720px;margin:0 auto;padding:0 1.25rem}
a{color:inherit}
header{display:flex;justify-content:space-between;align-items:center;padding:1.5rem 0}
header .logo{font-weight:600;font-size:1.125rem;letter-spacing:-.015em;text-decoration:none}
nav{display:flex;gap:1.5rem;font-size:.875rem}
nav a{color:var(--mute);text-decoration:none}nav a:hover{color:var(--ink)}
main{padding:2.5rem 0}
h1{font-size:2.25rem;line-height:1.22;font-weight:600;letter-spacing:-.025em;margin:0;text-wrap:balance}
code,pre{font-family:var(--mono)}`;

export const THEME_CSS_FOOTER = `footer{border-top:1px solid var(--line);padding:1.5rem 0 3rem;font-size:.8125rem;color:var(--mute);display:flex;flex-wrap:wrap;gap:.5rem 1rem}
footer a{text-decoration:none}footer a:hover{color:var(--ink)}`;

export const themeHeader = `<header><a class="logo" href="/">omee</a>
<nav aria-label="Primary"><a href="/llms.txt">Docs</a><a href="https://devtools.omee.io">Example</a><a href="/login">Sign in</a></nav></header>`;

export const themeFooter = `<footer><span>&copy; 2026 omee.io – tiny host for agents</span><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/abuse">Report abuse</a></footer>`;
