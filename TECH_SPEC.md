# App Template Feedback Loop — Technical Specification

**Owner:** the app owner  
**Template source:** `~/workspace/app-template/` (launcher = template), mirror `~/workspace/templates/app-template/`  
**Status:** v2, launcher-as-template (App Template) — blank clones strip launcher-only UI  
**Last updated:** 2026-08-12

## 1. Purpose

Build a repeatable app substrate where any collaborator can tap a button inside an app, describe a change in plain language, and have a Hatch agent automatically inspect, implement, test, deploy, and close the loop—all while the request stays visible in the app UI.

The feedback loop must feel immediate and trustworthy:

1. The request is accepted immediately.
2. It is visibly queued within the app.
3. A Hatch watcher notices it quickly.
4. A build agent implements it or holds it with a human-readable reason.
5. A successful deploy closes the loop in the requester's app.
6. The app announces the new build through an update badge instead of surprise-reloading or polling forever.

This template is intentionally **not** an app builder. It is the base layer that every new app starts with.

## 2. Hard requirements

- The new app body starts blank.
- The only product action is the modify-app feedback button.
- Hosting is Cloudflare-first: Worker + Static Assets + D1.
- Every collaborator uses a personal passphrase.
- Feedback text is stored exactly as typed, never rewritten before triage.
- Request status is scoped to the authenticated requester only.
- One feedback hook routes to one chat, and that chat is wherever the clone was requested.
- Every deploy is git-backed and passes typecheck, tests, build, deploy, and smoke checks.
- The auto-build agent never runs a live deploy outside the checked pipeline.
- Mobile/iOS safety and dark-mode contrast are quality gates, not extras.

## 3. Architecture overview

```mermaid
flowchart LR
  A[Collaborator taps 🪄] --> B[Cloudflare Worker POST /actions]
  B --> C[D1 feedback table<br/>status=NULL]
  D[Client Status Query] --> C
  C --> E[UI pill: Submitted… ⌛]
  F[Hatch watcher<br/>60s poll via wrangler] --> C
  F --> G[Hatch wake event<br/>notes payload]
  G --> H[Chat-local build agent]
  H --> H1{Safe + clear?}
  H1 -- yes --> I[Edit repo<br/>typecheck + tests]
  I --> J[deploy.sh<br/>commit → build → deploy → smoke]
  J --> K[D1 status=completed]
  K --> L[UI pill: Done ✓ for 60s]
  J --> M[x-app-version changes<br/>red logo dot]
  H1 -- no --> N[D1 status=blocked<br/>blocked_reason]
  N --> O[UI pill: Request held ⚠️]
```

### Components

| Component | Location | Responsibility |
| --- | --- | --- |
| React shell | `client/src/` | Key prompt, modify modal, status pill, status modal, update badge |
| Action client | `client/src/api.ts` | Local app key storage, `/actions` POST, feedback queries, identity/version headers |
| Worker | `worker/src/index.ts` | Passphrase auth, action dispatch, feedback persistence/status query, static asset fallback |
| Database | `db/schema.sql` | D1 `feedback` table |
| Deploy pipeline | `scripts/deploy.sh` | token → stamp → typecheck → test → commit → build → `wrangler deploy` → smoke |
| Bootstrap | `scripts/bootstrap.sh`, `scripts/new-app.sh` | clone naming, D1 provisioning, secret install, checked deploy |
| Hatch watcher | `templates/feedback-watcher.template.sh` | cheap 60s poll, mark `seen`, wake agent |
| Chat-local agent prompt | `templates/feedback-agent-prompt.txt` | safety gates, implementation policy, status updates, chat announcements |

## 4. Repository contract

Every generated app keeps this shape:

```text
app/
├── client/
│   ├── index.html
│   ├── build.mjs
│   └── src/
│       ├── App.tsx
│       ├── api.ts
│       ├── main.tsx
│       ├── modal-shell.tsx
│       ├── safe-area.tsx
│       ├── theme.css
│       └── version.ts        # gitignored, stamped by deploy
├── worker/
│   └── src/
│       ├── index.ts
│       └── version.ts        # gitignored, stamped by deploy
├── db/schema.sql
├── scripts/
│   ├── bootstrap.sh
│   ├── deploy.sh
│   ├── feedback-list.sh
│   ├── feedback-status.sh
│   ├── new-app.sh
│   └── render-hook.sh
├── templates/
│   ├── feedback-agent-prompt.txt
│   └── feedback-watcher.template.sh
├── test/actions.test.ts
├── app.config.json
├── package.json
├── tsconfig.json
└── wrangler.toml
```

