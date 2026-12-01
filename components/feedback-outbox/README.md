# feedback-outbox

**Who needs it:** any template-style app with in-app feedback. (All of them.)

**What it is.** The subway case: if a feedback request can't reach the server (offline, tunnel, dead Wi-Fi, 5xx), it's stashed in `localStorage` and retried in the background until it lands — FIFO, so later "change that" requests never jump ahead of the earlier one that introduces the thing. Queued items show top-right as a 📮 **Will send** pill and in the queue modal with ✏️ Edit / ✕ Delete / ↻ Retry now.
Auth failures (bad passphrase) do NOT outbox — the user fixes the key instead.

**Source of truth:** app-template @ b2c3682 (2026-08-14).

- `outbox.ts` — pure logic, no React/DOM, fully headless-testable. Copy verbatim.
- `app-wiring.excerpt.tsx` — the App.tsx wiring: state, `flushOutbox`, 30s interval + `online` listener, submit-path fallback, Will send pill, queue rows.
- `tests.excerpt.ts` — the bun test block.

## Integrate (template-style app)

1. `cp components/feedback-outbox/outbox.ts <app>/client/src/outbox.ts`
2. In `App.tsx`, apply `app-wiring.excerpt.tsx`: imports, `outboxItems` state (init via `readOutboxSafe`), `flushOutbox`, the interval+online effect, Edit/Delete/Retry handlers, the submit `catch` fallback (`isAuthError` → error message, else `appendOutboxItem`), the header pill, and the modal rows.
3. Client needs `currentWho`, `getAppKey`, `isAuthError`, `api.submitFeedback` (see `auth-keys`).
4. Tests need a `KeyValueStore` mem-store stand-in — see `tests.excerpt.ts`.

**1-line test:** `bun test` — "offline feedback outbox (subway case)" suite covers stash, FIFO flush, edit/delete, retry, corrupt storage.

**Notes:** storage key is stable across versions so queued items survive deploys/reloads; empty queue removes the key; corrupted payloads read as empty, never throw.

**Server-queue edits (2026-08-17, feedback #23, the owner):** owners can edit their own PENDING row from the queue modal; with `auth-keys` admin gating on, **admins can edit ANY pending row** (standard behavior — fix a friend's typo before a builder claims it). Cancel/delete stays owner-only, and the worker-side compare-and-swap means a claim racing the edit always wins. See `auth-keys/admin-gating.excerpt.ts`.
