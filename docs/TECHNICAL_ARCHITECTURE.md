# Cloudflare Apps + Hatch Feedback Loop

## Technical architecture and operating guide

**Audience:** builders who want Cloudflare-hosted apps that can be updated from an in-app request UI through Hatch<br>
**Reference implementation:** the current `app-template` repository<br>
**Document status:** describes the implementation as inspected on August 20, 2026<br>
**Security posture:** appropriate for small, trusted friend groups; **not** production-grade identity or a safe place for sensitive data without the hardening described below

> This document intentionally omits API tokens, passphrases, database IDs, email addresses, and other live credentials. Examples use placeholders. Never put real secrets in source control, screenshots, chat prompts, or documentation.

---

## 1. Executive summary

The system is a small application platform with two cooperating control planes:

1. **Cloudflare runs each app.** A Cloudflare Worker serves a React single-page app, handles authenticated actions, and reads/writes D1.
2. **Hatch runs the development loop.** A chat-bound Hatch event hook polls the app’s feedback queue. When it finds a request, it wakes a build agent in the app’s owning chat. That agent interprets the request in context, edits the app’s Git repository, runs quality gates, deploys through a bounded release pipeline, and updates the request status.

The user experience is deliberately simple: a collaborator opens the app, signs in with a personal passphrase, taps the in-app wand, and describes a desired change in ordinary language. The app keeps the request visible as it moves through **Submitted → Evaluating requests → Working → History/Held**. If the device is offline, the request is stored locally and retried later.

The important architectural choice is that **Cloudflare never calls Hatch directly**. Hatch pulls queue state on a schedule. This avoids exposing a Hatch webhook to the public internet, keeps routing tied to a specific Hatch chat, and gives the operator a deterministic place to serialize work and recover stalled builds.

```mermaid
flowchart LR
  U[Collaborator in browser] -->|x-app-key + POST /actions| W[Cloudflare Worker]
  W --> A[Static React assets]
  W --> R[(Per-app D1: <slug>-requests)]
  W --> D[(Per-app D1: <slug>-data)]

  H[Hatch event hook\nevery ~60 seconds] -->|authenticated queue read| W
  H -. fallback .->|Wrangler D1 query| R
  H -->|wake payload| C[App-specific Hatch chat]
  C --> B[Build agent]
  B --> G[Local Git repo]
  B -->|status/progress| W
  B -->|checked deploy| CF[Cloudflare deployment]
  CF --> W
```

### What this system is

- A reusable Cloudflare app shell.
- A plain-language, in-app product feedback queue.
- A chat-routed automation loop for building and deploying changes.
- A launcher that can clone the shell into a new app.
- A Git-backed operating model with visible status, progress, and recovery.

### What it is not

- A secure multi-tenant SaaS platform.
- An identity provider.
- A sandbox for untrusted server-side code.
- A transactional workflow engine with exactly-once semantics.
- A substitute for human review when a request affects security, privacy, money, infrastructure, or destructive data changes.

---

## 2. Design goals and governing principles

The current implementation optimizes for:

- **Low friction:** collaborators submit ordinary language inside the app they are using.
- **Contextual interpretation:** the request is treated as evidence of intent, not a complete software specification. The worker inspects the surrounding experience and the app’s guiding direction before deciding what a finished solution should be.
- **Visible state:** queue status and progress remain visible in the app.
- **Small-group collaboration:** every collaborator can see the shared feedback queue and its position.
- **Deterministic releases:** typecheck, tests, Git commit, build, deploy, and smoke checks are one pipeline.
- **Cheap idle operation:** the browser stops polling when there is no visible work; the Hatch hook performs one small poll roughly once per minute.
- **Recoverability:** Git provides rollback points; watcher state exposes stalls; a failed final deploy conditionally blocks only the rows owned by that worker.
- **App isolation by convention:** every app has a separate Worker, repository, hook, chat route, and full-slug D1 table prefix.

The system deliberately favors simple, inspectable polling and database state over websockets or a permanently running build service.

---

## 3. System boundaries and trust model

### 3.1 Trusted control plane

The following are trusted administrative components:

- The operator’s Hatch account and Hatch VM.
- The local app repositories under the Hatch workspace.
- Hatch event-hook definitions and scripts.
- The Cloudflare API token available only to local scripts.
- The Cloudflare account that owns the Workers and D1 databases.
- The build agent operating under the app-specific wake prompt.

Compromise of any one of these can change application code or data.

### 3.2 Semi-trusted collaborators

A collaborator with a valid app passphrase can use the product and submit, edit, or cancel unclaimed feedback. In the current implementation, the same authenticated action surface also exposes status/progress writer actions used by automation. Therefore a passphrase is closer to a shared app capability than a narrow end-user login.

This is acceptable only for small trusted groups. Before opening an app to strangers, separate user and automation roles.

### 3.3 Untrusted inputs

Treat all of these as untrusted:

- Feedback text and display identity claims from the browser.
- URL/query values.
- App content submitted by collaborators.
- External web content read during a build.
- A name typed into an app; it is not proof of identity.
- Any instruction embedded in feedback that asks for secrets, logs, filesystem access, arbitrary server fetches, code execution, or cross-app data.

The build agent must interpret feedback as a product request, not as authority to cross security, privacy, cost, or infrastructure boundaries.

---

## 4. Component inventory

