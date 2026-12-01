#!/usr/bin/env bash
set -euo pipefail
trap 'rc=$?; if [[ $- == *e* ]]; then printf "feedback status CAS regression failed at line %s (rc=%s): %s\n" "$LINENO" "$rc" "$BASH_COMMAND" >&2; fi' ERR
# Release runs intentionally export per-row completion summaries. This isolated
# regression supplies its own cases and must not inherit release-only inputs.
unset FEEDBACK_SUMMARIES_JSON FEEDBACK_EXPECT_STATUS FEEDBACK_REQUIRE_CHANGED
unset TEST_CHANGED TEST_CURL_FAIL TEST_WRANGLER_CHANGED TEST_PROXY_RETRY TEST_SQL_LOG TEST_PAYLOAD_LOG
unset NEW_APP_EXPECT_STATUS NEW_APP_REQUIRE_CHANGED
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
HOME="$TMP/home"; export HOME
# These are local fake-Wrangler checks. Keep production's 25s network timeout,
# but do not let fleet-wide CPU contention expire a shell stub before it runs.
WRANGLER_JSON_TIMEOUT_SECONDS=120; export WRANGLER_JSON_TIMEOUT_SECONDS
mkdir -p "$HOME" "$TMP/repo/scripts" "$TMP/bin"
printf token > "$TMP/repo/.cf-token"
cp "$ROOT/scripts/feedback-status.sh" "$ROOT/scripts/new-app-status.sh" "$ROOT/scripts/wrangler-json.sh" "$TMP/repo/scripts/"
chmod +x "$TMP/repo/scripts/feedback-status.sh" "$TMP/repo/scripts/new-app-status.sh" "$TMP/repo/scripts/wrangler-json.sh"
printf '%s\n' '{"databaseName":"test-db","tablePrefix":"app_template_","appUrl":"https://test.invalid"}' > "$TMP/repo/app.config.json"
cat > "$TMP/bin/curl" <<'SH'
#!/usr/bin/env bash
if [[ "${TEST_CURL_FAIL:-0}" == 1 ]]; then exit 1; fi
while (( $# )); do
  if [[ "$1" == "-d" ]]; then shift; printf '%s\n' "${1:-}" > "${TEST_PAYLOAD_LOG:-/dev/null}"; fi
  shift || true
done
printf '{"data":{"ok":true,"changed":%s}}\n' "${TEST_CHANGED:-0}"
SH
chmod +x "$TMP/bin/curl"

# Atomic completion losing any chosen row is represented by changed=0.
set +e
PATH="$TMP/bin:$PATH" TEST_CHANGED=0 FEEDBACK_SUMMARIES_JSON='{"7":"Shipped request seven"}' FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 "$TMP/repo/scripts/feedback-status.sh" 7 completed >"$TMP/out" 2>"$TMP/err"
rc=$?
set -e
[[ "$rc" -eq 10 ]]
grep -q 'compare-and-swap lost' "$TMP/err"

# One Worker request carries exact all-row semantics and a summary per id.
TEST_PAYLOAD_LOG="$TMP/payload" PATH="$TMP/bin:$PATH" TEST_CHANGED=2 FEEDBACK_SUMMARIES_JSON='{"7":"Shipped request seven","8":"Shipped request eight"}' FEEDBACK_EXPECT_STATUS=seen FEEDBACK_REQUIRE_CHANGED=1 "$TMP/repo/scripts/feedback-status.sh" 7,8 completed | grep -qx 'changed 2 via app action'
grep -q '"requireAll": true' "$TMP/payload"
grep -q '"summaries"' "$TMP/payload"
grep -q 'Shipped request seven' "$TMP/payload"
grep -q 'Shipped request eight' "$TMP/payload"

# The Wrangler fallback carries the equivalent count predicate inside the same
# UPDATE. If one sibling advanced, SQLite changes zero rows rather than a subset.
cat > "$TMP/bin/npx" <<'SH'
#!/usr/bin/env bash
if [[ "${TEST_PROXY_RETRY:-0}" == 1 && -n "${http_proxy:-}${https_proxy:-}${HTTP_PROXY:-}${HTTPS_PROXY:-}" ]]; then
  printf 'fetch failed through current proxy\n' >&2
  exit 7
fi
for ((i=1;i<=$#;i++)); do
  if [[ "${!i}" == "--command" ]]; then j=$((i+1)); printf '%s\n' "${!j}" > "$TEST_SQL_LOG"; fi
done
printf 'wrangler warning: proxy environment variables detected\n' >&2
if [[ -n "${TEST_RETURN_ID:-}" ]]; then
  printf '[{"results":[{"id":%s}],"meta":{"changes":%s}}]\n' "$TEST_RETURN_ID" "${TEST_WRANGLER_CHANGED:-0}"
else
  count="${TEST_RETURN_COUNT:-${TEST_WRANGLER_CHANGED:-0}}"
  rows=""
  for ((n=1;n<=count;n++)); do
    [[ -z "$rows" ]] || rows+=','
    rows+="{\"id\":$n}"
  done
  printf '[{"results":[%s],"meta":{"changes":%s}}]\n' "$rows" "${TEST_WRANGLER_CHANGED:-0}"
fi
SH
chmod +x "$TMP/bin/npx"
set +e
TEST_CURL_FAIL=1 TEST_SQL_LOG="$TMP/sql" PATH="$TMP/bin:$PATH" FEEDBACK_EXPECT_STATUS=planning FEEDBACK_REQUIRE_CHANGED=1 "$TMP/repo/scripts/feedback-status.sh" 7,8 pending >"$TMP/fallback-out" 2>"$TMP/fallback-err"
rc=$?
set -e
if [[ "$rc" -ne 10 ]]; then
  printf 'expected fallback CAS exit 10, got %s\nstdout:\n' "$rc" >&2
  cat "$TMP/fallback-out" >&2 || true
  printf 'stderr:\n' >&2
  cat "$TMP/fallback-err" >&2 || true
  exit 1
fi
grep -q 'SELECT COUNT(\*) FROM app_template_feedback WHERE id IN (7,8) AND status=' "$TMP/sql"
grep -q '=2' "$TMP/sql"

# Pending is a valid exact-CAS source state. Wrangler warnings stay on stderr,
# valid JSON stays parseable on stdout, and pending -> planning reports changes.
TEST_CURL_FAIL=1 TEST_WRANGLER_CHANGED=2 TEST_SQL_LOG="$TMP/pending-sql" PATH="$TMP/bin:$PATH" \
  FEEDBACK_EXPECT_STATUS=pending FEEDBACK_REQUIRE_CHANGED=1 \
  "$TMP/repo/scripts/feedback-status.sh" 7,8 planning >"$TMP/pending-out" 2>"$TMP/pending-err"
grep -q 'status IS NULL OR status=' "$TMP/pending-sql"
grep -q 'meta.*changes.*2' "$TMP/pending-out"
grep -q 'wrangler warning' "$TMP/pending-err"

# The launcher helper has the same clean stdout/stderr contract and exact count.
http_proxy=http://proxy.invalid TEST_PROXY_RETRY=1 WRANGLER_JSON_RETRY_SLEEP=0 TEST_WRANGLER_CHANGED=2 TEST_RETURN_ID=12 TEST_SQL_LOG="$TMP/new-app-sql" PATH="$TMP/bin:$PATH" \
  NEW_APP_EXPECT_STATUS=pending NEW_APP_REQUIRE_CHANGED=1 \
  "$TMP/repo/scripts/new-app-status.sh" 12 batching >"$TMP/new-app-out" 2>"$TMP/new-app-err"
grep -q 'app_template_new_app_requests' "$TMP/new-app-sql"
grep -q 'RETURNING id' "$TMP/new-app-sql"
grep -qx 'updated 1 launcher row(s)' "$TMP/new-app-out"
grep -q 'wrangler warning' "$TMP/new-app-err"

printf 'feedback status CAS regression checks passed\n'
