# Muse + Cloudflare Builder Playbook

A privacy-safe, reusable knowledge base for people using Muse to build and publish small applications on Cloudflare Workers.

The package focuses on the parts that are easy to underestimate:

- recipient-owned accounts and durable handoff;
- secure credentials and fail-closed authentication;
- choosing the smallest useful Cloudflare substrate;
- Git, reproducible builds, and exact rollback points;
- one canonical deployment contract;
- D1 query design and account-wide capacity safety;
- honest verification language;
- mobile/PWA/icon completeness;
- visible failures, bounded recovery, and preservation of ambiguous work;
- optional feedback automation after the app itself is healthy.

## Package map

- `START-HERE.md` — recipient setup and reading path
- `HANDOFF-TO-MUSE.txt` — plain-text instructions for another Muse
- `INDEX.md` — searchable topic and error map
- `ALL-IN-ONE.md` — consolidated version of the knowledge base
- `EMAIL-COVER.txt` — concise cover note for sending the package
- `core/` — first-app practices
- `advanced/` — optional automation patterns
- `runbooks/` — recovery instructions
- `checklists/` — project and release gates
- `templates/` — copyable starting points with placeholders
- `reference/` — glossary, official links, and dated limits
- `case-studies/` — anonymized failure analysis

## Evidence labels used throughout

- **Implemented** — code or configuration exists.
- **Locally tested** — local checks passed.
- **Built** — the production bundle was generated.
- **Deployed** — a provider accepted a release.
- **Live-smoked** — targeted checks passed against production.
- **Manually verified** — a human exercised the relevant path.
- **Capacity-verified** — production analytics showed the expected usage behavior.

These are not interchangeable.

## Maintenance

When the package is updated:

1. Re-check official Cloudflare docs.
2. Update the checked date in the limits reference.
3. Keep experience-derived recommendations clearly separate from platform facts.
4. Add concise changelog notes.
5. Re-run privacy, placeholder, link, manifest, and archive checks.
6. Rebuild `ALL-IN-ONE.md` and the ZIP.

Version: see `VERSION`.
