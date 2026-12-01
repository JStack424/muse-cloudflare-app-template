# 1. Principles

## Own the production surface

The recipient or their organization should own the Cloudflare account, Worker, database, object storage, domains, billing, and recovery routes. A helpful builder can administer them, but the app should not become permanently dependent on someone else’s account or personal email.

For shared projects, define:

- account owner;
- day-to-day operator;
- who can deploy;
- who can read production data;
- who can create or delete resources;
- how access is revoked;
- where recovery instructions live.

## Start smaller than your ambition

Every product adds a new failure and billing surface. Begin with browser-local state and static assets when that is enough. Add a Worker for protected logic or server access. Add D1 for relational shared state. Add R2 for blobs. Add Durable Objects for coordinated real-time state. Add queues and automation only for a proven need.

“Available in the template” is not the same as “required by the app.”

## Read freely, write carefully

Inspection, searching, and local analysis are cheap to reverse. Cloud mutations, data changes, deployments, messages, and deletions are not. Before a consequential action, establish:

- exact account and destination;
- intended source version;
- affected data and resources;
- rollback or recovery route;
- expected capacity and cost impact.

## Preserve exact checkpoints

A trustworthy workflow can answer:

- What source commit is intended?
- What version is live?
- What changed since the last release?
- What is the rollback target?
- Is any unfinished work owned by another process?

Do not reset, clean, stash, or overwrite work because it looks stale. If ownership is unknown, preserve it and stop.

## Separate universal guidance from local machinery

A healthy starter contains small, inspectable components with documented behavior and intentional customization points. It should not depend on hidden folders, personal hook definitions, local chat IDs, private domains, or a specific operator’s filesystem.

Copy-first components are often easier to understand and transfer than a hidden shared framework. If you do use a shared package, pin its version and document what breaks if it disappears.

## Make failures visible

Errors must appear where an operator will look. A failed status update, provider timeout, schema check, build, deployment, or live smoke test should produce:

- a concise user-facing failure;
- enough local diagnostic context to continue;
- no leaked credentials or private data;
- a recoverable checkpoint;
- a clear next step.

Silently swallowing failures turns a small outage into a mystery.

## Use honest lifecycle language

Use precise claims:

- **Implemented:** the code exists.
- **Locally tested:** local checks passed.
- **Built:** the production bundle was generated.
- **Deployed:** Cloudflare accepted a release.
- **Live-smoked:** targeted production checks passed.
- **Manually verified:** a human exercised the relevant path.
- **Capacity-verified:** production metrics confirmed expected usage.

A deploy passing does not prove capacity improved. An HTTP 200 does not prove authentication works. A commit does not prove it is live.

## Treat capacity as correctness

A single inefficient path can exhaust an account-wide allowance and break unrelated apps. Capacity is therefore a release gate, alongside security and correctness.

Every implementation plan should say:

- where computation runs;
- what data crosses the network;
- whether anything polls;
- the stop condition;
- the query and index shape;
- representative and adversarial cost;
- projected daily/account-wide impact;
- post-launch verification plan.

## Design for the app under abuse

Public and server work must be bounded, rate-limited, size-limited, isolated, and affordable when a client misbehaves. Honest-use assumptions are not controls.

Set limits for payloads, files, users, rooms, words, rows, pages, history, retries, reconnects, and job lifetimes. Validate protected writes server-side.

## Prefer recovery over cleverness

The best system is not the one with the most automation. It is the one another competent person can understand, resume, verify, and roll back from a clean machine.
