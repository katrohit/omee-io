# omee

**Your agent makes something. omee puts it online, with one command.**

Publish a folder and get a URL. Make it invite-only by email. Give the page a small database with live updates. Built on Cloudflare Workers, free to use at [omee.io](https://omee.io), and yours to self-host.

![Claude Code makes an RSVP page, publishes it with omee, and reads back who is coming](docs/demo.gif)

<sub>Scripted conversation; the publish output and page are real.</sub>

## Try it now, no account

```bash
curl -fsSL https://omee.io/install.sh | sh      # single file, needs Node 20+
omee publish ./site                             # -> url=https://<slug>.omee.io/
```

The site is public, up to 2 MB, and deleted after 24 hours unless you open the printed claim link and keep it.

Or paste this into Claude Code, Codex, Cursor or a similar agent:

```
Read https://omee.io/llms.txt, then publish what you just made to omee and send me the link.
```

## Why omee

- **Made for agents.** [`/llms.txt`](https://omee.io/llms.txt) and a [skill](skill/omee/SKILL.md) tell an agent everything it needs. Without Node, the whole flow is plain `curl`.
- **Share privately.** Invite people by email or domain. They sign in with Google, an emailed link or code, or a shared password.
- **A backend without a server.** Pages read and write JSON documents, governed by rules you ship with the site, with live updates over a websocket.
- **Same data from the terminal.** `omee data list <slug> <collection>`.
- **Run it yourself.** One Worker, D1, R2 and Durable Objects.

omee is not the right fit if you need server-side code of your own, large sites (5 MB of files per account on omee.io), or a custom domain per site.

## Everyday commands

```bash
omee login you@example.com
omee publish ./site                              # run again to update the same site
omee access set <slug> --mode restricted --emails friend@example.com
omee data list <slug> rsvps
```

## Example: a live RSVP page

[`examples/rsvp`](examples/rsvp) is one HTML file and one rules file.

```bash
git clone https://github.com/katrohit/omee-io
omee publish omee-io/examples/rsvp
```

## Self-hosting

```bash
scripts/deploy.sh example.com     # on a domain in your Cloudflare account
```

Requirements and setup: [docs/self-hosting.md](docs/self-hosting.md).

## Documentation

- [Reference](docs/reference.md): anonymous publishing, sign-in, API, limits, security design
- [Dashboard](docs/dashboard.md)
- [Self-hosting](docs/self-hosting.md) and [continuous deployment](docs/deployment.md)
- [Architecture](docs/architecture.md): how it works and why

## Layout

| Path | What |
|---|---|
| `worker/` | the Cloudflare Worker: static hosting, gate, control-plane API, `AppDB` Durable Object |
| `cli/` | the `omee` command |
| `skill/omee/` | agent skill |
| `examples/rsvp/` | a page using the data API and live updates |
| `scripts/` | `setup.sh`, `e2e.sh`, deploy helpers |

One Worker is routed by `Host`: `{slug}.omee.io` serves a site, `auth.omee.io` the sign-in gate, `api.omee.io` the control plane, and `omee.io` the home page, `/llms.txt` and the owner dashboard (`/login`, `/sites`, `/keys`).

## Develop

```bash
npm ci
scripts/setup.sh --local-only     # writes worker/.dev.vars (gitignored)
npm test                          # unit/integration tests in the Workers runtime
npm run typecheck
scripts/e2e.sh                    # CLI -> publish -> restrict -> magic link / mock Google -> RSVP -> websocket
npm run dev                       # wrangler dev; sites at {slug}.localhost:8787 (add GOOGLE_MOCK=1 to worker/.dev.vars to try Google sign-in locally)
```

In local dev there is no mail provider: the sign-in code or link is printed to the Worker log and, for tests only, returned in the JSON of `POST /v1/auth/request-code` and `POST auth.localhost/access` when `Accept: application/json`. That never happens when `ROOT_DOMAIN` is not localhost.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE)
