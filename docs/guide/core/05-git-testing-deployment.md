# 5. Git, Testing, and Deployment

## Git from the first minute

Initialize Git before significant coding or provisioning. Commit in meaningful checkpoints, and always commit before:

- deployment;
- resource provisioning;
- a true schema/data migration;
- a major refactor;
- automation changes;
- destructive cleanup.

A clean commit is not ceremony. It is the precise recovery unit.

## Keep the release source unambiguous

The deploy path should establish:

- repository root;
- branch;
- commit hash;
- expected clean/dirty state;
- intended app and environment;
- production configuration source.

Do not let a deploy wrapper run `git add -A` blindly. That can sweep unrelated work, logs, generated files, or another person’s edits into a release. Better options:

1. Reject unexpected dirt and ask for an intentional commit.
2. Stage a reviewed explicit file list.
3. Build from a clean committed checkout or worktree.

Never rewrite or stage pre-existing operational logs as part of a source release.

## One canonical deploy route

Every repository should have one documented deploy command. It should perform the entire contract in order:

1. preflight checks;
2. dependency/tool version check;
3. typechecking/lint as applicable;
4. tests;
5. production build;
6. schema checks or approved migrations;
7. source/version stamping;
8. deployment;
9. live smoke and security checks;
10. release record and rollback target.

Routine direct `wrangler deploy` bypasses this contract and should not be the normal route.

## Pin dependency versions

Pin Wrangler and other deploy-critical tools. Commit the lockfile. Upgrade intentionally in a separate checkpoint with tests.

A template that says `"wrangler": "latest"` is convenient today and unreproducible tomorrow.

## Test layers

A useful suite includes:

- **unit tests:** pure logic, parsing, scoring, authorization helpers;
- **integration tests:** request handlers, storage adapters, durable state transitions;
- **capacity tests:** bounded query/request count and polling stop conditions;
- **build tests:** production asset generation;
- **security tests:** fail-closed configuration and forbidden actions;
- **live smoke tests:** deployed app identity, access behavior, and critical paths;
- **manual tests:** mobile, PWA, multi-device, visual, and real-world interaction.

Do not rely only on a large test count. Name the risk each test protects.

## Make capacity regressions testable

For hot paths, test or instrument:

- number of database statements;
- rows read/written where available;
- number and size of payloads;
- request cadence;
- overlap prevention;
- retry count;
- reconnect behavior;
- terminal-state stop;
- visibility gating;
- pagination/limit enforcement.

A query that returns ten rows can still scan thousands. Measure provider-reported work where possible.

## Schema changes

Before a true migration:

1. commit code and migration scripts;
2. export/backup the affected data when practical;
3. verify the export can be read;
4. estimate runtime and write amplification;
5. document forward and recovery steps;
6. apply to a non-production dataset first;
7. run validation queries;
8. deploy compatible application code in the correct order;
9. record the applied version.

Avoid bundling unrelated schema changes into a feature release.

## Deployment journal

Record separately from Git history:

- timestamp and environment;
- source commit;
- deployment/provider version ID;
- operator or automation identity;
- checks that passed;
- schema change version if any;
- known manual-verification gaps;
- rollback target;
- production capacity check status.

A source commit tells you what could be deployed, not what is live.

## Live verification

After deployment, verify:

- correct host and app identity;
- app version/source marker;
- expected status code and content type;
- asset and manifest availability;
- unauthenticated protected actions reject;
- valid authentication succeeds;
- server-derived identity;
- correct database/bucket/namespace binding;
- no install gate weakens authentication;
- expected errors are visible;
- first critical write/read path;
- post-launch analytics for D1-backed or materially changed hot paths.

## Rollback readiness

Before release, answer:

- What exact deployment or commit is the rollback target?
- Can the previous version read the current schema?
- Would rollback discard or misinterpret new writes?
- Is user data export/restoration needed?
- Who can execute rollback?
- What live checks prove recovery?

A code rollback may not reverse a data migration. Treat them separately.
