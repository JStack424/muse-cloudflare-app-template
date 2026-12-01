# 6. Capacity and Cost

Capacity is a correctness property. A path that works for one person but exhausts shared limits under normal idle use is broken.

## No polling by default

Prefer:

- WebSockets or Server-Sent Events;
- provider events or subscriptions;
- push notifications;
- explicit refresh;
- one-time fetch plus local deterministic computation.

If polling is unavoidable, document all seven parts:

1. Why events or explicit refresh do not fit.
2. A cheap revision/change marker.
3. Cadence.
4. Visibility/active-view gate.
5. No-overlap rule.
6. Backoff, jitter, and bounded lifetime.
7. Immediate stop at terminal/finalized state.

Never poll a full snapshot repeatedly. Never continue polling immutable or finalized state.

## Revision-marker pattern

A good client flow:

1. Fetch the canonical bounded snapshot once.
2. Poll only a tiny revision value while the relevant view is visible.
3. If the revision changes, fetch the canonical snapshot once.
4. Prevent overlapping requests.
5. Back off after errors or quiet periods.
6. Stop after the view is hidden, the state finalizes, or the lifetime expires.

A revision endpoint must itself be cheap and indexed.

## Design queries from the worst case

Avoid:

- N+1 reads;
- correlated per-row subqueries;
- repeated rescans;
- unbounded joins;
- interactive full-table scans;
- per-item existence/count checks inside a loop;
- client-controlled unlimited pages.

Prefer:

- bounded set-based reads;
- explicit limits and pagination;
- indexed equality/range predicates;
- covering indexes for hot queries where appropriate;
- precomputed or locally computed deterministic display state;
- query-plan inspection;
- a canonical snapshot instead of many tiny reads.

## Measure rows scanned, not only rows returned

D1 billing/capacity counts rows scanned/read, not merely result rows. An index can dramatically reduce work, but only if the plan uses it.

For each hot query, record:

- representative parameters;
- adversarial/worst-case parameters;
- query plan;
- rows read and rows written;
- result count;
- payload size;
- latency;
- frequency per active and idle/open client.

## Project daily account-wide use

A simple model:

```text
daily work = per-execution cost
           × executions per minute
           × active minutes per user
           × users
           + idle/open-client traffic
           + retries/reconnects
           + background/automation work
```

Model representative and worst-case scenarios. Leave substantial headroom for growth, debugging, spikes, and unrelated apps sharing the account.

## Keep deterministic read-side math local

If a bounded dataset can be fetched once, do grouping, filtering, scoring, duplicate detection, and display derivation in the browser or authoritative game host. This avoids repeated server queries without trusting the client for protected writes.

Server-side validation must still reject impossible or unauthorized mutations.

## Bound everything

Examples:

- maximum players per room;
- maximum words/items per round;
- maximum rounds retained;
- maximum upload size and count;
- maximum rows/page and pages/request;
- maximum retry attempts;
- maximum polling lifetime;
- maximum concurrent requests per client;
- maximum fan-out or recipients.

Hard server limits matter more than UI guidance.

## Post-launch verification

After the first D1-backed launch or a material query/cadence change:

1. record the release time and expected traffic;
2. inspect provider analytics early;
3. compare rows read/written, requests, CPU, and errors to the forecast;
4. identify the top operations where available;
5. disable, revert, or patch an unexpectedly expensive path before it threatens shared capacity;
6. label the result honestly.

Passing tests and deploying an optimization do **not** make it capacity-verified. Production analytics do.

## Official limit snapshot

See `../reference/cloudflare-limits-checked-2026-10-12.md`. Re-check official docs before making a current plan; limits, pricing, and included allowances can change.

## Capacity review template

Use `../templates/capacity-plan.md` for each hot path or recurring job.
