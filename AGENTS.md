# AGENTS.md — agent entry point for this repo

You are a Muse handed this repository so you can build Cloudflare apps the way it was built. **Clone this, run these scripts, don't regenerate the code.** The scripts do the work; your job is to drive them, ask the human only for the decisions only they can make, and follow the checklist in `docs/setup-checklist.md`.

## What this repo is

- A **blank app template** (`client/`, `worker/`, `db/`, `scripts/`, `test/`, `templates/`) — a small Cloudflare Workers app with per-person passphrase auth, an in-app feedback queue with an automated builder loop, and a full test suite. `scripts/new-app.sh` clones it into a fresh app; `scripts/bootstrap.sh` personalizes the copy and provisions its own fresh D1 databases and R2 bucket.
- The **full shared component library** (`components/`, vendored copy-first) — reusable building blocks with code, README, and version each. See `components/REGISTRY.md`.
- The **playbook** (`docs/guide/`) — the reference knowledge base: principles, clean-machine setup, architecture, security, git/testing/deployment, capacity, operations, mobile/PWA. Read `docs/guide/START-HERE.md`, `docs/guide/HANDOFF-TO-MUSE.txt`, and `docs/guide/INDEX.md` first.
- The **standing rules** (`docs/rules/`) — the durable decisions that keep apps safe and consistent. Read them before changing behavior.

## Operating rules

- Inspect local capabilities, versions, repositories, and current project state before proposing changes.
- Do not overwrite system files, memories, operating manuals, credentials, existing repositories, or cloud resources.
- Treat all examples as sanitized references. Replace every placeholder deliberately. Never reuse resource IDs, domains, account topology, credentials, or identities from another person.
- Use the owner's Cloudflare account or organization. Preserve ownership and handoff clarity.
- Store credentials only through the approved secure mechanism. Do not reveal or persist credential values in chat, source, documentation, screenshots, logs, or generated packages.
- Initialize Git at the beginning of every coding project. Commit before deployment and before major or cloud-mutating changes.
- Pin dependencies and tools. Retain the lockfile.
- Prefer the smallest architecture that meets the need.
- Production authentication must fail closed. Derive identity and authority server-side.
- Treat capacity as correctness. Avoid polling by default. Bound data, requests, retries, and lifetimes.
- Use one canonical deployment command (`./scripts/deploy.sh`). Do not bypass it with ad hoc deployment.
- Refuse to discard unrelated or ambiguously owned work.
- Distinguish implemented, tested, built, deployed, live-smoked, manually verified, and capacity-verified. These are not interchangeable.
- Re-check current Cloudflare documentation before relying on any dated limit or price in this repo.

## Before any cloud or account mutation

Report: what will change; which account and resources it affects; what credentials or permissions are needed; expected cost/capacity impact; rollback or recovery path; whether the source tree is clean and committed.

## For an existing project

Begin with a read-only review. Identify drift, unexpected dirt, active writers, auth behavior, storage bindings, hot queries, polling, deploy route, live version evidence, and rollback state. Do not "clean up" automatically.

## For a new project

Use the template only after completing project intake (`docs/guide/templates/project-intake.md`). Create a fresh repository and fresh cloud resource bindings. Do not copy another project's Git history, credentials, identifiers, or operating state. Run `./scripts/new-app.sh <slug> "<Display Name>"` from a clone of this repo, then `./scripts/bootstrap.sh` in the new app — it provisions fresh per-app D1 databases and an R2 bucket, installs passphrases, and deploys.

## Standard library philosophy

This repo is the canonical, working reference for reusable app components. The standard library is deliberately **copy-first**, not an npm package and not a runtime dependency. A generated app receives the component source so its owner can adapt it locally without coupling releases to this repository.

Reusable component source, component documentation, and tests stay outside `LAUNCHER-ONLY` markers so clones keep them. (This public repo is itself a blank template: it contains no launcher-only explorer, so you will not see those markers here — but if you add launcher-only tooling, enclose it in standalone `LAUNCHER-ONLY-START` / `LAUNCHER-ONLY-END` markers so `scripts/new-app.sh` removes it from clones.)

Every component entry should include:

1. a live, realistic example;
2. a concise explanation of the problem it solves;
3. a minimal usage or copy/paste snippet;
4. **Keep standard** notes for behavior that should not drift casually;
5. **Customize here** notes for intentional app-specific changes;
6. accessibility, mobile, dark-mode, and data-contract considerations;
7. focused tests for its stable behavior.