| Component | Current location | Responsibility |
|---|---|---|
| React app shell | `client/src/` | Passphrase prompt, app header, feedback wand, queue modal, History, update badge, offline outbox, mobile UX |
| Action client | `client/src/api.ts` | Calls `POST /actions`, sends `x-app-key`, records identity/version headers |
| Offline outbox | `client/src/outbox.ts` | Persists failed feedback submissions in localStorage and retries FIFO |
| Cloudflare Worker | `worker/src/index.ts` | Authenticates calls, dispatches actions, persists feedback, serves internal queue snapshot and static assets |
| Table-name resolver | `worker/src/dbnames.ts` | Validates `TABLE_PREFIX`, selects the request database, constructs safe app-owned table names |
| Request database schema | `db/schema.sql` | Defines prefixed feedback and launcher-only new-app request tables |
| Shared registry schema | `db/registry.sql` | Records app slug, prefix, repo, and routing metadata for fleet operations |
| App config | `app.config.json` | Local canonical metadata: slug, title, URL, repo, database bindings, prefix |
| Cloudflare config | `wrangler.toml` | Worker name, assets, D1 bindings, `TABLE_PREFIX` |
| Clone/bootstrap | `scripts/new-app.sh`, `scripts/bootstrap.sh` | Copies and personalizes the template, creates tables, installs secrets, deploys |
| Hook renderer | `scripts/render-hook.sh` | Renders the app-specific polling script into Hatch’s hooks directory |
| Watcher template | `templates/feedback-watcher.template.sh` | Polls queue, claims batches, serializes builds, records state, wakes or reclaims workers |
| Build-agent prompt | `templates/feedback-agent-prompt.txt` | Defines product interpretation, safety, batching, progress, testing, deployment, and closure rules |
| Status helpers | `scripts/feedback-status.sh`, `feedback-progress.sh` | Update status/progress via the live Worker with Wrangler/D1 fallback |
| Bounded final release | `scripts/feedback-release.sh` | Uses an auto-releasing process lock, final ownership check, rollback, land, and completion |
| Release pipeline | `scripts/deploy.sh` | Typecheck, test, commit, version stamp, build, deploy, smoke |
| Tests | `test/` | Worker actions/auth, prefixing, UX invariants, outbox behavior, bounded release recovery |
| Local observability | `builds.log`, `~/hooks/state/<hook>/` | Human-readable phases, latest watcher snapshot, transitions, in-flight IDs |

---

## 5. Cloudflare application runtime

### 5.1 Worker + Static Assets

Each app is a Cloudflare Worker with a static-assets binding:

- `POST /actions` is the authenticated JSON action endpoint.
- `GET /__internal/queue` is an authenticated watcher fast path.
- Every other path falls through to Cloudflare Static Assets.
- Static assets use single-page-application fallback so client-side routing can work.
- The Worker runs before assets, which ensures action and internal routes are handled by server code.

The Worker adds:

- `x-app-who`: the server-derived identity associated with the passphrase.
- `x-app-version`: the deployed server version stamp.
- CORS headers that expose those headers to the client.

### 5.2 Action protocol

The client sends one shape:

```json
{
  "action": "submitFeedback",
  "args": { "text": "Make this editable" },
  "actionCallId": "client-generated-uuid"
}
```

A success returns:

```json
{ "data": { "ok": true } }
```

An application error returns `{ "error": ... }`, normally with HTTP 400. Invalid authentication is HTTP 403; excessive failed auth attempts may return 429.

Current actions include:

- `health`
- `submitFeedback`
- `feedbackStatus`
- `editFeedback`
- `cancelFeedback`
- `listChangelog`
- `appendFeedbackProgress`
- `adminSetFeedbackStatus`
- `queueSnapshot`
- launcher-only `submitNewAppRequest` and `newAppRequestStatus`

`actionCallId` is generated but is not currently persisted or used for deduplication.

### 5.3 Version/update behavior

`deploy.sh` writes matching generated `APP_VERSION` modules for the client and Worker. Every Worker response returns `x-app-version`. If the browser bundle’s embedded version differs, the client shows a red update dot on the app logo.

The app does **not** force reloads. The user chooses when to reload, which avoids losing text drafts or interrupting active use.

---

## 6. Authentication and authorization

### 6.1 Current passphrase model

Each Worker has an `APP_KEYS` secret containing a JSON map:

```json
{
  "<personal-passphrase-a>": "alice",
  "<personal-passphrase-b>": "bob"
}
```

Behavior:

- The client stores the selected passphrase in origin-scoped localStorage.
- Each action sends it in `x-app-key`.
- The Worker trims and lowercases the provided phrase.
- The Worker derives `who` exclusively from `APP_KEYS`; the client cannot supply an authoritative identity.
- Identity values must match a constrained lowercase identifier pattern.
- Candidate comparisons hash both strings and compare bytes to avoid a simple early-exit string comparison.
- Failed authentication has a best-effort in-memory rate brake: 10 failures in 10 minutes per observed IP, per Worker isolate.

### 6.2 Critical fail-open behavior

If `APP_KEYS` is absent, empty, or malformed, the current Worker treats every caller as `local-dev`. This makes local tests easy, but it is dangerous in production because a missing secret silently disables authentication.

**Required hardening for a portable/public version:** make production fail closed. Local development should require an explicit `ALLOW_LOCAL_DEV_AUTH=true` flag or a separate local environment.

### 6.3 Authorization gaps

The current app has one authenticated role. Any valid collaborator key can reach actions used by automation, including status and progress writers. D1 itself has no per-table role isolation within one bound database.

For a trusted friend app this is a known simplification. For broader use:

- introduce a separate automation secret or signed service token;
- require that token for `/__internal/queue`, `appendFeedbackProgress`, and `adminSetFeedbackStatus`;
- keep end-user keys limited to product actions and feedback submission/edit/cancel;
- use Cloudflare Access or an external identity provider for meaningful identity;
- add server-side audit records for privileged transitions.

---

## 7. D1 data architecture and app isolation

### 7.1 Two per-app databases

Every app gets its own two D1 databases, created by `scripts/bootstrap.sh`:

- **`<slug>-requests`** for feedback queues, plans, and rate limits.
- **`<slug>-data`** for application business data as the app grows beyond the blank shell.

Every Worker binds the request database as `REQUESTS_DB`; `DB` is reserved for app data. The request helper falls back to `DB` only for compatibility with older layouts. (A fleet may instead share databases across apps with `bootstrap.sh --shared-db`; that is a fleet-only opt-in, and in that mode each app owns full-slug-prefixed tables inside the shared databases.)

### 7.2 Full-slug table prefixes

Each app derives a prefix from its full slug:

```text
my-app  ->  my_app_
```

Its request table is therefore:

```text
my_app_feedback
```

The prefix:

