# Contributing

For anything larger than a small fix, open an issue first so we can agree on the approach.

```bash
npm ci
scripts/setup.sh --local-only   # writes worker/.dev.vars (gitignored)
npm run typecheck
npm test
npm run build:cli && scripts/e2e.sh
```

- Never log or commit secrets: tokens, magic links, API keys, session cookies, `.env*`, `.dev.vars`.
- An API change also updates `docs/reference.md`, `skill/omee/SKILL.md` and `/llms.txt` (`worker/src/home.ts`).
- Contributions are licensed under [Apache-2.0](LICENSE).
