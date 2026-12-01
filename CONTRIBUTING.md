# Contributing

## What this repo is

A public snapshot of a working app system: a blank Cloudflare app template, an automated in-app feedback loop, a vendored shared component library, and the playbook. It is published as squashed snapshots, not a live development history — the working repo behind it stays private.

## How to contribute

- **Bug reports and fixes:** open an issue with the failing command, the expected result, and the actual result (including the relevant log lines). For a fix, keep it minimal and keep the test suite green (`bun test` in the repo root).
- **New components:** follow the copy-first philosophy in `AGENTS.md` — extract a small understandable unit with a live example, a concise explanation, a copy/paste snippet, **Keep standard** / **Customize here** notes, accessibility/mobile/dark-mode/data-contract considerations, and focused tests. A component needs a README and, when it has a meaningful version, a `VERSION` file.
- **Docs:** the guide lives in `docs/guide/`; the rules in `docs/rules/`. Keep universal guidance in the guide's `core/`, optional infrastructure in `advanced/`, operational response in `runbooks/`, and dated vendor facts in `reference/`.

## What not to send

- No secrets, tokens, passphrases, account IDs, or personal identifiers — in code, tests, docs, or commit messages. The repo ships with placeholders (`REPLACE_ME`, `<your-subdomain>`, `owner`) where a real value belongs.
- No changes that weaken a test to get green. Fix the underlying cause; if a test asserts launcher-only behavior, mark it launcher-only or split the shared assertions out (see `AGENTS.md`).
- No polling by default, no unbounded queries, no OSM fallback for maps — see `docs/rules/`.

## Release notes

- Changelogs list public versions only. A public snapshot's entry summarizes the whole public delta; local test candidates never get entries.
- Component syncs are recorded in `components/SYNCED-FROM.md` and `CHANGELOG.md`. The sync script (`scripts/sync-from-standard-library.sh`) runs only when assembling a public push and never pushes by itself.
