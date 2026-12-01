# Optional: Feedback and Build Automation

Build a normal, testable, recoverable app before adding an in-app Muse feedback loop. Automation multiplies both good and bad operating habits.

## What this pattern is for

A mature loop can let an authenticated user:

1. submit feedback in the app;
2. see it enter a queue;
3. watch planning/build progress;
4. receive a tested deployment;
5. review history and recovery state.

It is not a beginner requirement and should not be copied as a monolith.

## Trust boundaries

Feedback text is untrusted input. It expresses intent, not authority to:

- expose credentials or private data;
- execute arbitrary shell commands;
- fetch arbitrary server URLs;
- change billing or account ownership;
- delete data;
- bypass authentication;
- perform unbounded or expensive work.

The automation acts only within the owner’s established policy and credentials.

## Separate stages

Use explicit states such as:

- Submitted
- Planning
- Plan ready
- Working
- Handoff/checkpoint
- Needs permission
- Held
- Completed
- Rejected
- Blocked

Avoid vague terminal labels like “done.” Completed should mean the agreed deployment and checks are live, not merely that code was written.

## One writer per repository

Never let a manual operator and an automated builder release simultaneously. Serialize repository writers and deployment ownership.

A builder should work in an isolated worktree or otherwise record exact ownership. The queue should know which request owns which checkpoint.

## Exact claim semantics

Claim work atomically and return the exact claimed IDs. Do not use an affected-row counter as proof when triggers or other writes can inflate it.

Keep:

- request IDs;
- owner/lease;
- source and target commits;
- worktree/path;
- heartbeat/evidence;
- status transitions;
- recovery checkpoint.

## Bounded leases and visible progress

A lease should expire or recover when there is no meaningful evidence, but age alone must not destroy work. Real evidence can include recent source changes, a relevant process, test/build logs, or an updated checkpoint.

Progress should say what actually happened: building, testing, deploying, live-checking, or blocked. Do not auto-touch logs merely to look alive.

## Permission-blocked lane

If one request needs a new permission:

1. stop retrying that step;
2. park only the affected request as Needs permission;
3. state the exact access or decision required;
4. continue independent work;
5. retry only with a bounded policy or after permission changes.

Never let one permission prompt wedge the whole queue.

## Cancellation

Cancellation applies only to the canceled request’s owned work. It may remove its isolated worktree or checkpoint only when ownership is exact and the work is safely discardable.

Never stash, reset, clean, or delete unrelated repository changes.

## Handoff/checkpoint lane

A builder nearing a runtime deadline should create a durable exact checkpoint before time runs out:

- committed source;
- test/build status;
- request ownership;
- remaining release steps;
- target branch/environment;
- validated worktree state.

Move the request to an explicit handoff state. A later worker validates the checkpoint before resuming. Do not rely on a process to describe its own termination after it has been killed.

## Event-driven invalidation

Prefer authenticated WebSocket/SSE invalidation or provider events. If status polling exists, poll only a small marker, visibility-gate it, prevent overlap, back off, bound lifetime, and stop at terminal state.

## Failure logging

Every provider/database/deployment failure should reach the operator-visible history with:

- timestamp;
- request IDs;
- failed stage;
- short reason;
- possible partial-success status;
- checkpoint or safe next action.

Keep secrets and raw private payloads out of logs.

## Release contract

Automated builders use the same canonical deployment path as humans. They do not hand-roll a shortcut. Completion requires the release’s defined tests, build, deploy, and live smoke checks.

## Fleet changes

For many apps:

1. write one reviewed shared specification;
2. discover the live target set from current configuration;
3. exclude retired and already-matching apps;
4. submit one ordinary request to each app’s own queue;
5. let normal per-app sequencing and recovery handle releases;
6. reconcile results without building a second orchestration path.

Keep app-specific adaptations explicit.

## Minimum before adopting this pattern

- clean repository and canonical deploy command;
- deterministic status model;
- exact ownership and cancellation semantics;
- isolated work/checkpoints;
- visible failures;
- bounded watcher cadence and retries;
- post-deploy smoke tests;
- retirement process;
- manual recovery runbook.
