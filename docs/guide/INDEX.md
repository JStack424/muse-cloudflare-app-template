# Index

Use this file as the package’s search map.

## By task

| I want to… | Read |
|---|---|
| Set up from a clean machine | `START-HERE.md`, `core/02-clean-machine-setup.md` |
| Decide what Cloudflare products I need | `core/03-architecture-and-storage.md` |
| Configure account ownership and credentials | `core/02-clean-machine-setup.md`, `core/04-security-and-auth.md` |
| Add login or authorization | `core/04-security-and-auth.md` |
| Create a safe Git/deploy workflow | `core/05-git-testing-deployment.md` |
| Review D1 queries or polling | `core/06-capacity-and-cost.md` |
| Prepare a release | `checklists/project-and-release.md` |
| Recover a failed deployment | `runbooks/incident-and-recovery.md` |
| Roll back safely | `core/07-operations-recovery.md`, `runbooks/incident-and-recovery.md` |
| Make icons/PWA/mobile behavior complete | `core/08-mobile-pwa-icons.md` |
| Add in-app feedback automation | `advanced/feedback-automation.md` |
| Understand a term | `reference/glossary.md` |
| Check current free-tier orientation | `reference/cloudflare-limits-checked-2026-10-12.md` |
| See why polling and query shape matter | `case-studies/word-game-d1-row-read-incident.md` |
| Hand the project to another operator | `templates/operator-inventory.md` |

## By symptom or error

| Symptom | Likely area | First check |
|---|---|---|
| Production works without valid credentials | Fail-open auth | `core/04-security-and-auth.md` |
| User can change another user by editing a name | Client-trusted identity | `core/04-security-and-auth.md` |
| D1 daily row reads suddenly exhausted | Polling, scans, correlated queries | `core/06-capacity-and-cost.md` and case study |
| Query returns few rows but bills many reads | Missing/unused index or scan | Query plan and `rows_read` metadata |
| Finalized screen still generates traffic | Poll stop condition missing | `core/06-capacity-and-cost.md` |
| Two deployments include unexpected changes | Dirty tree or overlapping writers | `core/05-git-testing-deployment.md` |
| A deploy says success but old UI remains | Wrong version, caching, or incomplete live checks | deployment journal and live version marker |
| Mobile home-screen icon is stale | Platform icon cache | `core/08-mobile-pwa-icons.md` |
| Favicon changed but iOS/Android icon did not | Incomplete icon surface update | `core/08-mobile-pwa-icons.md` |
| A retry performs the write twice | Missing idempotency/deduplication | `core/03-architecture-and-storage.md` |
| Queue work looks abandoned | Lost ownership/checkpoint | `advanced/feedback-automation.md` |
| Recovery would require resetting unknown edits | Ambiguous ownership | Preserve and stop; see runbook |
| Cloudflare limit or price seems different | Dated vendor facts | Official links and current docs |

## Key principles

Search terms: `fail closed`, `server-derived identity`, `least privilege`, `canonical deploy`, `dirty tree`, `exact checkpoint`, `schema check`, `migration`, `rows_read`, `revision marker`, `visibility gating`, `backoff`, `bounded lifetime`, `terminal state`, `set-based query`, `query plan`, `capacity verified`, `idempotency`, `worktree`, `rollback`, `PWA icons`, `manual verification`, `retirement`.
