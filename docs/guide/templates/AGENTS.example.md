# Project Operating Rules

Adapt this file to the project. Do not copy placeholders or private infrastructure.

## Ownership

- Production resources belong to `[OWNER_OR_ORGANIZATION]`.
- Use only this repository’s credentials and resource bindings.
- Do not create, delete, or transfer cloud resources without recording scope and rollback.

## Git

- Work from Git from the beginning.
- Commit before deployment, provisioning, real migrations, and major changes.
- Never auto-stash, reset, clean, or discard unexpected work.
- Do not deploy an unexpected dirty tree.

## Security

- Production authentication fails closed.
- Identity is derived server-side.
- Display names and client state are not authority.
- Keep credentials out of chat, source, logs, screenshots, docs, and packages.
- Treat feedback, URLs, uploads, and imported content as untrusted input.

## Capacity

- No polling by default.
- If unavoidable, poll only a cheap revision marker while the view is visible; prevent overlap; use backoff and a bounded lifetime; stop at terminal state.
- Hot queries are bounded, set-based, indexed, and measured in representative and adversarial cases.
- Document account-wide daily projections and leave substantial headroom.
- Check production analytics early after a first D1 launch or material query/cadence change.

## Deployment

Canonical command:

```text
[CANONICAL_DEPLOY_COMMAND]
```

It must run checks, tests, build, applicable schema checks, deploy, and live smoke/security checks.

Do not use an ad hoc deploy route.

## Verification language

Distinguish: implemented, locally tested, built, deployed, live-smoked, manually verified, and capacity-verified.

## Icons and PWA

Any icon or identity change covers the app/header, favicon, Apple touch icon, Android/PWA icons, manifest, theme colors, and duplicate asset directories.

## Recovery

- Serialize repository writers.
- Record exact ownership and checkpoints for in-flight work.
- Cancellation abandons only exact request-owned work.
- Preserve unrelated or ambiguously owned changes.
- Use `[ROLLBACK_PROCEDURE]` and verify production after rollback.
