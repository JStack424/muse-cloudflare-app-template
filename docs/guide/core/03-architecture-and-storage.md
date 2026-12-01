# 3. Architecture and Storage

## Choose the smallest sufficient architecture

### Browser-local only

Use local browser state when data belongs to one device/browser and does not need server authority. Good for scorekeepers, drafts, calculators, and local-first utilities.

Advantages: low cost, offline-friendly, no database exposure. Tradeoff: clearing browser data or changing devices can lose state unless export/sync exists.

### Worker without durable storage

Use a Worker for protected transformations, API mediation, validation, or server-rendered responses that do not need persistent shared state.

### D1

Use D1 for structured relational state that must persist and be shared: users, rooms, records, ownership, histories, or queries across related data.

D1 is not automatically the best home for frequently recomputed display state. Fetch a bounded canonical dataset and perform deterministic grouping, filtering, scoring, and display derivation in the browser or host when safe.

### R2

Use R2 for blobs and large objects such as images, files, exports, and attachments. Store object metadata and authorization state separately. Never make private objects public merely to simplify delivery.

### Durable Objects

Use Durable Objects when a specific room, session, document, or coordinator needs single-instance ordering, strong coordination, transactional local state, or WebSockets. Shard by the natural coordination key. Do not route unrelated global traffic through one object.

### Queues

Use queues for deferred or retryable work that should not block an HTTP request. Make consumers idempotent because delivery can be retried.

## Keep authority in the right place

The server should remain authoritative for:

- authentication and authorization;
- secrets;
- protected writes;
- conflict resolution;
- validation of untrusted input;
- rate and size limits;
- irreversible state transitions.

The browser or game host is often the right place for:

- deterministic grouping and filtering;
- scoring from a bounded canonical dataset;
- duplicate detection;
- display derivation;
- sorting and pagination within a downloaded page;
- temporary UI state.

Client computation saves capacity only when the client is not being trusted to decide protected outcomes.

## Schema checks versus migrations

Use **schema check** for routine, idempotent steps such as `CREATE TABLE IF NOT EXISTS` or verifying that a known index exists.

Use **migration** when an actual database change may occur, such as:

- adding or renaming a column;
- changing constraints;
- creating a new index that affects writes;
- installing a trigger;
- backfilling or transforming data;
- moving data between tables.

Real migrations need ordering, backups/exports where appropriate, validation, and a recovery plan.

## Idempotency and retries

Every retryable protected write should have a stable operation ID and server-side deduplication. Generating an ID in the client is not enough; persist and enforce it through a unique constraint or equivalent durable record.

A robust flow:

1. Client creates an operation ID once.
2. Retries reuse the same ID.
3. Server validates identity and payload.
4. Server atomically inserts or claims the ID.
5. Duplicate IDs return the original result or a safe duplicate response.

For exact queue ownership, prefer an atomic update that returns the claimed records. Do not infer exact ownership from a broad affected-row counter when triggers or side effects may add writes.

## Offline outbox

For offline-capable writes:

- use durable browser storage such as IndexedDB;
- persist blobs, not only text metadata;
- record upload and submission checkpoints;
- show pending, retrying, failed, and complete states;
- allow safe edit/delete before submission;
- use stable operation IDs;
- cap queue size and payload size;
- migrate old outbox formats deliberately.

Do not silently drop failed submissions or retry forever.

## Data limits

Set hard limits close to the trust boundary:

- users or players per room;
- records per page;
- words/items per submission;
- rounds/history retained;
- file count and file size;
- JSON body size;
- query window;
- retries and job lifetime.

Validate again server-side even if the UI prevents larger input.

## Separate resources by blast radius

A shared D1 database can simplify tiny apps, but one expensive query may consume account-wide capacity. Separate accounts or resources when:

- production ownership differs;
- privacy boundaries differ;
- one app’s traffic should not affect another;
- independent billing and quota are important;
- an app has materially higher risk or public exposure.

Record why resources are shared or separated in the architecture decision log.
