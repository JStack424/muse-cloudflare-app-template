# Canonical feedback-pipeline inventory

App Template v4.0.0 is the canonical August 2026 bounded-release implementation. It preserves the hardened queue, auth, ownership, recovery, attachment, ordering, modal, and focus contracts from v3 while removing the persistent deploy-guard state machine.

| Area | Canonical v4 decision |
|---|---|
| Watcher reads | One bounded queue snapshot. Wrangler JSON stdout/stderr are isolated; warnings cannot corrupt parsed results. Explicit `read_error` on failure; preserve ownership and claim nothing. |
| Candidate selection | Read at most 10, merge typed lanes oldest-first, and bound wake content to about 7.6 KB before claiming. |
| Claims/retries | Exact expected-state CAS for feedback, launcher, and permission retry paths; all-or-none for multi-row changes. |
| Ownership | Typed `inflight_feedback_ids` / `inflight_new_app_ids` are authoritative. Compatibility display state is derived only. |
| Recovery | Keep the 12-minute threshold. Inspect sibling worktrees/processes. Ambiguous state gets a dedicated recovery wake and is never overwritten. Legacy guard-looking reasons receive no exemption. |
| Prompt/release | One chosen worktree, bounded process `flock`, final ownership checks, one deploy, one land, per-request completion, rollback on ordinary pre-land failure, and no persistent database guard. |
| Crash marker | Only `landed_commit` / `landed_at`. If current main matches, complete remaining rows without another deploy. No release-phase journal. |
| Cancellation | Before landing: preflight stops landing and rollback is attempted. After landing: preserve the rejection tombstone and complete unaffected siblings. |
| Progress | One atomic D1 `json_insert`, capped at 30 entries and active rows; direct fallback has identical semantics. |
| Authentication | Production fails closed. Admin routes require both allowed `ADMIN_WHO` identity and a separate ≥24-character `ADMIN_KEY`; query-string credentials are rejected. |
| Abuse controls | Prefix-isolated D1 counters enforce auth/upload limits across isolates, with local fast brakes. |
| Attachments | Private R2 objects, authenticated download route, `private/no-store`, sanitized filename, 30-day unreferenced cleanup limited to one 500-object cursor page daily. |
| Schema | Prefix-isolated rate-limit table plus status `CHECK` constraints for new tables and insert/update triggers for existing shared tables. |
| Client Queue | One global card array: Working → Evaluating → Submitted → Needs permission → Held → Outbox; deterministic oldest-first within each lane. |
| Client completion | WebSocket completion invalidates both status and changelog; completed/rejected rows never remain in Queue. |
| Client modals | Fixed header/body/footer. Global stack ensures only topmost dialog is modal/focus-active; lower mounted dialogs are hidden. |
| Composer | Visible close/title/context, large actions, bounded private attachments, explicit offline text-only fallback, and stable synchronous mobile focus. |
| Tests | Canonical App Template: 103 tests passing plus TypeScript. Release tests cover lock contention, deploy failure/rollback, cancellation timing, pre/post-land crashes, completion retry, exact-batch ownership, and ordinary stale recovery. |

## Promoted files

- `templates/feedback-watcher.template.sh`
- `templates/feedback-agent-prompt.txt`
- `scripts/feedback-release.sh`
- `scripts/feedback-run-guarded.sh` (compatibility delegate only)
- `scripts/feedback-{list,progress,status,worktree}.sh`
- `scripts/wrangler-json.sh`
- `scripts/new-app-{progress,status}.sh`
- `scripts/render-hook.sh`
- `db/schema.sql`
- `client/feedback-order.ts`
- `client/feedback-focus.tsx`
- `client/modal-shell.tsx`
- `tests/feedback-release.test.sh`
- `tests/feedback-watcher-cancel.test.sh`
- `tests/feedback-worktree.test.sh`
- remaining UI, hardening, CAS, and contract tests
- contract documents and checklist

## Required adopter changes outside the promoted file copy

- remove the Worker `adminAcquireFeedbackDeployGuard` action and any deploy-guard prefix/marker constants;
- remove cancellation refusal based on deploy-guard-looking reasons;
- remove watcher/recovery exemptions for `blocked_reason LIKE '__deploy_guard__:%'`;
- remove release-phase journal/state-machine fields while preserving exact-batch ownership;
- migrate legacy active rows with guard-looking reasons into ordinary recoverable Working rows;
- preserve each app's app-specific UI, data model, authentication adaptation, and product direction.

Not promoted: launcher product UI, app-specific branding/content, or any product behavior such as a portfolio app's gallery/Q&A. Those remain app-specific.