`app.config.json` is the clone's canonical local configuration: slug, display name, repo path, D1 database name/id, app URL, auth profile, and feedback table name.

## 5. App UX contract

### 5.1 Starting screen

The authenticated app is deliberately blank. Its header holds only:

1. the app monogram/title and reload/update behavior
2. the request-status pill when present
3. the modify-app 🪄 button

The per-browser passphrase prompt appears before requests run when no key is stored or the stored key is rejected.

### 5.2 Modify-app flow

1. User taps 🪄.
2. Modal opens with a multiline prompt.
3. User submits arbitrary text up to 4,000 characters.
4. Client POSTs `submitFeedback`.
5. Success closes after a short acknowledgment and clears the draft text.
6. Client immediately invalidates `feedbackStatus`, so the pill can show `Submitted…` without waiting for a poll.

The modal must not intercept touch events or prevent default scrolling. This is the lesson from an early app's feedback; regression tests enforce it.

### 5.2a Offline outbox (no-signal flow)

If step 4 fails for a transport reason (offline, tunnel, dead Wi-Fi, 5xx — anything not an auth error), the request is stashed on the device instead of lost:

1. On failure, the payload (`text`, stashing identity, timestamp) is appended to a localStorage outbox (`client/src/outbox.ts`, pure logic, headlessly tested). Auth errors (401/403) are never queued — they surface as the passphrase error.
2. The user sees a calm acknowledgment: the request is saved and will send itself.
3. A `Will send` pill joins the top-right header while the outbox is non-empty; tapping it opens the status modal, which lists outbox rows in a "Waiting to send — saved on this device" section with ✏️ Edit (in-place text rewrite), ✕ Delete, and ↻ Retry now buttons.
4. Background retry runs on the window `online` event and on a ~30s interval (skipped while the OS reports offline, no-ops on an empty queue), plus one opportunistic flush after any successful direct submit.
5. Flushes are FIFO: requests ship in the order written; the first failure stops the pass, gets its attempt count stamped, and keeps its place for the next run. Manual Retry resends exactly one item.
6. The outbox persists across reloads and app deploys; a successfully sent item is removed locally and the pill flips to the normal `Submitted…` state.

### 5.3 Status pill

The pill aggregates the app's global request queue with this priority:

1. any blocked → `Request held` ⚠️
2. any permission-parked → `Needs permission` 🔑
3. any batching → `Sorting…` 🧺
4. any in-progress → `Working…` ↻
5. any submitted → `Submitted…` ⌛
6. otherwise recently resolved → `Done ✓` ✅

Counts show as `×N` when multiple rows are visible.

The pill polls every 20 seconds only when at least one visible row exists. Empty state is idle. Wake-from-sleep triggers one health query so version and auth state refresh without background polling.

### 5.4 Status detail modal

Tapping the pill shows everyone's open requests in claim order, plus recently resolved rows:

- original request text, whitespace preserved
- submitting identity
- lifecycle status and latest progress
- blocked/permission reason when present
- recently completed/rejected items as done for one minute

Every signed-in collaborator can edit or delete any submitted, blocked, or permission-parked feedback request, regardless of who submitted it. Editing a held/parked row clears stale state and resubmits it. Batching and in-progress rows are immutable so UI actions cannot race the watcher or an active build.

### 5.5 Update-available badge

The client embeds `APP_VERSION` at build time. The Worker stamps every action response with `x-app-version`. If the server build is newer/different, the client sets a red dot on the app monogram. The user taps the monogram to reload. Warn: the client must never hard-reload solely because a version changed; that steals focus and risks losing drafts.

## 6. API contract

All app actions use one endpoint: `POST ./actions`.

Request:

```json
{
  "action": "submitFeedback",
  "args": { "text": "Make the button bigger" },
  "actionCallId": "uuid"
}
```