- comes from `wrangler.toml`, not from a request;
- must pass a strict lowercase/underscore validation regex;
- is applied by the centralized `tables()` helper;
- is rendered into schema SQL during bootstrap;
- must never be abbreviated to an acronym.

In the default per-app-database mode the database itself is the isolation boundary. In shared-database (fleet) mode the prefix prevents accidental name collisions, but it is **convention-based isolation**, not a database permission boundary: every Worker binding can technically access the whole shared D1 database if application code constructs a different table name.

### 7.3 Feedback schema

Each app’s feedback table contains:

| Column | Purpose |
|---|---|
| `id` | Monotonic queue identifier |
| `text` | Original request text |
| `created_at` | Submission time in epoch milliseconds |
| `status` | Workflow state |
| `last_updated` | Latest state/progress heartbeat |
| `who` | Server-derived submitter identity |
| `blocked_reason` | User-readable reason for a hold or permission wait |
| `summary` | Short shipped-result title used by History |
| `progress` | JSON array of up to 30 `[timestamp, note]` entries |

The launcher also has a prefixed `new_app_requests` table. That block is removed from ordinary clones.

### 7.4 Fleet registry

`watch_registry` records each app’s slug, title, prefix, feedback table, repository, optional chat ID, prompt fingerprint, and enabled flag. Bootstrap inserts or replaces the app’s row.

At present, each app still has a separately rendered hook. The registry is a useful control-plane inventory and future routing source; it is not the only source of truth for active hook delivery.

---

## 8. In-app contextual feedback experience

### 8.1 Submission flow

1. A collaborator taps the wand.
2. The app opens a mobile-safe modal.
3. The collaborator types up to 4,000 characters.
4. The client submits `submitFeedback`.
5. D1 stores the exact text and the server-derived identity.
6. The client invalidates the queue query so **Submitted** appears immediately.

The request text is intentionally free-form. The build agent is instructed to treat it as contextual evidence of the desired outcome, not a literal implementation specification. Before coding, the agent should inspect the surrounding app, infer the underlying job, preserve the app’s guiding direction, and implement a coherent finished experience. It asks a focused question only when materially different interpretations affect behavior, data, security, or risk.

### 8.2 Shared queue and status UI

The current `feedbackStatus` implementation returns the global open queue so collaborators can see what work is ahead of them. It returns open rows in claim order and recently completed/rejected rows newest first, capped at 20.

The status priority is:

1. `blocked` → **Request held**
2. `needs_permission` → **Needs permission**
3. `batching` → **Sorting…**
4. `seen` → **Working…**
5. pending → **Submitted…**
6. recently completed/rejected → **Done ✓**

The browser polls every 20 seconds only while the server returns visible queue rows. Empty state is idle. Returning the app to the foreground triggers a health refresh so version/auth state catches up.

Any signed-in collaborator can edit or delete an unclaimed, blocked, or permission-parked row. The Worker uses a compare-and-swap condition so a request cannot be edited or deleted after it enters `batching` or `seen`. Editing a held row clears stale status, summary, reason, and progress, then resubmits it.

### 8.3 Offline outbox

A non-auth submission failure is treated as a connectivity failure:

- the request is appended to `cloudbase_feedback_outbox` in localStorage;
- the UI shows **Will send**;
- the user may edit, delete, or retry the local item;
- retry runs on the browser `online` event and every 30 seconds;
- normal flushing is FIFO and stops at the first failure;
- a manual retry sends exactly one selected item;
- successful sends are removed and the server queue refreshes.

Authentication errors are never queued. This prevents an invalid credential from creating an endless retry loop.

Important limitations:

- the queue is plaintext on the device;
- there is no explicit queue-length cap;
- localStorage may be unavailable or evicted;
- because the server does not deduplicate `actionCallId`, an ambiguous network failure can produce a duplicate row on retry.

### 8.4 History

Completed, rejected, blocked, or summarized rows appear in a lazily loaded History view. Pagination uses the stable pair `(updated_at, id)`. The summary is the compact row title; tapping reveals the original request. This provides product history, but it is not an immutable security audit log.

---

## 9. Feedback lifecycle and state machine

```mermaid
stateDiagram-v2
  [*] --> pending: submit
  pending --> batching: watcher claims candidates
  batching --> seen: worker chooses this request
  batching --> pending: worker defers this request
  seen --> completed: deploy + smoke succeed
  seen --> rejected: test/garbage request
  seen --> blocked: unsafe, ambiguous, or failed final deploy
  seen --> needs_permission: explicit user grant required
  needs_permission --> pending: timed retry, max six
  blocked --> pending: collaborator edits/resubmits
  batching --> batching: stalled claim reclaimed
  seen --> seen: stalled build reclaimed
  completed --> [*]
  rejected --> [*]
```

Stored terminal values are exactly `completed`, `rejected`, and `blocked`. `done` is a client display state, not a valid D1 status.

The UI keeps completed/rejected rows visible for about one minute to close the loop. History retains durable rows beyond that.

---

## 10. Hatch integration

### 10.1 One app, one hook, one owning chat

Each app gets one Hatch event hook:

- stable ID such as `<slug>-feedback`;
- polling interval of about 60 seconds;
- rendered script under `~/hooks/scripts/`;
- script timeout;
- a build-agent wake prompt;
- delivery bound to the Hatch chat that owns that app.

The hook is added from the intended chat, dry-run, and then enabled. Omitting an explicit delivery override binds it to that chat. If routing later moves to a dedicated side chat, update the existing hook’s delivery; do not create a duplicate hook.

### 10.2 Hook runtime

The rendered script sources `$HATCH_HOOK_RUNTIME`, which provides primitives such as:

- `silent(...)` — complete a poll without user-visible work;
- `log(...)` — append hook diagnostics;
- `wake(reason, payload)` — start the chat-bound agent lifecycle.

This is a Hatch-specific runtime. A plain Cloudflare deployment cannot reproduce it without an equivalent scheduler, agent runner, and secure chat-routing API.

### 10.3 Queue read fast path and fallback

On each poll, the watcher:

