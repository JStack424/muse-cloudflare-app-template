# history-summaries

**What it is.** The shipped-summary standard that makes an app's in-app History (changelog) readable: every completed feedback row gets a one-line human summary; History shows summaries first; tapping a row expands to the full summary + the original raw request.

**The standard (all four parts required):**

1. **Schema** — `feedback.summary TEXT` column. See `db/schema.sql:3,12` in any template-style app (`summary: one-line changelog summary per row, set when addressed`).
2. **Completion writes the summary** — builder marks done via `./scripts/feedback-status.sh "<id>" completed "<one-line summary, <=120 chars, plain app-user words>"`. REQUIRED, never mark completed without it. Write what a person using the app would recognize ("Ratings now show as little ice-cream cones"), not commit-speak ("update RatingPill component"). This rule lives in the watcher prompt (`templates/feedback-agent-prompt.txt`, STEP 2).
3. **Server** — `listChangelog` returns rows that are completed/rejected/blocked OR have any summary, and includes `summary` in the response. See `worker/src/index.ts:235-291` (includes fallback for DBs missing the column → `summary: null`).
4. **Client History** — row title = `r.summary || r.text` (2-line clamp collapsed); tap toggles to the full summary plus the raw request (`title="Tap to view raw request" / "Tap to show summary"`). See `client/src/App.tsx:807-870` (list + `toggleChangelogRow`) and `ChangelogRow` type in `client/src/api.ts:233`.

## Integrate

1. Ensure the `summary` column exists (template clones have it; older apps get the worker fallback until migrated).
2. Keep the STEP 2 rule in the feedback-watcher prompt verbatim — builders must not `completed` without a summary.
3. Client rows use the summary-first pattern above; server uses the `listChangelog` OR-summary filter.

**1-line test:** complete a request with a summary → History shows that one-liner as the row title, and tapping reveals the original request verbatim.
