# feedback-watcher

**What it is.** The Hatch-side bridge: a hook script that polls an app's feedback table every ~60 seconds, marks new rows `batching` for transparent triage, and wakes a builder with the requests. Deterministic — no prompt guessing. It reclaims ordinary `seen`/`batching` rows after 12+ quiet minutes, including rows whose legacy `blocked_reason` looks like `__deploy_guard__:*`, and writes `status.json` every poll.

**Source of truth:** App Template `templates/` + `~/hooks/scripts/lib/icb-watcher.py` (bounded-release update, August 2026).

- `feedback-watcher.template.sh` — hook script with `__REPO_PATH__` / `__DATABASE_NAME__` / `__APP_NAME__` / `__APP_SLUG__` / `__APP_TITLE__` / `__HOOK_ID__` placeholders. Render via each repo's `./scripts/render-hook.sh` — never hand-edit placeholders.
- `feedback-agent-prompt.txt` — builder prompt: choose one coherent batch, use one owned worktree, run one bounded release, preserve per-request summaries and cancellation tombstones, and park only permission-blocked rows.
- `lib/icb-watcher.py` — deterministic work-evidence library the template calls. Lives at `~/hooks/scripts/lib/icb-watcher.py` (shared by all app hooks). The copy here keeps the recovery contract versioned.

## Recovery contract

- There is no durable deploy lock or guarded-row exemption.
- A builder's final release uses only a bounded process `flock`; contention is retryable.
- Pre-land interruption leaves ordinary Working rows eligible for exact-batch stale recovery.
- Recovery preserves owned worktrees and ambiguous state; it never resets, stashes, cleans, or discards repo work.
- `landed_commit` is the only post-land crash marker. If it equals current main, finish History transitions without another deploy.
- Legacy guard-looking blocked reasons are data to migrate, not authority.

## Integrate (new app from template)

1. Template clones already carry `templates/`. After first deploy: `cd <app> && ./scripts/render-hook.sh` → prints `~/hooks/scripts/<slug>-feedback.sh`.
2. Find the rendered file at `~/hooks/scripts/<slug>-feedback.sh`, add the hook (60s poll), pick its chat delivery, dry-run, enable.
3. One hook per app, one chat per app — never reuse another app's hook/chat.

**1-line test:** with a NULL-status row in the feedback table, a dry-run returns `wake` with the row payload; with none it returns `silent`.

**Lifecycle/status map:** NULL/''=Submitted ⌛ · batching=Evaluating 🧺 · seen=Working ↻ · needs_permission=parked 🔑 · blocked=held ⚠️ · completed/rejected=History only. There is no Publishing state or completed-row Queue linger.
