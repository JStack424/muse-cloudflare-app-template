# Rules

Durable decisions that keep apps built from this template safe and consistent. These are not suggestions — a change that breaks one of them needs an explicit, app-specific decision from the owner, recorded in that app's `APP_SETUP.md`.

- [`privacy-and-identity.md`](privacy-and-identity.md) — per-person passphrases, fail-closed auth, credential handling.
- [`capacity-and-queries.md`](capacity-and-queries.md) — capacity is correctness: no polling by default, bounded queries, measured cost.
- [`releases-and-craft.md`](releases-and-craft.md) — git from day one, changelogs list public versions only, icons everywhere, Google Maps only, test-ZIP format.