Success:

```json
{
  "data": { "ok": true }
}
```

Validation failure:

```json
{
  "error": "feedback text is required"
}
```

Auth failure is HTTP 403:

```json
{
  "error": {
    "code": "unauthorized",
    "message": "Invalid passphrase."
  }
}
```

Response headers:

- `x-app-who`: lowercased identity derived from the passphrase, server-side only
- `x-app-version`: worker build stamp; exposed through CORS

Actions shipped by the template:

| Action | Args | Result | Notes |
| --- | --- | --- | --- |
| `health` | `{}` | `{ok,true,app,serverTime}` | Auth/version/status smoke check |
| `submitFeedback` | `{text}` | `{ok:true}` | Stores verbatim text and server-side `who` |
| `feedbackStatus` | `{}` | `{results:[...]}` | Returns the global open queue plus recent results |
| `editFeedback` | `{id,text}` | `{ok:true}` | Any collaborator may edit an unclaimed row; held/parked rows resubmit |
| `cancelFeedback` | `{id}` | `{ok:true}` | Any collaborator may delete an unclaimed row |

Unknown actions return 404. Handler validation failures return 400 with an error message. Static paths are served by the Workers Static Assets binding.

## 7. Feedback data model

```sql
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT,
  last_updated INTEGER,
  who TEXT,
  blocked_reason TEXT
);
```

Column semantics:

- `text`: exact submitted text, including whitespace and emoji
- `created_at`: epoch milliseconds
- `last_updated`: epoch milliseconds; also set on insert
- `status`: lifecycle triage state
- `who`: identity derived only from `x-app-key`, never client args
- `blocked_reason`: user-readable latest hold reason

Lifecycle mapping:

| Stored status | Client status | UI |
| --- | --- | --- |
| `NULL` or `''` | `submitted` | ⌛ `Submitted…` |
| `seen` | `in_progress` | ↻ `Updating…` |
| `blocked` | `blocked` | ⚠️ `Request held` + reason |
| `completed`, age ≤60s | `done` | ✅ `Done ✓` |
| `rejected`, age ≤60s | `done` | ✅ `Done ✓` |
| `completed/rejected`, age >60s | hidden | no pill |

The 60-second resolved window intentionally closes the loop visually without requiring permanent notification history in the header.

## 8. Authentication and requester identity

The Worker secret is `APP_KEYS`, a JSON object:

```json
{
  "owner-2026": "owner",
  "partner-2026": "partner"
}
```

Properties:

- JSON keys are personal passphrases.
- JSON values are low-cardinality identities and must match `^[a-z0-9][a-z0-9_-]{0,31}$`.
- Passphrases compare after trim/lowercase, supporting phone auto-capitalization.
- Identity is returned via `x-app-who` and stored on each feedback row.
- If `APP_KEYS` is absent, local development maps all requests to `local-dev`.
- Once a valid key map is installed, it is authoritative.

A short passphrase is appropriate for a two-person/friend app; it is not a high-security account system. The Worker adds a best-effort in-isolate failed-auth rate brake (10 failures/10 minutes per client IP header). This is a speed bump, not distributed rate limiting.

Upgrade paths for a higher-risk app:

- switched to Cloudflare Access / email OTP
- replace personal phrases with signed cookies under a known identity provider
- add audit rows for status transitions
- retain rejected/blocked audit events in a separate table

## 9. Hatch watcher loop

A watcher lives outside the app but inside its owning Hatch chat.

The polling script runs every 60 seconds:

1. Load the app's local `.cf-token` only.
2. Query exactly one D1 database for feedback rows with `NULL/''` status.
3. If no rows, end silently.
4. If rows exist, mark them `seen` before waking.
5. Wake with `{app, items:[{id,text,who,at_utc]}}`.

Marking `seen` before wake is deliberate:

- prevents repeated wakes while a build is running
- changes the requester's pill from `Submitted…` to `Updating…`
- couples claiming to the chat-local agent's lifecycle

A provisional limitation is accepted: if the runtime crashes after the script marks `seen` but before the worker starts, a request can stall in `seen`. Recovery path: rerun with `feedback-list.sh` and inspect status; after a manual audit, re-open only by setting the row back to `NULL` in D1. The normal lifecycle is designed to be visible enough to catch this quickly.

