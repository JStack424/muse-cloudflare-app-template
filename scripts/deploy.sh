#!/usr/bin/env bash
# deploy.sh — deterministic deploy pipeline for a Cloudbase app.
# Usage: ./scripts/deploy.sh "commit message"
set -euo pipefail
cd "$(dirname "$0")/.."
MSG="${1:-deploy: $(date -u +%Y-%m-%dT%H:%M:%SZ)}"
# Wrangler requires Node 22+. Hook/non-login shells may still default to the
# system Node 18, so deterministically prefer the newest installed NVM runtime.
LATEST_NODE_BIN="$(find "$HOME/.nvm/versions/node" -mindepth 2 -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -n 1 || true)"
NODE_SHIM=""
if [[ -n "$LATEST_NODE_BIN" && -x "$LATEST_NODE_BIN/node" ]]; then
  NODE_SHIM="$(mktemp -d "${TMPDIR:-/tmp}/app-deploy-node.XXXXXX")"
  ln -s "$LATEST_NODE_BIN/node" "$NODE_SHIM/node"
  export PATH="$NODE_SHIM:$PATH"
  trap 'rm -rf "$NODE_SHIM" 2>/dev/null || true' EXIT
fi

read_config() {
  python3 - <<'PY'
import json
with open('app.config.json', 'r', encoding='utf-8') as f:
    c = json.load(f)
print(c.get('slug',''))
print(c.get('appUrl',''))
print(c.get('databaseId',''))
PY
}

CFG="$(read_config)"
SLUG="$(printf '%s' "$CFG" | sed -n '1p')"
URL="$(printf '%s' "$CFG" | sed -n '2p')"
DB_ID="$(printf '%s' "$CFG" | sed -n '3p')"

if [[ ! "$SLUG" =~ ^[a-z0-9][a-z0-9-]{1,62}$ ]]; then
  printf 'ERROR: invalid or missing slug in app.config.json\n' >&2
  exit 1
fi
if [[ "$DB_ID" == "REPLACE_ME" || -z "$DB_ID" ]]; then
  printf 'ERROR: databaseId is not configured. Run ./scripts/bootstrap.sh first.\n' >&2
  exit 1
fi
if [[ -z "$URL" ]]; then
  printf 'ERROR: appUrl is not configured. Run bootstrap with --url.\n' >&2
  exit 1
fi

# Cloudflare API token must stay local-only.
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  if [[ -f .cf-token ]]; then
    CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
  else
    printf 'ERROR: no CLOUDFLARE_API_TOKEN in env and no .cf-token file\n' >&2
    exit 1
  fi
fi
export CLOUDFLARE_API_TOKEN

# Stamp before typecheck/tests so fresh clones always see version.ts.
printf '→ stamp (pre)\n'
STAMP_PRE="$(git rev-parse --short HEAD 2>/dev/null || printf 'dev')-$(date -u +%Y%m%d-%H%M%S)"
printf 'export const APP_VERSION = "%s";\n' "$STAMP_PRE" > client/src/version.ts
printf 'export const APP_VERSION = "%s";\n' "$STAMP_PRE" > worker/src/version.ts

printf '→ typecheck\n'
npx tsc --noEmit

printf '→ tests\n'
bun test test/

printf '→ commit\n'
git add -A
if git diff --cached --quiet; then
  printf '  (no changes to commit)\n'
else
  git commit -m "$MSG"
fi

STAMP="$(git rev-parse --short HEAD)-$(date -u +%Y%m%d-%H%M%S)"
printf '→ stamp %s\n' "$STAMP"
printf 'export const APP_VERSION = "%s";\n' "$STAMP" > client/src/version.ts
printf 'export const APP_VERSION = "%s";\n' "$STAMP" > worker/src/version.ts
# The exact source uploaded to Cloudflare must exist in git so feedback release
# deploys can land everything that is live. The stamp names the task commit just
# before this small release-metadata commit; never deploy an uncommitted stamp.
git add -f client/src/version.ts worker/src/version.ts
if ! git diff --cached --quiet; then
  git commit -m "chore: stamp deploy $STAMP"
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  printf 'ERROR: refusing to deploy source that is not fully committed\n' >&2
  exit 1
fi

printf '→ build\n'
bun run build:client

if [[ "${SKIP_D1_MIGRATIONS:-0}" == "1" ]]; then
  printf '→ D1 migrations skipped for this deploy (explicit override)\n'
else
  printf '→ status transition migration\n'
  ./scripts/migrate-status-changed-at.sh

  printf '→ migrate planning-ahead queue\n'
  ./scripts/migrate-feedback-plans.sh

  printf '→ migrate feedback queue index\n'
  ./scripts/migrate-feedback-queue-index.sh

  printf '→ migrate feedback canceled index\n'
  ./scripts/migrate-feedback-canceled-index.sh
fi

printf '→ deploy\n'
npx wrangler deploy

printf '→ smoke\n'
# Cloudflare Static Assets can briefly return the old or 404 response after a
# new deployment even when the upload itself succeeded. Retry briefly so an
# otherwise-good deploy is not mislabeled as a failure.
HTML_STATUS="000"
for attempt in $(seq 1 30); do
  HTML_STATUS=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 10 "$URL/" || true)
  [[ "$HTML_STATUS" == "200" ]] && break
  sleep 3
done
[[ "$HTML_STATUS" == "200" ]] || { printf 'SMOKE FAIL: / returned %s after retries\n' "$HTML_STATUS" >&2; exit 1; }
AUTH_STATUS="000"
for attempt in $(seq 1 10); do
  AUTH_STATUS=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 10 -X POST "$URL/actions" -H "content-type: application/json" -d '{"action":"health","args":{}}' || true)
  [[ "$AUTH_STATUS" == "403" ]] && break
  sleep 3
done
[[ "$AUTH_STATUS" == "403" ]] || { printf 'SMOKE FAIL: unauth /actions returned %s (want 403)\n' "$AUTH_STATUS" >&2; exit 1; }
printf '✓ live: %s (html 200, unauth 403)\n' "$URL"
printf '✓ deploy complete\n'
