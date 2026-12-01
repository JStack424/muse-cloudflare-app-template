# Project and Release Checklists

## New-project intake

- [ ] Owner, operators, and collaborators are named.
- [ ] Public/private audience is defined.
- [ ] Sensitive data and protected actions are identified.
- [ ] Expected users, active time, and idle/open clients are estimated.
- [ ] Free-tier/cost constraints are stated.
- [ ] Smallest useful architecture is selected.
- [ ] Git initialized before significant work.
- [ ] Runtime, package manager, dependencies, and Wrangler are pinned.
- [ ] Credentials use secure storage and least privilege.
- [ ] Cloud resources are recipient-owned and freshly bound.
- [ ] Production auth fails closed.
- [ ] Identity is server-derived; authorization is separate.
- [ ] Payload, record, upload, retry, and lifetime limits are explicit.
- [ ] Canonical deploy command and rollback target exist.
- [ ] Operator inventory is complete without secret values.

## Hot-path capacity review

- [ ] Where computation runs is documented.
- [ ] Canonical data crossing the network is bounded.
- [ ] Polling is absent, or its necessity is justified.
- [ ] If polling exists: marker, cadence, visibility gate, no-overlap, backoff, lifetime, and stop condition are documented.
- [ ] Query uses bounded set-based reads.
- [ ] Supporting indexes exist and query plan is inspected.
- [ ] Representative rows read/written, requests, payload, and cadence are measured.
- [ ] Adversarial/worst-case cost is measured.
- [ ] Daily account-wide use including idle clients/retries is projected.
- [ ] Substantial headroom remains.
- [ ] Tests/instrumentation protect bounds and stop conditions.
- [ ] Early post-launch analytics check is scheduled in the release plan.

## Pre-release

- [ ] Correct repo, branch, and environment confirmed.
- [ ] Intended source committed.
- [ ] Unexpected dirt absent; operational logs not staged.
- [ ] No overlapping writer/builder/watcher.
- [ ] Secret and privacy scan passes.
- [ ] Typecheck/lint passes as applicable.
- [ ] Unit/integration/security/capacity tests pass.
- [ ] Production build succeeds.
- [ ] Schema checks are idempotent.
- [ ] Any real migration has export, validation, and recovery steps.
- [ ] Version/source marker is set.
- [ ] Rollback target is exact.
- [ ] PWA/icon change covers every surface.
- [ ] Release notes state manual-verification gaps.

## Deployment

- [ ] Canonical deployment command used.
- [ ] Provider accepted deployment and returned an identifiable version.
- [ ] Deployment journal updated.
- [ ] Root HTML and assets load.
- [ ] Correct app identity/version appears.
- [ ] Anonymous protected action is rejected.
- [ ] Valid auth works.
- [ ] Ordinary user cannot perform admin action.
- [ ] Correct storage bindings are observed.
- [ ] Critical read/write path passes.
- [ ] Errors are visible and contain no secrets.
- [ ] Mobile/PWA paths checked when relevant.

## Post-release

- [ ] Live-smoke state is recorded separately from deploy state.
- [ ] Required human/multi-device checks are completed or named as pending.
- [ ] Production analytics are checked after first D1 launch or material cadence/query change.
- [ ] Capacity is labeled verified only if metrics support it.
- [ ] Background automation is enabled only after ordinary app health is established.
- [ ] Rollback remains compatible with current schema/data.
- [ ] Temporary credentials, exports, and scratch files are removed securely.

## Share/package audit

- [ ] No credentials, private keys, cookies, sessions, or auth state.
- [ ] No private URLs, account/resource IDs, personal paths, or live app data.
- [ ] No `.wrangler`, `node_modules`, build cache, logs, database exports, or hook state.
- [ ] No unreviewed Git history.
- [ ] Placeholders are obvious.
- [ ] Relative links work after extraction.
- [ ] Official vendor facts are dated and linked.
- [ ] Copyrighted vendor documentation is summarized, not copied.
- [ ] Manifest and checksums match archive contents.
- [ ] Clean-room extraction works.
- [ ] Dry-run setup makes no cloud changes.
- [ ] `START-HERE.md` and `HANDOFF-TO-MUSE.txt` are prominent.