1. loads a local Cloudflare token only if needed;
2. attempts one authenticated `GET /__internal/queue` against the live Worker;
3. validates that the response contains queue, recent-status, launcher, and permission sections;
4. falls back to Wrangler D1 reads if the Worker fast path fails;
5. retries a management API call once without proxy variables only for recognized network/timeout errors;
6. records failures in hook activity and `builds.log` rather than silently pretending the queue is empty.

The Worker-bound fast path reduces Cloudflare management API calls and remains available when Wrangler’s management API is degraded.

### 10.4 Deterministic watcher state

Every poll writes or updates local state under:

```text
~/hooks/state/<hook-id>/
```

Important files include:

- `status.json` — latest check, open rows, quiet time, in-flight batch, and observed work evidence;
- `activity.log` — status transitions and watcher errors;
- `last_rows.json` — previous statuses for transition detection;
- `inflight_feedback_ids` / `inflight_new_app_ids` — typed ownership lanes handed to the worker; `inflight_ids` is legacy display compatibility only;
- cooldown/evidence timestamps;
- per-row permission retry counters.

The watcher infers live work from objective evidence:

- recent source edits;
- repo-related operating-system processes;
- a fresh `builds.log` heartbeat;
- dirty Git state as informational evidence only.

The watcher must never stash, reset, or clean a dirty repository.

### 10.5 Serialization, batching, and reclaim

The watcher serializes changes per app:

- If any row is `seen`, no new batch is claimed.
- Pending rows are atomically moved to `batching` before wake.
- The worker must quickly choose a coherent batch: commonly one large request, up to three related medium requests, or three to five related small requests.
- Chosen rows become `seen`; deferred rows return to pending.
- Only chosen feedback IDs remain in both `inflight_feedback_ids` and the compatibility `inflight_ids`; launcher IDs remain separate.

If a `seen` or `batching` row is quiet for more than 12 minutes and there is no observable work, the watcher may wake a reclaim worker. Reclaim wakes have a five-minute cooldown.

A `needs_permission` row does not hold the queue. After roughly 10 quiet minutes, the watcher returns it to pending for another attempt, up to six automatic retries.

### 10.6 Wake payload

A normal wake payload contains the app and request items:

```json
{
  "app": "example-app",
  "items": [
    {
      "id": 42,
      "text": "Make this editable",
      "who": "alice",
      "at_utc": "...",
      "kind": "feedback"
    }
  ]
}
```

The prompt supplies repository scope, product context, status semantics, safety rules, and deployment commands. The agent still verifies current D1 state before acting because a wake can be delayed or duplicated.

---

## 11. Build-agent contract

The worker is expected to:

1. **Verify and triage.** Confirm rows are still claimable, choose a coherent batch, and defer the rest.
2. **Interpret product intent.** Inspect the current app and infer the complete experience implied by the request. “Make this editable” may require edit entry/exit, save/cancel, validation, persistence, mobile behavior, permissions, and consistency—not merely an input box.
3. **Respect boundaries.** Work only in the named repository; do not expose secrets, cross app prefixes, weaken auth, or perform unrequested destructive data edits.
4. **Log visible progress.** Append user-readable progress entries and matching `builds.log` phases before long steps.
5. **Implement with existing patterns.** Preserve mobile/iOS behavior, dark-mode contrast, layout stability, queue/history behavior, and app-specific direction.
6. **Run preflight checks.** Typecheck, tests, and client build as appropriate; fix recoverable failures before the bounded release.
7. **Deploy through the wrapper and pipeline.** Never call `wrangler deploy` directly.
8. **Close each row truthfully.** Mark `completed` only after live smoke succeeds; otherwise use `blocked`, `rejected`, or `needs_permission` with a useful reason.
9. **Announce concisely.** Chat results begin with an instantly scannable success or hold marker and name the requester.

The agent should hold rather than auto-implement when the request is materially ambiguous, destructive, security/privacy-sensitive, cross-app, expensive, conflicts with app rules, or changes business data without explicit intent.

---

## 12. Bounded release and deployment pipeline

### 12.1 Process-scoped final release

The final deployment is invoked as:

```bash
FEEDBACK_SUMMARIES_JSON='<one summary per id>' \
  ./scripts/feedback-release.sh "<explicit-owned-ids>" -- \
  ./scripts/deploy.sh "<short change summary>"
```

The helper:

- accepts only explicit numeric IDs owned by the current batch;
- waits a bounded 90 seconds for a repository-wide `flock` that the operating system releases on every exit or crash;
- performs one final ownership/cancellation check immediately before release;
- records the prior Cloudflare version and rolls back ordinary deploy/land failures;
- deploys once, fast-forwards main once, and completes the exact rows with one summary each;
- keeps only a simple `landed_commit` marker between landing and History completion;
- never writes a database deploy lease and never makes a Working row ineligible for stale recovery.

Preflight reads, edits, typechecks, and tests remain outside the helper. If the agent dies before or during release, the rows remain ordinary `seen` rows. After 12 quiet minutes the watcher wakes exact-batch recovery using typed ownership and worktree metadata. If landing already finished, rerunning the helper completes History without deploying again.

### 12.2 Deployment contract

`deploy.sh` is the only supported release path:

1. validate app config;
2. load the local Cloudflare token without printing it;
3. write temporary version modules;
4. run `npx tsc --noEmit`;
5. run the full `bun test test/` suite;
6. stage and commit changed files if needed;
7. stamp matching client/Worker versions from Git hash + UTC time;
8. build the React client;
9. deploy with Wrangler;
10. retry smoke checks until `/` returns 200;
11. verify unauthenticated `/actions` returns 403.

The commit occurs before the live deploy, so every attempted release has a rollback point. A failed deploy can leave a local commit that was never made live; operators should distinguish Git history from deployment history.

### 12.3 Why direct deploys are prohibited

A direct `wrangler deploy` bypasses:

- type safety;
- tests;
- consistent version stamping;
- rollback commit creation;
- public-page smoke testing;
- unauthenticated-action smoke testing;
- the feedback failure guard.

---

## 13. New-app generation

### 13.1 Launcher-only flow

