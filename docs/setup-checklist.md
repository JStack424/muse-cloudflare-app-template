# Setup checklist — from zero to a live app

This checklist splits the work the way it actually falls: your Muse does the terminal, code, and Cloudflare work; you (the human) do the account, the approvals, and the decisions only you can make. Nothing here asks you to type a terminal command.

## 0. Before you start

| Step | Who |
|---|---|
| Create a Cloudflare account if you don't have one (a human signup) | Human, once |
| Decide who owns the Cloudflare account and production resources — you or your organization should own them | Human, once |
| Decide the app's audience, data sensitivity, collaborators, storage needs, expected usage, and cost tolerance | Human, once |

## 1. Get the template

| Step | Who |
|---|---|
| `git clone` this repo (`muse-cloudflare-app-template`) | Your Muse |
| Read `AGENTS.md`, then `docs/guide/START-HERE.md`, `docs/guide/HANDOFF-TO-MUSE.txt`, and `docs/guide/INDEX.md` | Your Muse |

## 2. Create your first app

| Step | Who |
|---|---|
| Choose an app slug (lowercase, DNS-safe: letters, digits, hyphens) and a display name | Human, one decision |
| Choose a Cloudflare Workers subdomain for the app URL (or accept the prompt default) | Human, one decision |
| Choose who gets a passphrase — entered in-app by you, never in chat | Human, one decision |
| Choose install prompt on or off (`showInstallPrompt` — a hard boundary: it must never be flipped by later shared work) | Human, one decision |
| Run `./scripts/new-app.sh <slug> "<Display Name>"` from the cloned repo | Your Muse |
| Run `./scripts/bootstrap.sh` in the new app (prompts for the subdomain, slug, name, and passphrases; provisions fresh per-app D1 databases and an R2 bucket) | Your Muse, asking you only for the values above |
| Approve the Cloudflare sign-in — `wrangler login` via OAuth in the browser, or paste an API token through secure entry | Human, one approval |
| Run `./scripts/deploy.sh` + smoke check | Your Muse |

## 3. Wire up the feedback loop

| Step | Who |
|---|---|
| Run `./scripts/render-hook.sh` in the new app | Your Muse |
| Add the rendered hook in Muse from the app's chat (see `HOOK_SETUP.md`) | Your Muse, from its own chat |
| Submit a test feedback request in the app and confirm it lands in the queue | You + your Muse |
| Confirm the watcher picks it up (~60 seconds) and the queue/history UI works | Your Muse |

## 4. Make it yours

| Step | Who |
|---|---|
| Replace the starter icon with generated app-specific artwork (`scripts/install-app-icon.mjs`, or ask your Muse to generate one — bootstrap installs a deterministic fallback only) | Your Muse |
| Build your app's features through the in-app feedback queue: write a request, the watcher wakes a builder, it ships, you verify live | You + your Muse |
| Read `docs/rules/` before changing auth, capacity, maps, icons, or release behavior | Your Muse |

## What you never have to do

- Type a terminal command, write code, or edit config files by hand — the scripts fill everything in.
- Share a credential in chat — passphrases are entered in-app by the owner; the Cloudflare token goes through secure entry.
- Worry about another person's account: this template provisions fresh per-app D1 databases and an R2 bucket in **your** Cloudflare account. Nothing here points at anyone else's databases, subdomain, or fleet.
