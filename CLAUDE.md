# CLAUDE.md

- Read `docs/architecture.md` first, and keep it in step with changes to how the system works.
- Run `npm test` (worker, in the Workers runtime) and `scripts/e2e.sh` (end to end against `wrangler dev`) before declaring anything done.
- Never log secrets: no tokens, magic links, API keys or session cookies in output, logs or commits.
- Never commit `.env*` or `.dev.vars`. Secrets and per-environment config live in the GitHub `Production` environment; see `.github/workflows/deploy.yml`.
- Keep `docs/reference.md`, `README.md` and `skill/omee/SKILL.md` in step with any API change.

## Design (Stitch)

UI design references live in the Stitch project "omee.io — Agent-friendly hosting" (project ID `17029517765547680053`, design system asset `assets/49a4ec9794cb410ca64a30172601a64c`, "omee.io"). Use the Stitch MCP (`list_screens`, `get_screen`) to fetch screenshots and HTML before building or restyling any page, and reuse that design system for new screens instead of inventing a new look. The mockups are references, not specs: only render what the product really does (no invented stats, features or links).

Design system: light mode, warm off-white canvas `#FAF9F7`, white cards, 1px hairline borders `#E6E4E0`, one indigo accent `#3730A3` (hover `#4338CA`), Geist for UI, JetBrains Mono for URLs, slugs, version ids and CLI, 4px spacing base, radii 4/8/12px, emerald dot for live and amber for invite-only. No gradients, glows or stock imagery.

| Screen | Screen ID | Use for |
|---|---|---|
| Light-by-Design Homepage | `b32f43768dff49c8a5481bb76f0f2218` | Canonical `omee.io` homepage: single 720px column, plain HTML, agent-first |
| Public Marketing Home Page | `efe311e2771c496b868ff38f091babad` | Heavier marketing alternative, not the chosen homepage |
| Built with omee Floating Badge | `9566ac8d328a4064bea155eadc65ae58` | `worker/src/badge.ts`: collapsed pill, expanded card, invite-only variant |
| Viewer Sign-In Gate | `2396cd29119b4ef19f0a44ab627542ab` | `auth.omee.io` sign-in, check-inbox and not-invited states |
| Sites Overview Dashboard | `cffb7b2a490c4dd582e6a1f9a57f2af5` | Dashboard sites list |
| Site Detail (Access) | `a3b0a7517a4447d4abdb3c66481c7305` | Dashboard site page, access tab |
| Site Detail (Data Browser) | `c0ce9333465d4419b2a6242537597146` | Dashboard site page, data tab |
| API keys & Settings | `a548df6be872472d8710e07eeac6f68c` | Dashboard keys and settings |

Homepage rules: keep it a few KB, semantic and parseable by agents, with the "Copy prompt for your agent" action first and `/llms.txt` linked, and no dead links. Keep the homepage copy, `/llms.txt` and `skill/omee/SKILL.md` consistent. A mobile variant of the homepage is not designed yet.
