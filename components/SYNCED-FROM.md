# Synced from the canonical Standard Library

- **Canonical source (private):** `~/workspace/standard-library/` — the template author's workspace, not part of this repo.
- **Canonical commit:** `f1985284b8a11981abcae81e19ed9b0638ac764c`
- **Synced:** 2026-12-01
- **How:** `./scripts/sync-from-standard-library.sh` (local copy + checksum compare; exits early when in sync; never pushes).
- **When it runs:** only when assembling a public push — (1) a new/changed component version to publish, (2) the template changed and a new public snapshot is being cut, (3) the owner asks. Never on a schedule, on private commits, on fleet rollouts, via a watcher/hook, or automatically after a component change.
- **Public scrub applied on sync:** the watcher template's fallback app URL uses the rendered `__WORKER_SUBDOMAIN__` variable, never a hardcoded workers.dev namespace; the canonical library's personal defaults are generalized on the way in — hardcoded passphrase `jstack` becomes the `$ADMIN_KEY` fallback (matching this repo's own scripts), first-name references become "the owner", and the keys-file example uses a placeholder `owner-key`/`owner` identity.
- **Excluded from vendoring:** `feedback-pipeline/tests/` — those files are reference copies of the app's own `test/` suite, which this repo already ships and runs from `test/`. Vendoring them under `components/` would make the test runner discover and run them a second time from the wrong location.
- **Existing apps are never auto-updated.** An app picks up a new component only when its owner copies it in (new app from a fresh pull, or through that app's own feedback queue). The guarantee is narrower and honest: **future pulls get the latest.**
