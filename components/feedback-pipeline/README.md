# feedback-pipeline v4.0.0

Canonical end-to-end feedback loop for App Template apps. App Template is the authoritative implementation; this package is its versioned promotion copy.

Version 4.0.0 replaces the durable deploy-guard/release-state-machine design with a bounded release path. One process-scoped `flock` serializes final releases for at most 90 seconds; it auto-releases on exit or death. Working rows remain ordinary, cancellable, and eligible for the 12-minute exact-batch recovery path. The release still performs one deploy, one landing, final ownership checks, rollback on ordinary pre-land failure, and narrow `landed_commit` recovery after a post-land crash.

## Included

- deterministic Hatch watcher + builder prompt
- exact-CAS list/status/progress/render helpers, including launcher helpers
- shared-D1 schema with prefix-isolated rate-limit state and enforced status vocabulary
- Worker-bound queue snapshot/status/progress actions; no deploy-guard action or marker constants
- authenticated private attachment upload/download with bounded orphan retention
- batching triage, `needs_permission`, 12-minute evidence-based recovery, and no repo-mutating cleanup
- one bounded release per chosen batch, with per-request completion summaries
- globally ordered mixed feedback/launcher/outbox Queue cards
- stacked-dialog focus, accessibility, and scroll-lock rules
- synchronous mobile composer focus with a stable textarea DOM node across controlled-value renders
- visible failure logging to `builds.log`/hook activity log
- crash, rollback, contention, cancellation-race, recovery, and contract tests

## Reliability and security rules

1. Production auth fails closed when `APP_KEYS` is missing, malformed, or empty. Only explicit `LOCAL_DEV=1` permits local fallback.
2. User identity and builder authority are separate. Every admin action requires an allowed identity **and** a distinct high-entropy `ADMIN_KEY`; query-string credentials are forbidden.
3. Auth and upload abuse limits use prefix-isolated D1 counters for cross-isolate enforcement, with local fast brakes.
4. Try the live Worker/D1 binding first; fall back to Wrangler. Wrangler JSON helpers select the newest installed NVM Node, isolate stdout/stderr, keep the current proxy environment first, and retry once without proxies only on a network/timeout failure.
5. Never wake unless exact candidate IDs were successfully claimed with exact-state CAS. A queue read failure produces an explicit `read_error` and preserves ownership.
6. Typed ownership under `$HOME/hooks/state/<hook-id>/` (`inflight_feedback_ids`, `inflight_new_app_ids`) is authoritative; runtime ownership files never belong in the git repo. Ambiguous recovery preserves state and wakes a dedicated recovery worker.
7. Keep the reclaim threshold at 12 minutes. Inspect sibling batch worktrees/processes before deciding there is no live evidence. Ordinary `seen`/`batching` rows are recoverable regardless of legacy `__deploy_guard__:` text.
8. Never auto-stash/reset/clean a dirty repository. Log it only.
9. Never store terminal `done`; use `completed`, `rejected`, or `blocked`.
10. Progress append is one guarded atomic D1 `json_insert`, bounded to 30 entries and active rows.
11. A chosen batch owns one shared worktree and releases through `feedback-release.sh` exactly once.
12. The only release lock is a bounded process `flock` (default 90 seconds). A busy lock exits retryable 75; no database lease, durable deploy guard, or guard-row recovery exemption is allowed.
13. Release makes a final exact ownership/cancellation check, captures the prior live version, deploys once, checks again at landing, lands once, and completes unaffected rows individually with ≤120-character summaries.
14. Before landing, ordinary failures attempt rollback to the captured prior live version and leave rows Working for exact-batch recovery. `SIGKILL` cannot run rollback; inspect production and main before deciding whether another deploy is required.
15. Only `landed_commit`/`landed_at` persist after landing. If `landed_commit` equals current main, recovery completes remaining rows without another deploy; otherwise preserve the batch for explicit recovery.
16. Cancellation before landing prevents landing and rolls back when possible. Cancellation after landing remains a rejection tombstone while unaffected siblings can finish.
17. Attachments remain private: authenticated app download only, `private, no-store`, sanitized filenames, and one bounded orphan-retention page per day.
18. Queue rendering uses one globally sorted array: Working → Evaluating → Submitted → Needs permission → Held → Outbox; each lane is oldest-first with a deterministic key tie-break.
19. For mounted dialog stacks, only the top dialog is `aria-modal`; lower dialogs are hidden from assistive technology and only the top dialog handles focus, Escape, Tab, and backdrop dismissal.
20. A wand tap mounts with `flushSync` and focuses the stable module-level textarea before the same gesture returns; drag never opens it, controlled typing never remounts it, and fallback focus runs only on the closed-to-open transition.

## Integration

Copy or adapt the files into an app, remove the legacy Worker deploy-guard action/constants, provision `APP_KEYS` plus a separate `ADMIN_KEY`, add the remaining Worker reliability actions and authenticated `GET /__internal/queue`, then run the contract checklist. Legacy `blocked_reason LIKE '__deploy_guard__:%'` values are not locks: clear them or let ordinary stale recovery reclaim their active rows. Preserve cancellation tombstones and every app's product-specific behavior.

Apply schema triggers to existing shared tables, not just fresh tables. Render with `./scripts/render-hook.sh`, inspect the generated script for unresolved placeholders and credential leakage, dry-run only when the queue is empty, then enable the app's hook.

The canonical implementation lives in `~/workspace/app-template` at source commit `215b663` (deployed by `fd36c75`; current stamp `fd36c75-20260821-031244`). Package scripts and templates should remain byte-identical to that implementation unless an app documents an adaptation. `feedback-run-guarded.sh` is compatibility-only and delegates to `feedback-release.sh`.
