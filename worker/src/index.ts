import { apiApp } from "./api";
import { authApp } from "./auth";
import { RESERVED_SLUGS, SLUG_RE, hosts } from "./config";
import { handleHome } from "./home";
import { handleSite } from "./sites";
import type { Env } from "./types";

export { AppDB } from "./app-do";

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
    if (host === h.root || host === `www.${h.root}`) return handleHome(req, env);

    const suffix = `.${h.root}`;
    if (host.endsWith(suffix)) {
      const label = host.slice(0, -suffix.length);
      if (!label.includes(".") && !RESERVED_SLUGS.has(label) && SLUG_RE.test(label)) {
        return handleSite(req, env, ctx, label);
      }
    }
    return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  },
} satisfies ExportedHandler<Env>;
