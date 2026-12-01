#!/usr/bin/env bash
# Install the app-prefixed sparse cancellation-tombstone index.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TABLE_PREFIX="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("tablePrefix", ""))')"
FEEDBACK_TABLE="${TABLE_PREFIX}feedback"
INDEX_NAME="${TABLE_PREFIX}feedback_canceled_idx"
[[ "$FEEDBACK_TABLE" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { printf 'invalid feedback table name\n' >&2; exit 1; }
[[ "$INDEX_NAME" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { printf 'invalid feedback index name\n' >&2; exit 1; }
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { printf 'missing Cloudflare token\n' >&2; exit 1; }
  CLOUDFLARE_API_TOKEN="$(<.cf-token)"
fi
export CLOUDFLARE_API_TOKEN
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
TABLE_PREFIX="$TABLE_PREFIX" python3 - <<'PY' > "$TMP"
import os
from pathlib import Path
sql = Path("db/feedback-canceled-index-migration.sql").read_text(encoding="utf-8")
print(sql.replace("{{TABLE_PREFIX}}", os.environ["TABLE_PREFIX"]), end="")
PY
wrangler_json_capture "feedback canceled index migration" npx wrangler d1 execute "$DB_NAME" --remote --json --file="$TMP"
[[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; exit "$WRANGLER_JSON_RC"; }
wrangler_json_capture "feedback canceled index verify" npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT name,sql FROM sqlite_master WHERE type='index' AND name='$INDEX_NAME'; PRAGMA index_info('$INDEX_NAME')"
[[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; exit "$WRANGLER_JSON_RC"; }
WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" INDEX_NAME="$INDEX_NAME" python3 - <<'PY'
import json, os
x=json.loads(os.environ["WRANGLER_JSON_OUT"])
row=x[0]["results"][0]
assert row["name"] == os.environ["INDEX_NAME"], x
assert "WHERE summary='__feedback_canceled__'" in row["sql"], row
cols=[r["name"] for r in x[1]["results"]]
assert cols == ["id"], cols
PY
printf '✓ feedback canceled index ready: %s(id)\n' "$INDEX_NAME"