## 10. Auto-build agent contract

The wake prompt creates a chat-local build agent. Its repo scope is exactly the clone referenced in the event prompt.

### 10.1 Proceed automatically when

- the request is clear
- the requested effect is low risk
- it changes UI/app behavior rather than silently editing business data
- it can fit the existing style and voice
- the change can be guarded by typecheck/tests and deployed through `deploy.sh`

### 10.2 Hold when

- ambiguous or materially forkable interpretation
- destructive feature/data deletion
- auth/security/privacy change
- conflicts with established app rules or wearable/mobile invariants
- touches secrets, deployment topology, or infrastructure in a risky way
- conflicts with another open request
- likely accidental/test garbage

### 10.3 Success path

1. Edit only the app clone.
2. Run `npx tsc --noEmit`.
3. Run `bun test test/actions.test.ts`.
4. Fix until green.
5. Commit/build/deploy through `./scripts/deploy.sh "<feedback summary>"`.
6. Mark row `completed`.
7. Announce in the owning chat.

Announcement prefix protocol is mandatory:

- `✅` for successful builds
- `🛑` for every held/blocked item

Announced copy is short and conversational: what changed, where, and that the requester should tap the app logo to load it. Never paste raw diffs into the chat announcement.

### 10.4 Block path

For a hold:

```bash
./scripts/feedback-status.sh "<id>" blocked "<one-sentence human-readable reason>"
```

The blocked reason is written for the submitter, not for the builder. Example:

```text
I couldn't make that change without changing the app's passphrase system, so I paused it for review.
```

No second-guessing or blame language.

## 11. Deployment pipeline

`deploy.sh` is the only allowed Cloudflare deployment path. The sequence is mandatory:

1. Read/validate app config
2. Load local Cloudflare token without printing it
3. Stamp temporary local versions
4. `npx tsc --noEmit`
5. `bun test test/actions.test.ts`
6. `git add -A` and commit if changed
7. Stamp final matching client/server versions from git hash + UTC timestamp
8. `bun run build:client`
9. `npx wrangler deploy`
10. Smoke test `/` = 200
11. Smoke test unauthenticated `/actions` = 403

A failure aborts the pipeline. Direct `wrangler deploy` is disallowed because it bypasses every guard and makes rollback ambiguous.

## 12. Clone bootstrap process

The repeatability process is intentionally mostly deterministic.

### 12.1 Prep a temporary passphrase map

```bash
cat > /tmp/<slug>-keys.json <<'JSON'
{"owner-2026":"owner","partner-2026":"partner"}
JSON
```

Rules:

- pick passphrases that are long enough not to guess in a few tries
- never commit the file
- delete the temporary file after provisioning

### 12.2 Clone the template

```bash
cd ~/workspace/templates/app-template
# or cd ~/workspace/app-template (launcher is the template)
./scripts/new-app.sh <slug> "<App Title>" \
  --keys-file /tmp/<slug>-keys.json \
  --token-file "$HOME/workspace/app-template/.cf-token"
```

### 12.3 What bootstrap does

1. Personalizes package, worker, client title, app config.
2. Installs dependencies.
3. Runs typecheck, tests, and client build.
4. Creates/uses exactly one D1 database.
5. Applies feedback schema.
6. Installs `APP_KEYS` as a secret.
7. Commits the personalized starting point.
8. Runs the checked deployment pipeline.
9. Writes app URL and D1 database id into config.

### 12.4 Wire feedback to the creating chat

```bash
./scripts/render-hook.sh
```

Then use `hooks` from the new side chat without `delivery`. Dry-run, inspect, enable.

## 13. Security rules

- Never log, print, quote, or commit passphrases or Cloudflare tokens.
- `.cf-token` remains chmod-local and gitignored.
- Client cannot specify `who`; Worker overwrites identity from authenticated context.
- Feedback status queries filter by `who` server-side.
- Client keys live only in localStorage on the specific device/app origin.
- No collaborative friend instance should handle sensitive personal data unless auth is upgraded.
- Auto-build agents must ask before changing auth, secrets, deployment identity, or deletion.
- Any change that weakens these protections is automatically blocked.

