#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/wrangler-json.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/mock" <<'SH'
#!/usr/bin/env bash
notice=$'\033[33m▲ [WARNING]\033[0m Proxy environment variables detected. We\x27ll use your proxy for fetch requests.'
case "$1" in
  clean) printf '%s\n' '{"ok":true}'; printf '%s\n' "$notice" >&2 ;;
  mixed) printf '%s\n' '{"ok":true}'; printf '%s\n%s\n' "$notice" $'\033[31munknown diagnostic\033[0m' >&2 ;;
  invalid) printf '%s\n' 'not json'; printf '%s\n' "$notice" >&2 ;;
  failed) printf '%s\n' '{"error":true}'; printf '%s\n' "$notice" >&2; exit 7 ;;
  slow) sleep 2 ;;
  slowwarn) printf '%s\n' "$notice" >&2; sleep 2 ;;
esac
SH
chmod +x "$TMP/mock"

wrangler_json_capture clean "$TMP/mock" clean 2>"$TMP/stderr"
[[ "$WRANGLER_JSON_RC" -eq 0 && "$WRANGLER_JSON_OUT" == '{"ok":true}' && -z "$WRANGLER_JSON_ERR" && ! -s "$TMP/stderr" ]]

wrangler_json_capture mixed "$TMP/mock" mixed 2>"$TMP/stderr"
[[ "$WRANGLER_JSON_RC" -eq 0 && "$WRANGLER_JSON_ERR" == 'unknown diagnostic' ]]
[[ "$(cat "$TMP/stderr")" == 'unknown diagnostic' ]]

wrangler_json_capture invalid "$TMP/mock" invalid 2>"$TMP/stderr"
[[ "$WRANGLER_JSON_RC" -eq 0 && "$WRANGLER_JSON_ERR" == *'Proxy environment variables detected.'* ]]

set +e
wrangler_json_capture failed "$TMP/mock" failed 2>"$TMP/stderr"
set -e
[[ "$WRANGLER_JSON_RC" -eq 7 && "$WRANGLER_JSON_ERR" == *'Proxy environment variables detected.'* ]]

set +e
WRANGLER_JSON_TIMEOUT_SECONDS=1 WRANGLER_JSON_RETRY_SLEEP=0 wrangler_json_capture slow "$TMP/mock" slow 2>"$TMP/stderr"
set -e
[[ "$WRANGLER_JSON_RC" -eq 124 && "$WRANGLER_JSON_ERR" == 'command timed out after 1s' ]]

set +e
WRANGLER_JSON_TIMEOUT_SECONDS=1 WRANGLER_JSON_RETRY_SLEEP=0 wrangler_json_capture slowwarn "$TMP/mock" slowwarn 2>"$TMP/stderr"
set -e
[[ "$WRANGLER_JSON_RC" -eq 124 && "$WRANGLER_JSON_ERR" == *'Proxy environment variables detected.'* && "$WRANGLER_JSON_ERR" == *'command timed out after 1s'* ]]

printf 'wrangler-json regression checks passed\n'
