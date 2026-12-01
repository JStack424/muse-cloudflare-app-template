# Client/Worker contract

## Client surfaces

The canonical App Template implements these reusable behaviors:

- viewer-scoped status pill derived from the global queue (`who === currentWho`)
- priority: blocked → needs_permission → batching → in_progress → submitted → done
- global queue modal, owner-only edit/cancel while pending, offline outbox with retry/edit/delete
- manual progress tuples (`[timestamp_ms, note]`) shown while in progress
- paginated History: summary-first, tap to expand original request, cursor on `(updated_at,id)`
- 20-second polling only while queue/history is open or unresolved work exists

API actions: `submitFeedback`, `feedbackStatus`, `editFeedback`, `cancelFeedback`, `listChangelog`.
Worker-only reliability actions (still authenticated): `queueSnapshot`, `adminSetFeedbackStatus`, `appendFeedbackProgress`, and exact-row state reads used by bounded completion. `adminSetFeedbackStatus` accepts optional `expectedStatus` (`batching`, `seen`, or `needs_permission`) for compare-and-swap cleanup, so release/recovery cannot overwrite completed, deferred, canceled, or reclaimed rows. There is no deploy-guard acquisition action.
The watcher reads `GET /__internal/queue` first; it falls back to wrangler D1 only if the Worker path fails.

## Schema

`feedback`: id, text, created_at, status, last_updated, who, blocked_reason, summary, progress.
`summary` is <=120 user-facing characters. `progress` is a JSON array capped at 30 entries.

## Security / adaptation

All internal routes require a valid `x-app-key`; never expose queue/status writers anonymously.
Apps with opt-in admin gating should additionally require `hasAdminUi(ctx.who)` for internal writers.
Launcher apps retain a separate `new_app_requests` lane; ordinary clones strip launcher-only blocks.
