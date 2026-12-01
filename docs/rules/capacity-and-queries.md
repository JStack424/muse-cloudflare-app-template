# Capacity and queries

Capacity is a correctness requirement, not a post-launch optimization. One runaway path can exhaust an account-wide limit and take down unrelated apps.

## No polling by default

Prefer push, WebSockets/SSE, events, subscriptions, or explicit refresh. If polling is genuinely unavoidable, poll only a cheap revision/change marker; run only while the relevant view is visible and active; use backoff/jitter and a bounded lifetime; stop immediately at terminal/finalized state. Never repeatedly poll a full snapshot or any state that can no longer change.

## Client/host authority for deterministic read-side work

Download a bounded canonical dataset once, cache it locally, and do grouping, filtering, scoring, duplicate detection, display derivation, and other repeatable math in the browser or game host. Reuse that download for many local recomputations. Keep server authority for authentication, authorization, secrets, protected writes, conflict resolution, and validation of untrusted submissions.

## Design every hot query from its worst case

No N+1 reads, correlated per-row subqueries, repeated rescans, unbounded joins, or full-table scans on interactive paths. Use set-based bounded queries, explicit limits/pagination, revision keys, caching, and suitable covering indexes. Inspect the query plan instead of assuming an index will be used.

## Measure before release

Record representative and adversarial/worst-case rows read/written, requests, payload size, and execution count. Project daily cost as per-execution cost × cadence × active and idle/open clients, including retries and reconnects, then compare it with the account-wide budget and leave substantial headroom. "The dataset is small today" or an unmeasured estimate is not a release gate.

## Make capacity regressions testable

Add focused tests or instrumentation that prove bounded query/request counts and preserve stop conditions. For a first D1-backed launch or any material query/cadence change, perform an early post-launch usage check before the ordinary monitoring interval; disable, revert, or patch an unexpectedly expensive path before it can exhaust shared capacity.

## State the capacity design in every implementation plan and review

Name where computation runs, what data crosses the network, whether anything polls, the stop condition, query/index shape, expected worst-case cost, and why it stays bounded. If those answers are missing, the work is not ready to ship.
