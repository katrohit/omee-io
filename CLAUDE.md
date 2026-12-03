# CLAUDE.md

- Read `SPEC.md` first; the build order is in section 12.
- Run `npm test` (worker, in the Workers runtime) and `scripts/e2e.sh` (end to end against `wrangler dev`) before declaring anything done.
- Never log secrets: no tokens, magic links, API keys or session cookies in output, logs or commits.
- Never commit `.env*` or `.dev.vars`. Secrets and per-environment config live in the GitHub `Production` environment; see `.github/workflows/deploy.yml`.
- Keep `README.md` and `skill/omee/SKILL.md` in step with any API change.