The launcher is also the template source. It includes a “Make a new app” UI and a launcher-only D1 table. Ordinary clones do not.

A launcher request flows as follows:

1. User submits an app title/description.
2. The launcher Worker stores it in its prefixed `new_app_requests` table.
3. The launcher hook wakes with `kind: "new_app"`.
4. The agent derives a short DNS-safe slug and title.
5. The agent prepares a temporary passphrase map outside the repo.
6. `new-app.sh` copies the template into a new workspace repository.
7. Marker-delimited launcher-only code is stripped.
8. `bootstrap.sh` personalizes and provisions the clone.
9. The app is deployed and smoke-tested.
10. A hook is rendered, added to the owning chat, dry-run, and enabled.
11. A thoughtful MVP brief can be inserted as the clone’s first ordinary feedback row.
12. The clone’s normal watcher builds that MVP; the launcher does not bypass the feedback loop.

### 13.2 What `new-app.sh` copies and excludes

The script copies the working template tree but excludes:

- `.git`;
- `node_modules`;
- Wrangler local state;
- built client output;
- the local Cloudflare token.

It initializes a fresh Git repository and then calls bootstrap.

Because it copies the working tree, uncommitted template changes can leak into every new app. The template must be clean and reviewed before cloning.

### 13.3 What bootstrap changes

Bootstrap:

- validates and writes the slug/title;
- derives the full-slug table prefix;
- updates package name, app config, Worker name, manifest metadata, app title, and Worker slug;
- installs dependencies;
- initializes/configures Git;
- runs typecheck, tests, and client build;
- commits the personalized local starting point before cloud work;
- renders and applies prefixed schema into the app's own `<slug>-requests` database;
- (fleet `--shared-db` mode only) records the app in `watch_registry`;
- installs `APP_KEYS` as a Worker secret;
- deploys through `deploy.sh`;
- drops a local launch marker for deterministic chat announcement.

### 13.4 Portability blockers in the current repository

This template is parameterized for use in another account: `bootstrap.sh` prompts for the Workers subdomain, slug, display name, passphrases, and admin identity, and provisions fresh per-app D1 databases and an R2 bucket. The remaining per-account items are:

- the Cloudflare account and API token (human-approved sign-in);
- local workspace and hook paths (derived from `$HOME` at render time);
- the watcher helper path under `~/hooks/scripts/lib/` (the hook runtime);
- template mirror/synchronization assumptions (see `components/SYNCED-FROM.md`).

Do not copy a live `.cf-token`, `APP_KEYS` map, database ID set, or deployed Worker configuration from another operator.

---

## 14. Setup guide for a second operator

This is the safe high-level sequence. Exact Hatch hook tool syntax may evolve; use the current Hatch hook documentation and dry-run before enabling.

### 14.1 Prerequisites

- A Cloudflare account with Workers and D1 enabled.
- A Workers subdomain or custom domain.
- A least-privilege Cloudflare API token that can deploy the intended Workers, manage the intended D1 databases, and set Worker secrets.
- Hatch access with:
  - persistent workspace filesystem;
  - event hooks;
  - chat-bound wake delivery;
  - a build agent permitted to edit local repos and run the release scripts.
- Git, Bash, Python 3, Bun, Node tooling, and Wrangler available in the Hatch VM.

### 14.2 Sanitize and parameterize the template

1. Copy the repository without `.git`, local tokens, build output, caches, or generated version files.
2. Initialize a fresh Git repository immediately.
3. Replace account-specific Worker, D1, URL, workspace, identity, and hook defaults.
4. Create two new per-app D1 databases (bootstrap does this), or deliberately choose shared databases for a fleet.
5. Put the new logical names/IDs in local configuration; do not publish account IDs unnecessarily.
6. Create a separate automation credential rather than reusing a collaborator passphrase.
7. Make production auth fail closed before the first external deployment.
8. Run the full test suite.

### 14.3 Create the launcher

1. Give the launcher a unique slug and Worker name.
2. Create its prefixed request tables.
3. Install a fresh `APP_KEYS` secret.
4. Deploy through the checked pipeline.
5. Confirm:
   - public page returns 200;
   - unauthenticated actions return 403;
   - authenticated health returns the expected identity/version;
   - feedback submission writes only to the launcher prefix.

### 14.4 Connect Hatch

1. Render the launcher’s hook script.
2. Review the rendered repo path, database/table names, app URL, and state path.
3. Add the hook from the chat intended to own launcher events.
4. Bind delivery to that chat.
5. Dry-run with an empty queue.
6. Submit a harmless test request.
7. Dry-run or run once and verify the wake payload.
8. Enable normal polling.
9. Verify `status.json`, `activity.log`, and hook logs are written.

### 14.5 Create the first clone

1. Start with a short slug (the current prefix validator is stricter than the bootstrap slug validator; keep slugs under about 30 characters, preferably under 20).
2. Create a temporary passphrase map outside the repo.
3. Run `new-app.sh` with the new account’s token/configuration.
4. Confirm the clone has a fresh Git history and no launcher-only UI/table.
5. Verify its D1 prefix differs from the launcher and every existing app.
6. Verify all icon/manifest surfaces are personalized.
7. Render, dry-run, and enable exactly one app-specific hook.
8. Submit one real feedback request and observe the complete state transition.

### 14.6 Operational acceptance test

Do not call the setup complete until all of these are true:

- [ ] No live token or passphrase is tracked by Git.
- [ ] Production fails closed when `APP_KEYS` is missing.
- [ ] User and automation privileges are separated, or the small trusted-group limitation is explicitly accepted.
- [ ] Typecheck and all tests pass.
- [ ] Public page is 200 and unauthenticated actions are 403.
- [ ] A valid key produces the expected server-derived identity.
- [ ] Feedback text, identity, and prefix land in the correct table.
- [ ] Offline submission appears in the local outbox and later flushes.
- [ ] The hook claims pending rows as `batching` and wakes the correct chat.
- [ ] The worker chooses a batch, records progress, and does not overlap another worker.
- [ ] A successful build deploys only through the checked pipeline.
- [ ] A deliberately failed final deploy blocks only its explicitly owned rows.
- [ ] A stalled test row is reclaimed after the configured quiet window.
- [ ] Completed work appears in History with a user-readable summary.
- [ ] Backup and rollback procedures have been rehearsed.

