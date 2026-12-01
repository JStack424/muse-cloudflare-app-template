#!/usr/bin/env bash
# Install the app-prefixed status/FIFO queue index. The SQL is idempotent so
# interrupted releases and normal replay are safe.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./scripts/wrangler-json.sh
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TABLE_PREFIX="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("tablePrefix", ""))')"
FEEDBACK_TABLE="${TABLE_PREFIX}feedback"
INDEX_NAME="${TABLE_PREFIX}feedback_queue_idx"
[[ "$FEEDBACK_TABLE" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { printf 'invalid feedback table name\n' >&2; exit 1; }
[[ "$INDEX_NAME" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { printf 'invalid feedback index name\n' >&2; exit 1; }
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  [[ -f .cf-token ]] || { printf 'missing Cloudflare token\n' >&2; exit 1; }
  CLOUDFLARE_API_TOKEN="$(cat .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
TABLE_PREFIX="$TABLE_PREFIX" python3 - <<'PY' > "$TMP"
import os
from pathlib import Path
sql = Path("db/feedback-queue-index-migration.sql").read_text(encoding="utf-8")
print(sql.replace("{{TABLE_PREFIX}}", os.environ["TABLE_PREFIX"]), end="")
PY
wrangler_json_capture "feedback queue index migration" npx wrangler d1 execute "$DB_NAME" --remote --json --file="$TMP"
[[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; exit "$WRANGLER_JSON_RC"; }
wrangler_json_capture "feedback queue index verify" npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT name FROM pragma_index_list('$FEEDBACK_TABLE') WHERE name='$INDEX_NAME'; PRAGMA index_info('$INDEX_NAME')"
[[ "$WRANGLER_JSON_RC" == 0 ]] || { printf '%s\n' "$WRANGLER_JSON_ERR" >&2; exit "$WRANGLER_JSON_RC"; }
WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" INDEX_NAME="$INDEX_NAME" python3 - <<'PY'
import json, os
x=json.loads(os.environ["WRANGLER_JSON_OUT"])
assert x[0]["results"] == [{"name": os.environ["INDEX_NAME"]}], x
cols=[r["name"] for r in x[1]["results"]]
assert cols == ["status", "id"], cols
PY
printf '✓ feedback queue index ready: %s(status,id)\n' "$INDEX_NAME"