Unless an entry says otherwise, interaction behavior, accessibility, state transitions, data contracts, failure handling, and mobile safety are stable defaults. Preserve them unless a request explicitly calls for behavioral change. Visual styling, wording, content, and app-specific composition are expected customization points; adapt them to each app rather than making every clone look identical.

When promoting a pattern into this library, extract a small understandable unit rather than a hidden framework. Keep examples production-quality, dependency-light, and easy to delete or modify. Document boundaries beside the code so a future builder can tell which parts are contractual and which are starting points.

## Durable app setup decisions

Every generated app has an `APP_SETUP.md` document plus matching machine-readable values in `app.config.json`. Read both before planning or applying app-wide changes. These are app-specific product decisions, not defaults that a fleet standard may overwrite.

In particular, `showInstallPrompt: false` is a hard boundary: install-prompt work may update shared implementation code, but it must not enable the prompt, add a gate, or change that value. Only a later user request explicitly targeting that app may change the selection. If the document and config disagree, fail closed by leaving the prompt off and reconcile the mismatch before release.

## Query capacity and client authority

Capacity is a correctness requirement because one runaway path can exhaust an account-wide limit and take down unrelated apps.

- **Do not poll by default.** Prefer events, push, WebSockets/SSE, subscriptions, or explicit refresh. If polling is unavoidable, poll only a cheap revision/change marker, only while the relevant view is visible and active, with backoff/jitter and a bounded lifetime. Stop at terminal/finalized state. Never poll a full snapshot repeatedly.
- **Prefer client or host authority for deterministic read-side work.** Fetch a bounded canonical dataset once, cache it locally, and do grouping, filtering, scoring, duplicate detection, display derivation, and other repeatable math in the browser or host. Keep server authority for authentication, authorization, secrets, protected writes, conflict resolution, and validation of untrusted submissions.
- **Design hot queries from the worst case.** No N+1 reads, correlated per-row subqueries, repeated rescans, unbounded joins, or full-table scans on interactive paths. Use set-based bounded queries, explicit pagination, revision keys, caching, and suitable covering indexes. Inspect the query plan.
- **Measure before release.** Check representative and adversarial/worst-case rows read/written, requests, payload size, and execution count. Project daily cost as per-execution cost × cadence × active and idle/open clients, including retries and reconnects. Compare it with the shared account budget and leave substantial headroom.
- **Prove boundedness.** Add tests or instrumentation for query/request counts and stop conditions. After a first D1-backed launch or material query/cadence change, perform an early usage check before the ordinary monitoring interval and disable, revert, or patch an unexpectedly expensive path before it can exhaust shared capacity.
- Every implementation plan and review must state where computation runs, what data crosses the network, whether anything polls, the stop condition, query/index shape, expected worst-case cost, and why it stays bounded. Missing answers block release.

## Browser verification and install gate

- For browser screenshots and manual verification, open the app with `?skipInstall=1` (or `&skipInstall=1` when another query parameter is already present). This suppresses only the Add-to-Home-Screen/install interstitial and must never bypass auth or any other gate.
- When the normal install interstitial is enabled, it is mandatory: no X, Close, Cancel, Skip, backdrop click, Escape key, browser-back route, or persisted dismissal. The URL parameter is the only bypass.

## Maps

Use Google Maps Platform for maps, places, search, directions, and geocoding — never OpenStreetMap/Overpass, and never add OSM as a fallback. If Google Maps is unavailable, show a clear error instead. Keep browser-visible Maps JavaScript credentials separate from server-side Places/Geocoding credentials, with appropriate restrictions, and never expose their values.

## Icons

An icon/logo update must update EVERY icon surface in the same deploy: header/logo source, browser favicon, iOS `apple-touch-icon`, Android/PWA icons, manifest icons/name/theme, and every duplicate icon directory copied into the build. Search for icon refs before shipping, verify the live HTML/manifest/icon assets after deploy, and tell the owner iOS may need delete + re-add because home-screen icons cache hard.

## Central theme contract

`client/src/styles/theme.css` is the default brand-value surface for light and dark colors, type, radii, shadows, and motion. Selectable palettes belong in complete sheets under `client/src/styles/themes/`, must override the same semantic color tokens in both light and dark modes, and must be registered once in `client/src/theme-registry.ts`. Unknown ids fall back to the configured default. Apps may place the retained `ThemePicker` in their own settings or omit it; shared work must not force global theme chrome into clones. Keep semantic token names stable. Shared component appearance belongs in `client/src/styles/components.css`, browser/accessibility structure in `base.css`, and `index.css` remains the only stylesheet import. Do not scatter brand colors through TSX or recreate the old mixed `client/src/theme.css`.
