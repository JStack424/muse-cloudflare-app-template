# Case Study: D1 Row-Read Exhaustion in a Word Game

**Historical incident window:** 2026-10-11 to 2026-10-12

This anonymized case shows how a reasonable-looking real-time review screen exhausted a shared D1 free-tier allowance.

## Observed impact

After the daily reset window, analytics showed:

- 6,477,144 total rows read;
- 5,911,822 rows, or 91.3%, attributed to one former review/finalized snapshot query;
- approximately 1,925 executions;
- roughly 3,071 rows read per execution on average;
- the allowance crossed during a five-minute window late that evening.

These are historical measurements, not platform guarantees.

## Failure shape

Three factors multiplied:

1. The snapshot query used correlated per-word duplicate/vote subqueries.
2. The review UI polled the full snapshot every 2.5 seconds.
3. Polling continued after the state was finalized and could no longer change.

The app’s dataset looked small to a human, but provider-billed rows read were large. Return size did not reveal query cost.

## Repair

The repair changed both query shape and cadence:

- replaced correlated per-row work with bounded indexed set-based reads;
- moved deterministic scoring to the Worker after one canonical fetch;
- added hard limits for players, words, and rounds;
- polled only a cheap revision marker;
- ran polling only while the review view was visible and active;
- prevented overlapping requests;
- used backoff and a 30-minute maximum lifetime;
- stopped polling entirely for finalized state.

## Verification state

The code, tests, build, deployment, and targeted live smoke checks passed. Production D1 analytics were intentionally not queried during the immediate release window, so the capacity improvement remained **unverified** at that point.

This distinction matters: deploying a plausible optimization is not the same as observing the expected production reduction.

## Reusable lessons

- Treat polling cadence and query cost as one combined system.
- Measure rows scanned/read, not only returned records.
- A terminal state must be a hard stop.
- Deterministic display math often belongs in the browser or host after a bounded canonical fetch.
- Hard limits make worst-case cost testable.
- Every material query/cadence change needs an early production analytics check.
- One app’s hot path can consume account-wide capacity and affect unrelated apps.

## Capacity review questions

Before shipping a similar feature, answer:

- Can events or explicit refresh replace polling?
- Can a revision marker replace a full snapshot?
- Does every query have explicit bounds and supporting indexes?
- Is there per-row nested database work?
- What happens when the view is hidden?
- What happens after finalization?
- What is the projected daily cost including idle/open clients?
- What production metric will prove the repair worked?
