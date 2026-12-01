# Owner-managed access

Direct, owner-only account creation for small private apps. The controlled `OwnerManagedAccess` UI accepts people plus create/rotate/revoke callbacks; transient passphrases exist only in password fields and the explicit one-time handoff.

```tsx
<OwnerManagedAccess people={people} onCreate={createBatch} onRotate={rotate} onRevoke={revoke} />
```

## Keep standard

- Enforce owner authorization on the server; hiding controls is not authorization.
- Keep static `APP_KEYS` as bootstrap owner access. Dynamic collaborators never receive `ADMIN_KEY`, builder, queue, or deployment authority.
- Store only a random salt, slow derived hash, work factor, stable identity, display name, timestamps, role, and revocation state in app-prefixed D1 tables. Never store plaintext.
- Validate 1–10 rows, normalized uniqueness, minimum length, request size, and rate limits server-side. Batch create is atomic. Rotate/revoke invalidates sessions; never revoke the last active owner.
- Prefer a dedicated login exchange producing bounded, revocable HttpOnly/Secure/SameSite sessions. Header passphrase auth redoes expensive verification and needs an explicit threat-model decision.
- Never put passphrases in URLs, feedback/history, logs, analytics, persistence APIs, source, generated files, or chat. Clear transient state on cancel, close, and completion.
- Keep `autocomplete="new-password"`, announced errors/status, focus restoration, keyboard controls, 44px actions, safe-area modal behavior, dark-mode contrast, and wrapping.

## Worker/D1 integration contract

Use an app-prefixed table such as `<prefix>managed_credentials(identity PRIMARY KEY, display_name, role, salt, passphrase_hash, work_factor, created_at, rotated_at, revoked_at, session_version)`. Owner-only create/rotate/revoke handlers validate the full request before a transaction, derive hashes server-side with a deliberately slow reviewed KDF, and fail closed. A successful rotation or revocation increments `session_version` and invalidates all sessions for that identity. Authentication errors and logs contain no submitted values. Apply strict per-app and per-source rate limits plus a small request-body limit.

`client/src/owner-managed-access-state.ts` contains pure identity, validation, generation, clearing, and last-owner helpers. `client/src/owner-managed-access.tsx` is the controlled UI. The App Template explorer supplies only in-memory callbacks.

## Customize here

Labels, accent colors, role names, passphrase word lists, maximum collaborators (up to the server cap), and whether an app also offers separate self-setup invitations.

## Tests

See `test/owner-managed-access.test.tsx`, `test/standard-library.test.ts`, and `test/new-app-clone.test.sh`.
