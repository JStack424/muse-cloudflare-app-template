# Muse Cloudflare App Template

Build small Cloudflare apps with your Muse — a blank app template, an automated in-app feedback loop, a shared component library, and the playbook that ties it together. Clone this repo, hand it to your Muse, and say **"I want apps like this."**

## 5-minute quickstart

```bash
git clone https://github.com/JStack424/muse-cloudflare-app-template.git
cd muse-cloudflare-app-template
./scripts/new-app.sh my-first-app "My First App"
cd ~/workspace/my-first-app
./scripts/bootstrap.sh --slug my-first-app --title "My First App"
```

Your Muse runs the scripts; you answer four questions (app name, Workers subdomain, who gets a passphrase, install prompt on or off) and approve the Cloudflare sign-in once. Bootstrap provisions fresh per-app D1 databases and an R2 bucket in **your** Cloudflare account, installs passphrases, and deploys. Full checklist: [`docs/setup-checklist.md`](docs/setup-checklist.md).

## What you get

- **A blank app** (`client/`, `worker/`, `db/`, `scripts/`, `test/`) — passphrase auth, feedback drawer/queue/history, offline outbox, themes, PWA icons, and a full test suite. Your first app is a copy of it, personalized by `bootstrap.sh`.
- **A feedback loop** — submit a request in the app; a watcher (every ~60s) wakes a builder; it ships and you verify live. See `HOOK_SETUP.md` and `templates/`.
- **Shared components** (`components/`) — 11 building blocks vendored copy-first: feedback pipeline, watcher, outbox, auth keys, deploy pipeline, history summaries, icon kit, install gate, pull-to-refresh, service worker, update badge. Copy the source into your app and adapt it; updates never flow in automatically. See `components/REGISTRY.md`.
- **The playbook** (`docs/guide/`) — principles, setup, architecture, security, git/testing/deployment, capacity, operations, mobile/PWA, runbooks, and checklists. Start at `docs/guide/START-HERE.md`.
- **The rules** (`docs/rules/`) — privacy and passphrases, capacity and queries, releases and craft. Read before changing auth, capacity, maps, icons, or release behavior.
- **The agent entry point** (`AGENTS.md`) — what your Muse needs to know: clone this, run these scripts, don't regenerate the code.

## How it works

1. **New app** — `./scripts/new-app.sh <slug> "<Display Name>"` copies the blank template and strips launcher-only tooling.
2. **Bootstrap** — `./scripts/bootstrap.sh` personalizes the copy (slug, title, table prefix, URLs, manifests), creates fresh `<slug>-requests` and `<slug>-data` D1 databases plus an R2 attachments bucket, renders the schema, installs passphrases, and deploys through `./scripts/deploy.sh` (typecheck → test → build → deploy → smoke). Shared databases are a fleet-only opt-in (`--shared-db`); the default is fresh per-app databases.
3. **Feedback** — `./scripts/render-hook.sh` renders the watcher for the app; add it in Muse and the loop runs itself.

## Verification

The template's test suite is green before publish (`bun test` — 262 tests, 0 failures in the blank template). A cold clone runs `bootstrap.sh` end to end with no access to the author's account.

## License

MIT — see [`LICENSE`](LICENSE). Contributions welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md).
