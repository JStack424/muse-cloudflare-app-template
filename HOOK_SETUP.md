# Hook setup — bind one app clone to one chat

> **Per-app databases (default):** every app gets its own fresh D1 databases
> (`<slug>-requests` and `<slug>-data`). The watcher polls the app's own
> requests database against the app's full-slug table (`<slug>_feedback`).
> `render-hook.sh` derives that table from `app.config.json.tablePrefix` —
> never hand-type table names. (A fleet may instead share databases across
> apps with `bootstrap.sh --shared-db`; that is a fleet-only opt-in.)

The template's whole repeatability property depends on a simple routing invariant:

> The app clone sends its feedback events to the chat in which the clone was requested.

That means the hook must be added from the new app chat, and `delivery` must be omitted. Never reuse another app's hook. Never point a new app at a shared chat unless the owner explicitly asked for that delivery.

## Agent checklist

1. Bootstrap the app and verify its URL.
2. From inside the new repo, render its polling script:

   ```bash
   ./scripts/render-hook.sh
   ```

   It prints a path like `~/hooks/scripts/example-app-feedback.sh`.

3. Build the worker prompt from `templates/feedback-agent-prompt.txt`, replacing:

   - `__APP_TITLE__` with `app.config.json.displayName`
   - `__REPO_PATH__` with `app.config.json.repoPath`

4. Use the `hooks` tool:

   - `action: "add"`
   - `id: "<slug>-feedback"`
   - `script_path: "<rendered path>"`
   - `poll_interval_secs: 60`
   - `script_timeout_secs: 600`
   - `prompt: <rendered prompt>`
   - **omit `delivery`** — it defaults to this chat

5. `dry_run` the hook. Expected states:

   - no unprocessed feedback → `silent "no new feedback"`
   - no Cloudflare token in `.cf-token` → `silent "missing local Cloudflare token"`
   - no separate builder credential in `.admin-key` → `silent "missing local builder credential"`
   - new feedback exists → a wake payload with `{app, items:[...]}`

6. Only after the dry run looks correct, `enable` the hook.

7. Record the app name, repo, URL, D1 database, and hook id in the chat result.

## Expected first deployment smoke test

Unauthenticated requests must be rejected:

```bash
URL="https://<slug>.<your-subdomain>.workers.dev"
curl -s -o /dev/null -w "%{http_code}\n" "$URL/"
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$URL/actions" \
  -H 'content-type: application/json' \
  -d '{"action":"health","args":{}}'
```

Expected: `/` = 200, `/actions` without a passphrase = 403.

Then a valid key returns `{"data":{"ok":true,...}}` plus `x-app-who` and `x-app-version` headers.