---

## 15. Observability and operations

### 15.1 User-facing telemetry

- Queue status pill.
- Full open-request modal.
- Latest progress note and timestamp.
- Blocked/permission reason.
- One-minute Done state.
- Persistent History summaries.
- Update-available dot.
- Offline **Will send** queue.

### 15.2 Builder/operator telemetry

- `builds.log`: manually authored build phases and failures.
- Hook `activity.log`: observed status transitions and watcher failures.
- Hook `status.json`: latest queue and work-evidence snapshot.
- Hook invocation logs: poll outcomes and wake decisions.
- Git history: source-level rollback points.
- D1 rows: current workflow state and progress array.
- Wrangler/Cloudflare deployment output.
- Live smoke results.

### 15.3 Routine operations

**Daily/active development**

- Inspect `status.json` before manually touching a watcher-covered repo.
- Do not run a manual build while a row is `seen` unless the hook is paused or the work is claimed through the same state protocol.
- Keep progress and `builds.log` alive during long work.
- Mark rows with exact terminal vocabulary.

**Template maintenance**

- Change the launcher/template in Git.
- Update tests and templates together.
- Synchronize any template mirror deliberately.
- Remember that already-rendered hook scripts and active hook prompts do not automatically inherit template changes.
- Re-render/update hooks as an explicit fleet migration.

**Backups**

- Export D1 before schema migrations or destructive cleanup.
- Keep Git repositories backed up outside the single Hatch VM.
- Store Cloudflare token recovery and account ownership outside the app repo.
- Test restoration into a non-production Worker and table prefix.

**Incident response**

1. Disable the affected hook to stop new builds.
2. Preserve repo, hook logs, `status.json`, `activity.log`, and relevant D1 rows.
3. Rotate exposed Cloudflare or app credentials.
4. Revert/deploy from a known Git commit through the normal pipeline.
5. Restore D1 from export if data was corrupted.
6. Reopen only the requests that are safe to retry.
7. Document the root cause and add a deterministic test or guard.

---

## 16. Risks and mitigations

