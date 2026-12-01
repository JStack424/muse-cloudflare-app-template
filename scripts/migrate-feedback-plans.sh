#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
DB_NAME="$(python3 -c 'import json; print(json.load(open("app.config.json"))["databaseName"])')"
TABLE_PREFIX="$(python3 -c 'import json; print(json.load(open("app.config.json")).get("tablePrefix", ""))')"
FEEDBACK_TABLE="${TABLE_PREFIX}feedback"
if [[ ! "$FEEDBACK_TABLE" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
  printf 'invalid feedback table name\n' >&2
  exit 1
fi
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
sql = Path("db/feedback-plans-migration.sql").read_text(encoding="utf-8")
print(sql.replace("{{TABLE_PREFIX}}", os.environ["TABLE_PREFIX"]), end="")
PY

# ALTER ADD COLUMN is intentionally one-time; detect the app-prefixed column
# before executing the otherwise idempotent migration.
HAS_PLAN_ID="$(npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT COUNT(*) AS n FROM pragma_table_info('$FEEDBACK_TABLE') WHERE name='plan_id'" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d[0]["results"][0]["n"])')"
if [[ "$HAS_PLAN_ID" == 1 ]]; then
  sed -i "/ALTER TABLE ${FEEDBACK_TABLE} ADD COLUMN plan_id INTEGER;/d" "$TMP"
fi
npx wrangler d1 execute "$DB_NAME" --remote --file="$TMP" >/dev/null
printf '✓ feedback plan schema ready\n'
