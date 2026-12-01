# auth-keys — 2026-08-20 contract

Per-person passphrases map each collaborator to a stable identity. Every request carries `x-app-key`; the Worker replies with `x-app-who` so data can be attributed and scoped.

## User authentication

- Secret: `APP_KEYS` JSON `{"passphrase":"person-id"}`; never commit it.
- Phrases are case/whitespace-insensitive. Identity ids match `^[a-z0-9][a-z0-9_-]{0,31}$`.
- Compare normalized phrases with a timing-insensitive digest/XOR comparison.
- **Production fails closed** when `APP_KEYS` is absent, malformed, or has no valid entries.
- The `local-dev` identity is available only when `LOCAL_DEV="1"` is explicitly configured.
- Enforce failed-auth limits with the app-prefixed D1 counter table so all isolates share the limit; retain a local fast brake.
- Client stores only the collaborator phrase/identity state needed for ordinary app calls. A 403 is shown as an auth problem and is never put in the offline feedback outbox.

## Builder/admin authorization

User identity is not builder authority. Sensitive queue/status/progress/deploy-guard/request-state/attachment-cleanup routes require **both**:

1. an authenticated identity named in `ADMIN_WHO`, and
2. a distinct high-entropy `ADMIN_KEY` of at least 24 characters supplied in `x-admin-key`.

Never accept the admin credential in a URL/query string, browser localStorage, or repository. Compare it timing-insensitively. `ADMIN_WHO` alone and the collaborator passphrase alone must both fail. Generated apps provision a fresh `.admin-key`, mode 600 and gitignored; launcher cloning must exclude its own `.admin-key`.

`admin-gating.excerpt.ts` captures the Worker-side boundary. Admin credentials are for watcher/helper traffic, not for hiding the ordinary feedback composer, Queue, or History from authenticated collaborators.

## Integration checks

- no/wrong user key → 403
- right user key → authenticated ordinary action and `x-app-who`
- right user key alone → admin route 403
- right user key + wrong/missing admin key → admin route 403
- right user key + correct separate admin key → admin route succeeds
- production with missing/malformed/empty `APP_KEYS` → 403
- explicit `LOCAL_DEV=1` with no keys → local development succeeds

Source of truth: `~/workspace/app-template` and `components/feedback-pipeline/` v3.0.0.
