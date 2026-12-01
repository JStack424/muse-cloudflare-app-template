# Components — Registry
Shared building blocks, vendored copy-first from the canonical Standard Library.
Copy a component's source into your app and adapt it locally — do not depend on
this repo at runtime and do not expect updates to flow in automatically. Future
pulls of this repo get the latest vendored versions.

| Component | Version | What it is |
| --- | --- | --- |
| feedback-pipeline | 4.0.0 | End-to-end feedback contract: fail-closed auth, admin credential, CAS queue, bounded release |
| feedback-watcher | — | Hook script + builder prompt + stall-reclaim (the 60s watcher) |
| feedback-outbox | — | Failed submissions stash locally, auto-retry |
| auth-keys | — | Per-person passphrases + admin gating |
| deploy-pipeline | — | typecheck → test → build → deploy → smoke |
| history-summaries | — | Feedback history in bounded server-side pages |
| icon-kit | — | Every icon surface in one deploy |
| install-gate | 1.0.0 | Mandatory install interstitial + `?skipInstall=1` bypass |
| pull-refresh | — | Touch pull-to-refresh |
| service-worker | 1.0.0 | Offline cache / push |
| update-badge | — | “New version available” dot + reload |

See SYNCED-FROM.md for the canonical source commit and the sync rules.
