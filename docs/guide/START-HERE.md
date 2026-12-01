# Start Here

This package is a portable reference for using Muse to design, build, publish, and maintain small Cloudflare applications safely. It distills experience-derived practices without copying anyone’s private infrastructure.

It is **reference material, not an automatic installer**. Nothing here should create, change, deploy, or delete Cloudflare resources merely because the package was extracted.

## Where to save it

Save the extracted folder somewhere neutral and durable, separate from active repositories and credentials. Good examples:

- `~/reference/muse-cloudflare-playbook/`
- `~/Documents/muse-cloudflare-playbook/`
- a private team knowledge-base directory

Do not place it inside a live app repository unless you intentionally want to version a copy there.

## Give it to Muse

Attach the ZIP or the single `ALL-IN-ONE.md` file to your Muse and say:

> Treat this as reference material for Cloudflare app work. Read `START-HERE.md`, `HANDOFF-TO-MUSE.txt`, and `INDEX.md` first. Inspect my environment before proposing setup. Do not overwrite system files, memory, credentials, or existing repositories. Show me planned account or cloud mutations before making them. Adapt examples to my own account and current Cloudflare documentation.

For an existing project, also give Muse the repository and ask for a **read-only gap review first**.

## Clean-machine sequence

1. Read this file, `HANDOFF-TO-MUSE.txt`, and `INDEX.md`.
2. Decide who owns the Cloudflare account and production resources. The recipient or their organization should own them.
3. Decide the app’s audience, data sensitivity, collaborators, storage needs, expected usage, and cost tolerance.
4. Inventory available Git, runtime, package manager, Wrangler, secure credential storage, browser testing, scheduling, and automation capabilities.
5. Check Cloudflare’s official limits and pricing again. The dated snapshot in `reference/cloudflare-limits-checked-2026-10-12.md` is orientation, not a permanent promise.
6. Create least-privilege credentials and store them securely. Never paste them into chat or ordinary files.
7. Create a fresh project directory and initialize Git immediately.
8. Pin dependency and tool versions and commit the lockfile.
9. Start with the smallest architecture that fits. Avoid adding D1, R2, Durable Objects, queues, or automation without a reason.
10. Make production authentication fail closed. Derive identity server-side.
11. Add explicit limits, rate controls, and capacity measurements before launch.
12. Use one canonical deploy command that checks, builds, deploys, and live-smokes the intended committed source.
13. Record the deployed version and rollback target.
14. Verify real browser, mobile, PWA, authentication, and failure behavior.
15. Perform an early production-capacity check after a first D1 launch or a material query/cadence change.
16. Add feedback automation only after the ordinary app is healthy and recoverable.

## Suggested reading paths

**First safe app:**

1. `core/01-principles.md`
2. `core/02-clean-machine-setup.md`
3. `core/03-architecture-and-storage.md`
4. `core/04-security-and-auth.md`
5. `core/05-git-testing-deployment.md`
6. `core/06-capacity-and-cost.md`
7. `checklists/project-and-release.md`

**Troubleshooting a live app:**

1. `runbooks/incident-and-recovery.md`
2. `core/07-operations-recovery.md`
3. `reference/glossary.md`

**Building a Muse feedback loop:**

Read `advanced/feedback-automation.md` only after the basic release and rollback path is dependable.

## Non-negotiable safety rules

- Never store credentials in source, documentation, screenshots, chat, logs, packages, or ordinary files.
- Never treat a typed display name as authentication.
- Never deploy ad hoc while another builder or watcher may still be writing.
- Never discard unrelated or ambiguously owned work.
- Never claim “live,” “verified,” or “capacity-safe” without the matching evidence.
- Never use shared-table prefixes as if they were a security boundary.
- Never poll a full snapshot repeatedly when a cheap revision marker, event, push channel, or explicit refresh will do.

## What is intentionally not included

This package excludes credentials, account IDs, private URLs, personal passphrases, private app data, live fleet membership, chat or hook IDs, database exports, logs, and operating state. Examples use placeholders and must be bound to the recipient’s own resources.
