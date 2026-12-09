import { apiApp } from "./api";
import { authApp } from "./auth";
import { RESERVED_SLUGS, SLUG_RE, hosts } from "./config";
import { handleDashboard } from "./dashboard";
import { handleHome } from "./home";
import { sweepExpired } from "./services";
import { handleSite } from "./sites";
import type { Env } from "./types";

export { AppDB } from "./app-do";

function passthroughLabels(env: Env): Set<string> {
  return new Set((env.ORIGIN_PASSTHROUGH ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.ROOT_DOMAIN || !env.SESSION_SECRET) {
      // Fail loudly rather than serve with a missing root domain or an unsigned session.
      return new Response("omee is not configured: ROOT_DOMAIN and SESSION_SECRET must be set.", { status: 500 });
    }
    const h = hosts(env);
    const host = new URL(req.url).host.toLowerCase();

    if (host === h.auth) return authApp.fetch(req, env, ctx);
    if (host === h.api) return apiApp.fetch(req, env, ctx);
    if (host === h.root) {
      // The owner dashboard owns the root host; public pages (landing, terms, llms.txt, CLI) fall through.
      const r = await handleDashboard(req, env, ctx);
      return r ?? handleHome(req, env);
    }
    if (host === `www.${h.root}`) {
      // One canonical host: the account cookie, CSRF Origin check and sign-in handoffs are all bound to ROOT_DOMAIN.
      const u = new URL(req.url);
      return new Response(null, { status: 308, headers: { location: `${h.scheme}://${h.root}${u.pathname}${u.search}`, "cache-control": "public, max-age=300" } });
    }

    const suffix = `.${h.root}`;
    if (host.endsWith(suffix)) {
      const label = host.slice(0, -suffix.length);
      // Exception hosts (e.g. app.omee.io) keep going to whatever their DNS record points at.
      // A same-zone subrequest goes to the origin, not back through this Worker.
      if (passthroughLabels(env).has(label)) return fetch(req);
      if (!label.includes(".") && !RESERVED_SLUGS.has(label) && SLUG_RE.test(label)) {
        return handleSite(req, env, ctx, label);
      }
    }
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },

  // Hourly: delete anonymous sites whose 24 hours are up (they already read as gone; this frees storage and data).
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(sweepExpired(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
