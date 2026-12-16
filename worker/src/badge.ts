/**
 * The "Built with omee" badge: a small pill pinned to the bottom-right corner of every HTML page
 * a site serves. Injected at serve time (never written into the site's files), so turning it on or
 * off takes effect on the next request with no republish.
 *
 * - Anonymous (unclaimed) sites always show it.
 * - Owned sites show it unless the owner turned it off (dashboard Settings, PATCH /v1/sites/{slug}, `omee badge`).
 */
import { rootOrigin, siteHost } from "./config";
import type { Site } from "./site";
import type { Env } from "./types";

export const BADGE_ID = "omee-badge";

/** Whether pages of this site get the badge right now. */
export const badgeOn = (site: Site): boolean => site.expires_at !== null || site.badge;

const ENT: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
const esc = (v: string): string => v.replace(/[&<>"'`]/g, (c) => ENT[c]);

/** What the Worker already knows at serve time; nothing here needs an extra query. */
export interface BadgeInfo {
  slug: string;
  /** The live version id (a ULID); shown shortened. */
  version: string | null;
  /** The signed-in viewer's email, only on invite-only (restricted) sites. Null otherwise. */
  viewer: string | null;
}

/**
 * Self-contained markup: one <style> and one <aside>. Everything is scoped under one id and reset with
 * `all: initial`, so the page's own CSS cannot restyle or hide it by accident, and it never prints.
 * No script and no external requests (no web fonts: Geist if the visitor has it, else the system sans).
 *
 * Collapsed it is a small white pill. The details card opens on :hover (mouse only; touch hover is emulated
 * while scrolling and made the card pop up at random) and :focus-within (a tap focuses the pill, so it works on touch and by keyboard) and is out of the layout and tab order while closed.
 * Invite-only sites show the signed-in viewer's email and a Sign out link (/.omee/logout) instead of the pitch.
 */
export function badgeHtml(env: Env, info: BadgeInfo): string {
  const slug = info.slug;
  const href = `${rootOrigin(env)}/?ref=badge&site=${encodeURIComponent(slug)}`;
  const id = BADGE_ID;
  const sans = `Geist,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif`;
  const mono = `"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`;
  const q = `#${id} `;
  const css =
    `#${id},${q}*{all:initial;box-sizing:border-box;cursor:pointer!important;font-family:${sans};-webkit-font-smoothing:antialiased}` +
    `#${id}{position:fixed;right:max(16px,env(safe-area-inset-right));bottom:max(16px,env(safe-area-inset-bottom));z-index:2147483647;display:block}` +
    `${q}.p{display:inline-flex;align-items:center;gap:8px;padding:6px 12px 6px 8px;border-radius:999px;background:#fff;border:1px solid #E6E4E0;` +
    `box-shadow:0 1px 2px rgba(24,24,27,.04),0 4px 12px rgba(24,24,27,.06);color:#18181B;font:500 12px/16px ${sans};letter-spacing:.01em;opacity:.92;transition:opacity .15s,box-shadow .15s}` +
    `${q}.m{display:block;position:relative;width:16px;height:16px;border-radius:50%;background:#3730A3}` +
    `${q}.m::after{content:"";position:absolute;left:5px;top:5px;width:6px;height:6px;border-radius:50%;background:#fff}` +
    `#${id}:focus-within .p{opacity:1;box-shadow:0 1px 2px rgba(24,24,27,.05),0 6px 16px rgba(24,24,27,.1)}` +
    `${q}.p:focus-visible,${q}a:focus-visible{outline:2px solid #3730A3;outline-offset:2px}` +
    `${q}.c{display:block;position:absolute;right:0;bottom:100%;padding-bottom:8px;visibility:hidden;opacity:0;transform:translateY(4px);` +
    `transition:opacity .15s,transform .15s,visibility .15s}` +
    `#${id}:focus-within .c{visibility:visible;opacity:1;transform:none}` +
    `@media (hover:hover) and (pointer:fine){#${id}:hover .p{opacity:1}#${id}:hover .c{visibility:visible;opacity:1;transform:none}}` +
    `${q}.b{display:block;width:248px;max-width:calc(100vw - 32px);padding:14px;border-radius:12px;background:#fff;border:1px solid #E6E4E0;` +
    `box-shadow:0 8px 24px rgba(24,24,27,.08),0 1px 3px rgba(24,24,27,.04);color:#18181B}` +
    `${q}.h{display:flex;align-items:center;gap:8px;font:600 13px/18px ${sans};color:#18181B}` +
    `${q}.k{display:block;margin-top:10px;padding:6px 10px;border-radius:8px;background:#F6F5F3;border:1px solid #E6E4E0;font:400 12px/16px ${mono};color:#52525B;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}` +
    `${q}.r{display:flex;align-items:center;justify-content:space-between;margin-top:10px;font:500 12px/16px ${sans};color:#52525B}` +
    `${q}.d{display:inline-block;width:6px;height:6px;margin-right:6px;border-radius:50%;background:#10B981;vertical-align:1px}` +
    `${q}.v{font:400 12px/16px ${mono};color:#52525B}` +
    `${q}.f{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px;padding-top:12px;border-top:1px solid #E6E4E0;font:500 12px/16px ${sans};color:#52525B}` +
    `${q}a{display:inline-block;padding:6px 12px;border-radius:8px;background:#3730A3;color:#fff;font:500 12px/16px ${sans};text-decoration:none}` +
    `${q}a:hover{background:#1F108E}` +
    `${q}a.o{background:#fff;color:#18181B;border:1px solid #E6E4E0;padding:5px 10px}${q}a.o:hover{background:#F6F5F3}` +
    `${q}.l{display:inline-flex;align-items:center;gap:5px;padding:3px 9px 3px 7px;border-radius:999px;background:#F6F5F3;border:1px solid #E6E4E0;font:500 12px/16px ${sans};color:#52525B}` +
    `${q}.r>span:first-child,${q}.f>span{font:inherit;color:inherit}` +
    `${q}.s{display:block;position:relative;width:9px;height:6px;margin-top:4px;border:1.5px solid #52525B;border-radius:2px}${q}.s::before{content:"";position:absolute;left:1.5px;top:-8px;width:3px;height:5px;border:1.5px solid #52525B;border-bottom:0;border-radius:3px 3px 0 0}` +
    `@media (max-width:480px){#${id}{right:max(10px,env(safe-area-inset-right));bottom:max(10px,env(safe-area-inset-bottom))}}` +
    `@media (prefers-reduced-motion:reduce){${q}.p,${q}.c{transition:none;transform:none}}` +
    `@media print{#${id}{display:none}}`;

  const lock = `<span class="s" aria-hidden="true"></span>`;
  const ver = info.version ? `<span class="v">${esc("v" + info.version.slice(-6).toLowerCase())}</span>` : "";
  const card = info.viewer
    ? `<span class="h"><span class="l">${lock}Invite-only</span></span><span class="k">${esc(info.viewer)}</span>` +
      `<span class="f"><span>Signed in</span><a class="o" href="/.omee/logout">Sign out</a></span>`
    : `<span class="h"><span class="m" aria-hidden="true"></span>Published by an agent on omee</span><span class="k">${esc(siteHost(env, slug))}</span>` +
      `<span class="r"><span><span class="d"></span>Live</span>${ver}</span>` +
      `<span class="f"><a href="${esc(href)}" target="_blank" rel="noopener">Publish your own</a></span>`;
  return (
    `<style>${css}</style><aside id="${id}" aria-label="Built with omee">` +
    `<span class="p" tabindex="0" aria-label="Built with omee, show details"><span class="m" aria-hidden="true"></span>Built with omee</span>` +
    `<span class="c"><span class="b">${card}</span></span></aside>`
  );
}

/** Adds the badge just before `</body>`, or at the end of the document when there is no closing body tag. */
export function withBadge(res: Response, env: Env, info: BadgeInfo): Response {
  const html = badgeHtml(env, info);
  let placed = false;
  return new HTMLRewriter()
    .on("body", {
      element(el) {
        el.onEndTag((tag) => {
          if (placed) return;
          placed = true;
          tag.before(html, { html: true });
        });
      },
    })
    .onDocument({
      end(end) {
        if (!placed) end.append(html, { html: true });
      },
    })
    .transform(res);
}
