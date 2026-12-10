/**
 * The "Built with omee" badge: a small link pinned to the bottom-right corner of every HTML page
 * a site serves. Injected at serve time (never written into the site's files), so turning it on or
 * off takes effect on the next request with no republish.
 *
 * - Anonymous (unclaimed) sites always show it.
 * - Owned sites show it unless the owner turned it off (dashboard Settings, PATCH /v1/sites/{slug}, `omee badge`).
 */
import { rootOrigin } from "./config";
import type { Site } from "./site";
import type { Env } from "./types";

export const BADGE_ID = "omee-badge";

/** Whether pages of this site get the badge right now. */
export const badgeOn = (site: Site): boolean => site.expires_at !== null || site.badge;

/**
 * Self-contained markup. Everything is scoped under one id and reset with `all: initial` so the
 * page's own CSS cannot restyle or hide it by accident, and it never prints. No script.
 */
export function badgeHtml(env: Env, slug: string): string {
  const href = `${rootOrigin(env)}/?ref=badge&site=${encodeURIComponent(slug)}`;
  const id = BADGE_ID;
  const css =
    `#${id},#${id} *{all:initial;box-sizing:border-box}` +
    `#${id}{position:fixed;right:12px;bottom:12px;z-index:2147483647;display:inline-flex;align-items:center;gap:6px;` +
    `padding:6px 10px 6px 7px;border-radius:999px;background:#111;color:#fff;border:1px solid rgba(255,255,255,.14);` +
    `box-shadow:0 2px 10px rgba(0,0,0,.18);font:500 12px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;` +
    `letter-spacing:.01em;text-decoration:none;cursor:pointer;opacity:.92;transition:opacity .15s,transform .15s}` +
    `#${id}:hover{opacity:1;transform:translateY(-1px)}` +
    `#${id}:focus-visible{outline:2px solid #6aa1ff;outline-offset:2px}` +
    `#${id} .o{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;` +
    `background:#fff;color:#111;font:700 11px/1 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}` +
    `#${id} .t{color:#fff;font:inherit}#${id} b{color:#fff;font:inherit;font-weight:700}` +
    `@media print{#${id}{display:none}}`;
  return `<style>${css}</style><a id="${id}" href="${href}" target="_blank" rel="noopener" aria-label="Built with omee (opens omee.io in a new tab)"><span class="o" aria-hidden="true">o</span><span class="t">Built with <b>omee</b></span></a>`;
}

/** Adds the badge just before `</body>`, or at the end of the document when there is no closing body tag. */
export function withBadge(res: Response, env: Env, slug: string): Response {
  const html = badgeHtml(env, slug);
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
