# Glossary

**Authorization** — The decision that an authenticated identity may perform a specific action on a specific resource.

**Authentication** — Establishing identity from validated server-side evidence.

**Bounded work** — Work with explicit limits on inputs, rows, pages, files, retries, fan-out, time, or cost.

**Canonical deploy route** — The one documented command or workflow that checks, builds, deploys, live-smokes, and records a release.

**Capacity-verified** — Production analytics confirmed the expected usage behavior after deployment.

**Checkpoint** — An exact recoverable state identifying source, ownership, tests, target, and remaining work.

**Correlated subquery** — A nested query evaluated in relation to each outer row; it can create unexpectedly high scanned-row cost.

**D1** — Cloudflare’s serverless SQL database product.

**Dirty tree** — A Git working directory with uncommitted changes.

**Durable Object** — A Cloudflare construct providing single-instance coordination and storage for a named object, often used for rooms, sessions, or WebSockets.

**Fail closed** — Deny access when security configuration or validation is missing or fails.

**Idempotency key** — A stable operation identifier used to make retries produce at most one durable effect.

**Live smoke test** — A targeted check against production after deployment.

**Migration** — A real schema or data change, such as adding a column/index or transforming records.

**N+1 query** — One query to list records followed by another query for each record.

**Operation ownership** — Durable evidence connecting unfinished work to the request/process allowed to mutate or abandon it.

**R2** — Cloudflare object storage for blobs and files.

**Revision marker** — A tiny value that changes when canonical state changes, allowing cheap invalidation without repeatedly fetching a full snapshot.

**Rows read/scanned** — Provider-reported database work; may be much larger than rows returned.

**Schema check** — A routine, usually idempotent step that verifies or safely creates expected schema objects without transforming existing data.

**Server-derived identity** — Identity obtained from a validated session/token on the server, not from a display name or request body.

**Set-based query** — A bounded SQL operation that retrieves or transforms a group of records in one planned operation rather than per-row loops.

**Shared-table prefix** — A naming convention that organizes records from multiple apps in one database; it is not a security boundary.

**Terminal state** — A state that can no longer change in the relevant workflow; polling must stop.

**Visibility gating** — Running refresh work only while the relevant page/view is active and visible.

**Worker** — Cloudflare’s serverless execution environment.

**Wrangler** — Cloudflare’s command-line development and deployment tool.
