# deploy-pipeline

**What it is.** One-command deterministic deploy: `./scripts/deploy.sh "commit message"`. Abort on any failure; never run `wrangler deploy` by hand.

Order, exactly:

1. Read slug/appUrl/databaseId from `app.config.json` (validates all three)
2. Cloudflare token from env or gitignored `.cf-token` (never committed)
3. Pre-stamp `client/src/version.ts` + `worker/src/version.ts` (so fresh clones typecheck)
4. `npx tsc --noEmit` (typecheck)
5. `bun test test/actions.test.ts`
6. `git add -A && git commit -m "<msg>"` (skips if clean)
7. Final stamp `<githash>-<datetime>`
8. `bun run build:client`
9. `npx wrangler deploy`
10. Smoke: retry up to 30× for `GET /` = 200, then up to 10× for unauth `POST /actions` = 403 (Static Assets propagation can lag)

**Source of truth:** app-template `scripts/deploy.sh` (2026-08-14). Copy verbatim — it's config-driven, no per-app edits.

## Integrate

1. `cp components/deploy-pipeline/deploy.sh <app>/scripts/deploy.sh && chmod +x <app>/scripts/deploy.sh`
2. Requires: `app.config.json` (slug/appUrl/databaseId), `.cf-token` (chmod 600, gitignored), `test/actions.test.ts`, `build:client` script in package.json.

**1-line test:** run it — last line is `✓ live: <url> (html 200, unauth 403)`. Anything earlier failing = no deploy happened, nothing half-shipped.

**Invariant that sells it:** every deploy is a git commit → any deploy can be rolled back; the owner's rule (2026-08-12): commit BEFORE deploy, always.
