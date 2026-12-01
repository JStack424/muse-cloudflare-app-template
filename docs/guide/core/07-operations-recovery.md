# 7. Operations and Recovery

## Recovery starts before failure

Keep these durable and credential-free:

- repository URL or local location;
- default branch;
- pinned tool versions;
- canonical deploy command;
- cloud resource names and purposes;
- secret names and secure-storage locations, not values;
- schema/migration inventory;
- deployment journal;
- live version-check method;
- rollback target and procedure;
- data export and restore procedure;
- background automation inventory;
- ownership/contact map.

Use `templates/operator-inventory.md`.

## Preserve evidence first

When something breaks:

1. stop additional writers or releases;
2. record observed time, scope, and symptoms;
3. identify the live version and source commit;
4. inspect logs, provider status, analytics, and recent changes;
5. preserve unexpected dirt and unknown work;
6. decide whether to roll forward, roll back, or hold.

Do not clean the repository or rerun a consequential action merely because the last command reported failure. Establish whether it already took effect.

## Serialize writers

Only one process should mutate a repository or production release at a time. Record ownership of in-flight work.

Never manually deploy while an automated builder, watcher, or another operator may still be writing. Use locks, worktrees, or explicit queue ownership, but keep recovery possible if the owner disappears.

## Exact checkpoints

A recoverable handoff should identify:

- work item or request IDs;
- owner;
- source commit;
- isolated worktree/path;
- intended target branch;
- test/build state;
- whether a deployment started;
- remaining steps;
- safe abandonment rule.

If the checkpoint cannot be validated, do not guess. Restart only work known to belong to that request and known safe to discard.

## Cancellation

Cancellation abandons only the exact request-owned unfinished work. It must not reset, stash, clean, or discard unrelated changes.

If ownership is missing or ambiguous, pause and preserve everything for human review.

## Recovery order

1. **Resume** a validated exact checkpoint.
2. **Roll forward** a small safe fix from a clean committed state.
3. **Roll back** to a known deployed version when compatibility permits.
4. **Restart** only request-owned isolated work that is proven safe to discard.
5. **Escalate** when data integrity, secret exposure, or ownership remains uncertain.

## Data recovery

For destructive migrations or high-value state:

- export before change;
- record table/object counts and checksums where useful;
- verify the export opens;
- keep restoration instructions;
- practice on a disposable copy;
- preserve old data until the new state is accepted.

A code rollback does not automatically undo a data transformation.

## Failure visibility

External failures should produce a visible concise record without secrets:

- operation;
- timestamp;
- affected environment;
- short provider/error category;
- whether the action may have partially succeeded;
- recovery checkpoint;
- next safe action.

Do not suppress errors with a blank fallback. If retrying, bound attempts and vary transport only according to an intentional documented policy.

## Retirement

Retiring an app should be explicit:

- freeze or remove writes;
- preserve read-only history if desired;
- disable feedback/build automation;
- remove it from generic fleet work;
- document current data retention;
- revoke unnecessary credentials;
- decide whether the public app remains;
- require an explicit named request to reactivate.

Retirement is not merely “we stopped thinking about it.”

## Clean-machine recovery drill

On a new machine, a competent operator should be able to:

1. obtain clean source;
2. install pinned tools;
3. connect secure credentials;
4. identify current production resources;
5. run tests/build without cloud changes;
6. identify the live version;
7. deploy to a non-production target;
8. run live smoke checks;
9. identify and execute a safe rollback.

If private filesystem paths or one person’s memory are required, the system is not yet portable.