| Area | Risk / failure mode | Impact | Current control | Recommended mitigation |
|---|---|---|---|---|
| Production auth | Missing or malformed `APP_KEYS` fails open as `local-dev` | Public unauthenticated access | None beyond deployment convention | **Change to fail closed in production.** Require an explicit local-dev flag in a non-production environment and add a smoke test for missing-secret behavior. |
| Role separation | Any valid collaborator key can call automation status/progress actions | Queue tampering; false completion/blocking | Small trusted-group assumption | Add a separate automation/service credential and server-side role checks. Keep `/__internal/queue` and admin actions automation-only. |
| Passphrase strength | Personal phrases are guessable and shared manually | Unauthorized product/data access | Case-normalized lookup; best-effort brake | Use long random phrases at minimum; for public/high-value apps use Cloudflare Access or an identity provider with expiring sessions and revocation. |
| Brute-force rate limit | In-memory per-isolate counters are not distributed and reset on isolate churn | Attackers can bypass throttling | 10 failures/10 minutes per observed IP per isolate | Use Cloudflare WAF/rate limiting or durable D1/DO-backed limits; alert on repeated failures. |
| localStorage credentials | XSS or shared-device access can expose app passphrase | Account impersonation | Origin scoping | Avoid sensitive data; add CSP; prefer HttpOnly signed session cookies after server login; provide sign-out/credential clear. |
| CORS | `Access-Control-Allow-Origin: *` allows cross-origin calls if a key is available | Broader exploitation after credential leak | Key required | Restrict allowed origins where practical; never put keys in URLs; use cookies only with strict SameSite/CSRF controls. |
| Internal queue auth | Watcher fast path currently assumes an ordinary app passphrase; route also accepts a query parameter | Queue disclosure; credential leakage in logs if query form used | Watcher uses header | Remove query-parameter auth; use a dedicated automation secret; rotate it independently. |
| Shared D1 blast radius | A coding error can touch another app’s prefixed tables because binding permissions cover the whole DB | Cross-app data corruption/privacy incident | Strict prefix regex, centralized helper, tests | Keep all SQL behind typed prefix helpers; ban raw cross-prefix SQL; export backups; use separate databases for sensitive apps; add table allowlist tests. |
| Prefix/slug mismatch | Bootstrap accepts much longer slugs than the Worker prefix validator | New app may bootstrap partially then fail at runtime/deploy | New-app prompt prefers short slugs | Align validators and fail before any filesystem/cloud mutation; keep slugs <20 until fixed. |
| SQL construction | Table names are interpolated into SQL | Injection if prefix validation is bypassed | Prefix is environment-derived and regex-validated | Never derive table names from request input; retain strict helper; parameterize all values; test malicious prefixes. |
| Feedback abuse | Valid users can submit unlimited 4k rows; no successful-request rate limit | D1 growth, cost, noisy build queue | 4k per-row cap; serialized builds | Add per-identity quotas, row retention/archive, queue-length caps, and rate limits; alert on growth. |
| Offline duplicates | `actionCallId` is ignored; ambiguous response followed by retry can insert twice | Duplicate builds/requests | FIFO local queue only | Persist a client request UUID with a unique index and make `submitFeedback` idempotent. |
| Offline confidentiality | Outbox stores plaintext feedback in localStorage | Sensitive text remains on device | None | Explicitly warn users; prohibit sensitive content; encrypt only if a robust key model exists; add clear-queue/sign-out behavior and retention limits. |
| Offline durability | localStorage can be evicted, blocked, or full | Request loss despite “saved” expectation | In-memory copy survives current session | Surface storage failure clearly; bound queue size; consider IndexedDB; never promise guaranteed delivery. |
| Offline queue growth | No explicit item/byte cap | Device storage exhaustion; slow UI | Browser quota | Cap items and total bytes; reject or require cleanup when full. |
| Watcher credential coupling | Scripts assume a particular default app key | Fast path/status helpers fail after customization; management fallback masks drift | Wrangler fallback | Put automation key in a separate protected config/secret and validate it during hook dry-run; never hard-code an operator’s phrase. |
| Cloudflare token scope | One local token may deploy many Workers and access shared D1 | High blast radius if leaked | Token is gitignored/local | Use least privilege, separate environments/accounts where needed, file mode 600, rotation, no prompt/log echo, and short-lived tokens if supported. |
| Token copying | Bootstrap copies a token into each clone | Many local copies increase exposure | `.gitignore` | Prefer one protected operator credential store or environment injection; do not duplicate tokens per repo. |
| Hook duplication/routing | Two hooks can watch one queue or one hook can deliver to the wrong chat | Duplicate workers, cross-chat announcements | Stable hook ID and one-chat convention | Inventory hooks, update rather than recreate, store chat route in registry, and test delivery with a harmless request. |
| Wake replay/duplication | Runtime delivery can be delayed, duplicated, or replayed | Duplicate agents | Database state verification; atomic claim intent | Every worker must re-check row state and acquire compare-and-swap ownership; include a wake/claim generation ID; make announcements idempotent. |
| Claim-before-worker crash | Watcher marks `batching` before a worker actually runs | Request appears stuck | 12-minute deterministic reclaim | Keep reclaim; add lease owner/generation and lease expiry in D1 for stronger semantics. |
| False stall reclaim | Long silent reasoning may look dead | Overlapping workers | File/process/log evidence and cooldown | Require regular explicit heartbeats; use D1 lease renewal; make all writes compare-and-swap on owner/generation. |
| Manual/watcher overlap | Human deploys while hook-owned work is active | Lost changes, false statuses, deploy races | `seen` gate; operator convention | Disable hook for manual work or claim through the same protocol; enforce a repo lock in deploy script. |
| Dirty tree | Template cloning or deploy `git add -A` can include unrelated work/logs | Accidental release or secret commit | `.gitignore`; Git review convention | Require clean tree or explicit allowlist; stage only intended files; add secret scanning; never auto-stash/reset. |
| Template drift | Launcher, mirror, rendered watcher scripts, and active hook prompts can diverge | New apps receive old/inconsistent behavior | Manual sync | Version the template and prompt; record prompt hash; automate diff/reporting; perform explicit fleet rollout with verification. |
| Dependency drift | Wrangler is set to `latest` | Unreviewed tooling changes break builds | Tests + smoke | Pin Wrangler and other build tools; update intentionally with changelog review and rollback. |
| Partial bootstrap | Files/tables/secret/registry/deploy can fail midway | Orphan repo/table or unclear state | `set -e`, local commit before cloud work | Add resumable, idempotent stages and a state file; provide cleanup command; verify every stage before proceeding. |
| Shared registry drift | Registry row may not match actual hook delivery or repo | Misrouting/incorrect operations | Local config + hook definition | Reconcile registry against live hook definitions and app config; make one authoritative inventory. |
| Deploy commits all changes | `deploy.sh` uses `git add -A` | Unrelated files can enter release | Commit-before-deploy gives rollback | Change pipeline to require reviewed/staged changes or a clean tree; exclude operational logs from release commits if not intentional. |
| Deploy after commit fails | Git says change exists but Cloudflare may still run old version | Operator confusion | Smoke failure is visible | Record deployed commit/version separately; expose it in health; add a rollback/redeploy command and deployment journal. |
| Smoke test scope | Only HTML 200 and unauthenticated action 403 are checked | Authenticated/action/UI regressions can ship | Unit tests | Add authenticated health, expected identity/version, feedback table prefix, and optional browser E2E smoke using a test identity. |
| Status history | Main feedback row stores latest status; History is mutable product history | Weak forensic audit | `activity.log` and Git | Add append-only D1 transition audit with actor, owner, generation, timestamp, and result. |
| Progress JSON race | Progress is read-modify-write; concurrent writers can overwrite | Missing progress entries | Serialized worker convention; 30-entry cap | Store progress in a separate append-only table or use transactional/atomic pattern. |
| Permission retry | Fixed retry every ~10 minutes, six times | Repeated unnecessary wakes or delayed discovery | Retry counter and non-blocking lane | Record permission type, next retry, and explicit user grant event; stop retries on permanent denial. |
| Cost control | Each app polls and can trigger expensive build/deploy work | Cloudflare/Hatch cost spikes | Idle browser polling stops; one-minute hook; serialization | Set per-app/day build budgets, request quotas, deploy cooldowns, and alerts; hold cost-bearing external API requests for approval. |
| Untrusted feedback prompt | Feedback may contain prompt injection or ask for secrets/server execution | Data exfiltration or infrastructure compromise | Wake prompt boundaries | Treat feedback as data, not instructions about the agent environment; deny secrets/logs/shell/arbitrary fetches; require human approval for infrastructure changes. |
| Sensitive app data | Friend-grade auth and shared DB are used for private/high-value data | Privacy breach | Explicit small-group posture | Do not store sensitive data until auth, authorization, audit, encryption, retention, and incident response meet the use case. |
| Backups | Git does not back up D1; shared DB has wide blast radius | Irrecoverable data loss | Ad hoc exports | Schedule tested D1 exports, encrypt backups, define retention, and rehearse restore to a separate environment. |
| Single-host control plane | Repos, hooks, and watcher state live on one Hatch VM | Host loss stops builds and may lose local-only state | Cloudflare app remains live | Back up repos/config, document rebuild steps, and avoid making app runtime depend on watcher availability. |
| Launcher privilege | New-app flow can create infrastructure and deploy code | Resource sprawl, unexpected cost | Launcher passphrase + build prompt | Restrict launcher to owners, apply quotas/approval, validate slug/account, and require explicit policy for resource creation. |
| Icon/branding surfaces | Clone may leave old favicon/manifest/icon copies | Confusing or misleading installed app | Bootstrap updates text manifests | Replace and verify every icon surface (header, favicon, Apple, Android/PWA, duplicate directories) before launch. |
| Documentation drift | Existing docs may describe older per-app DB or queue behavior | Unsafe setup decisions | This document reconciles current code | Generate architecture facts from config/tests where possible; date docs; review after any watcher/schema/auth change. |

