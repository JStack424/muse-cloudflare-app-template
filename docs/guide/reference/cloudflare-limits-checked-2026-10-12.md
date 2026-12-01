# Cloudflare Limits and Pricing Snapshot

**Checked:** 2026-10-12

This is an orientation snapshot, not a permanent contract. Verify current official documentation before acting.

## Workers Free orientation

Cloudflare documented:

- 100,000 requests per day;
- 10 ms CPU time per invocation;
- 128 MB memory;
- 50 subrequests per request.

See:

- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/platform/pricing/

## D1 Free orientation

Cloudflare documented:

- 5 million rows read per day;
- 100,000 rows written per day;
- 5 GB total storage;
- limits resetting at 00:00 UTC.

D1 charges/capacity are based on rows scanned/read, not only result rows. Indexes can reduce rows scanned when the query plan uses them.

See:

- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/d1/reference/faq/

## R2 Free monthly orientation

Cloudflare documented:

- 10 GB-month storage;
- 1 million Class A operations;
- 10 million Class B operations;
- no Internet egress charge.

See https://developers.cloudflare.com/r2/pricing/.

## Permissions

Cloudflare documents platform, product, and resource scopes with read-only, editor, and administrator roles. Prefer account-owned, least-privilege API tokens for automation.

See https://developers.cloudflare.com/workers/authorization/.

## Storage choices

Cloudflare’s guidance distinguishes KV, R2, D1, Durable Objects, Queues, and other products by workload. Choose based on authority, consistency, access pattern, object size, coordination, and lifecycle rather than familiarity.

See https://developers.cloudflare.com/workers/platform/storage-options/.

## Not captured as evergreen facts

This file intentionally does not freeze every product limit, price, regional rule, or feature flag. Durable Objects and other platform constraints evolve. Follow the official links when the exact current number affects architecture, cost, or release safety.