## 14. Cost and rate budget

Cloudflare free-tier usage stays comfortably low for this pattern:

- The app itself polls only after visible open requests exist.
- The Hatch watcher costs one tiny read per minute.
- Worst case, one app makes ~1,440 watcher reads/day.
- A handful of apps in parallel remains far below D1's 5M daily row-read budget.
- Writes happen on request submission/status change only, not per poll.
- No Durable Object, websocket, or realtime worker is required for the basic loop.

This is a deliberate tradeoff: 60 seconds of latency plus deterministic DB state beats always-on websocket complexity for interactive app-building feedback.

## 15. Client quality gates

Every app built on this template inherits:

- mobile-first dimensions and ≥44px-ish primary target sizing
- `16px` minimum input/textarea font on mobile to prevent iOS auto-zoom
- dark-mode contrast through semantic CSS variables
- safe-area padding and top scrim
- backdrop-as-scroller ModalShell with no touch interception
- no layout-shift red badge; transient state must occupy stable room
- no background polling when idle
- auth errors do not retry-burn the server

Regression tests must not permit these to silently regress.

## 16. Testing contract

Current test suite covers:

- `health` shape
- key-map parsing and malformed-input rejection
- local and keyed auth behavior
- fetch-level 403 + identity/version headers
- brute-force brake behavior
- verbatim feedback storage
- server-side `who` stamping and spoof prevention
- viewer-scoped status results
- lifecycle and 60-second gate mapping
- client pill/modal/conditional-poll/update-badge wiring
- ModalShell no-touch-interception guard
- dark-mode + iOS font zoom guard

## 17. Acceptance checklist

A generated app is usable only when:

- [ ] repo has a fresh git history and no secrets committed
- [ ] `npx tsc --noEmit` passes
- [ ] `bun test test/actions.test.ts` passes
- [ ] `bun run build:client` passes
- [ ] public `/` returns 200
- [ ] unauthenticated `/actions` returns 403
- [ ] a valid passphrase returns 200 + `x-app-who`
- [ ] modify modal submits and stores a verbatim row
- [ ] hook script dry-run behaves as expected
- [ ] hook is enabled from the owning chat
- [ ] a real request shows `Submitted…`
- [ ] watcher advances it to `Updating…`
- [ ] auto-build completes and announces with ✅ or holds with 🛑
- [ ] just-finished requests show `Done ✓` and fade after one minute
- [ ] the logo shows a red update dot after deployment

## 18. Repeatability checklist for a new app chat

1. Translate the project into a slug + title.
2. Create personal passphrases.
3. Run `new-app.sh`.
4. Verify public URL and auth.
5. Render hook script.
6. Add hook from that same side chat, omitting delivery.
7. Dry-run the hook, then enable it.
8. Save the app record in memory.
9. Tell the owner the app URL and only the passphrases they explicitly asked to distribute.
10. Leave the future development loop in that chat.

## 19. Deliberate non-goals in the template

- no app business data/actions beyond feedback
- no public anonymous feedback
- no realtime Durable Object or websocket
- no cross-app aggregate inbox
- no admin console
- no email/notifications
- no automatic schema/data migration logic
- no Hatch web artifact build surface

Those can be layered onto a specific app once its product behavior is understood.

## 20. Known limitations

- Personal passphrases are sufficient for friends but not high-value production security.
- D1 status state is latest-only, not a full audit log.
- Hatch watcher marks a row `seen` before the worker starts; crash recovery after `seen` is manual.
- One D1 and one app equals one request queue; parallel mass feedback is not first-class.
- Cloudflare Workers Static Assets behavior can change; pipeline smoke catches frontend regressions.
- Friend collaboration still assumes the owner's Cloudflare account and local machine are trusted control-plane hosts.

## 21. Future extension points

- add a `feedback_source` context package (current route, viewport, app version)
- add screenshots through a dedicated blob storage bridge
- add owner-only hold queue with one-tap approve/veto from chat
- switch to email identity for public apps
- add structured request types while preserving free-form text
- add duplicate/conflict detection by open text
- add a generic app action registry where product code can grow safely
- add a central watchers dashboard without reusing one chat as a dump