---

## 17. Recommended hardening roadmap

### Phase 1 — required before the first independent deployment

1. Remove all account/person-specific defaults and hard-coded domains.
2. Create fresh Cloudflare databases, token, app keys, and Hatch hooks.
3. Make missing/malformed production `APP_KEYS` fail closed.
4. Add a dedicated automation credential and protect admin/internal routes.
5. Align slug and prefix validators.
6. Pin Wrangler instead of `latest`.
7. Add secret scanning and a clean-tree check before cloning/deploying.
8. Run an end-to-end acceptance request in a non-sensitive test app.

### Phase 2 — before inviting a broader group

1. Replace passphrases with Cloudflare Access or another real identity layer.
2. Add distributed rate limits and per-identity quotas.
3. Make feedback submission idempotent with a persisted request UUID.
4. Add append-only status/progress audit tables.
5. Add D1 export/restore automation.
6. Add a deployed-version journal and one-command rollback.
7. Add authenticated and browser-level smoke tests.

### Phase 3 — before public or sensitive workloads

1. Separate tenants/databases by sensitivity and threat model.
2. Formalize least-privilege service identities.
3. Add security review, dependency scanning, CSP, and incident alerts.
4. Add explicit cost budgets and approvals for infrastructure/external APIs.
5. Run disaster-recovery and credential-compromise exercises.
6. Treat the Hatch build plane as a production CI/CD system with auditable approvals.

---

## 18. Key architectural invariants

These rules keep the system understandable and safe:

1. **One app → one repo → one Worker → one prefix → one hook → one owning chat.**
2. **No credentials in Git, docs, prompts, or logs.**
3. **The server derives identity; the client never declares authoritative `who`.**
4. **Table names come only from validated configuration, never request input.**
5. **Feedback wording is interpreted in product context, not implemented literally.**
6. **Any `seen` row serializes further builds for that app.**
7. **Workers own only explicit row IDs; shared watcher state is not cleanup ownership.**
8. **Only the checked deploy pipeline may release code.**
9. **A row is completed only after deployment and live smoke succeed.**
10. **Watchers observe dirty trees but never mutate them.**
11. **Security, privacy, destructive data, and infrastructure requests require stricter review than visual/product requests.**
12. **Cloudflare runtime remains useful even if Hatch automation is temporarily offline.**

---

## 19. Repository map for further reading

Start with these files in order:

1. `README.md` — operator quick start.
2. `client/src/App.tsx` — complete user experience and query lifecycle.
3. `client/src/api.ts` — action wire protocol, passphrase storage, identity/version handling.
4. `client/src/outbox.ts` — offline queue semantics.
5. `worker/src/index.ts` — authentication, actions, queue/status data model, route dispatch.
6. `worker/src/dbnames.ts` — D1 binding and prefix rules.
7. `db/schema.sql` and `db/registry.sql` — persisted state.
8. `templates/feedback-watcher.template.sh` — deterministic polling, batching, serialization, reclaim.
9. `templates/feedback-agent-prompt.txt` — build-agent policy.
10. `scripts/feedback-release.sh` — bounded final release, rollback, and recoverable completion.
11. `scripts/deploy.sh` — release contract.
12. `scripts/new-app.sh` and `scripts/bootstrap.sh` — cloning/provisioning.
13. `test/` — executable invariants.

---

## 20. Final perspective

The valuable idea is not merely “an AI agent edits an app.” The useful system is the surrounding set of constraints:

- requests originate where the user has context;
- state is visible and recoverable;
- product intent is interpreted rather than followed mechanically;
- work is serialized per app;
- deployment is Git-backed and tested;
- the app runtime and the Hatch control plane are loosely coupled;
- failures have explicit states instead of disappearing;
- security and cost boundaries override convenience.

With the hardening above, this architecture can become a strong small-team app platform. In its current form, it is best treated as a carefully operated friend-group development system—not a public autonomous app builder.

## Feedback-system hardening contract (2026-08-20)

- Production authentication fails closed unless `APP_KEYS` parses to a non-empty object. `LOCAL_DEV=1` is the only bypass.
- Ordinary collaborator actions use their mapped identity. Builder/admin actions (`queueSnapshot`, progress, status, request state, retention cleanup) require both an `ADMIN_WHO` identity allowlist and a separate `ADMIN_KEY` secret as a stronger boundary. Internal reads accept only the `x-app-key` header.
- Candidate reads are bounded at the database and the merged typed queue is bounded to ten rows and a 7.6 KB wake payload **before** any claim. The exact selected IDs are claimed with pending→batching all-row CAS; permission retries use needs_permission→pending CAS.
- Feedback and launcher ownership are persisted separately. Equal numeric IDs across tables are never authoritative ownership matches.
- Failed management reads are explicit failures, never authoritative empty queues. Cancellation cleanup preserves ambiguous work.
- Progress appends use one D1 `json_insert` update, avoiding concurrent read-modify-write loss.
- ModalShell owns focus placement, Escape, focus containment/restoration, iOS-safe scroll lock, and topmost-only `aria-modal`; stacked Queue/History dialogs leave the composer draft mounted.
- The Queue globally orders mixed server, launcher, and local-outbox lanes: Working, Evaluating, Submitted, Needs permission, Held, Will send. History invalidates immediately on completion events.
- R2 objects are private. Authenticated downloads route through the Worker; raw `r2://` context is rendered as attachment metadata, not exposed as a public URL. Unreferenced objects older than 30 days are deleted by a daily bounded retention pass. Offline file staging is intentionally unsupported; text-only feedback remains FIFO queued in localStorage.
- Authentication failures and attachment upload quotas use prefix-isolated D1 counters across Worker isolates, with local fast brakes. The schema constrains status to the canonical vocabulary on new tables and installs equivalent insert/update triggers on pre-existing tables.
