#!/usr/bin/env bash
# Shared capture for Wrangler commands whose stdout must remain machine-readable JSON.
# Usage: wrangler_json_capture <label> <command> [args...]
# Sets WRANGLER_JSON_OUT, WRANGLER_JSON_ERR, and WRANGLER_JSON_RC.
# The current proxy environment is tried first. A fetch/timeout failure gets one
# retry with proxy variables cleared. Stderr is preserved on stderr, never mixed
# into WRANGLER_JSON_OUT.

# Wrangler 4 requires Node 22+, while hook worker shells may still start on the
# system Node 18. Make every sourced helper self-sufficient instead of relying
# on each caller to repair PATH first.
LATEST_NODE_BIN="$(find "$HOME/.nvm/versions/node" -mindepth 2 -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -n 1 || true)"
if [[ -n "$LATEST_NODE_BIN" && -x "$LATEST_NODE_BIN/node" ]]; then
  export PATH="$LATEST_NODE_BIN:$PATH"
fi
unset LATEST_NODE_BIN

wrangler_json_capture() {
  local label="${1:-wrangler}"; shift
  local out_file err_file rc combined timeout_seconds
  timeout_seconds="${WRANGLER_JSON_TIMEOUT_SECONDS:-25}"
  out_file="$(mktemp "${TMPDIR:-/tmp}/wrangler-json-out.XXXXXX")"
  err_file="$(mktemp "${TMPDIR:-/tmp}/wrangler-json-err.XXXXXX")"

  set +e
  timeout "$timeout_seconds" "$@" >"$out_file" 2>"$err_file"
  rc=$?
  set -e
  if [[ "$rc" -eq 124 ]]; then
    printf 'command timed out after %ss\n' "$timeout_seconds" >>"$err_file"
  fi
  combined="$(cat "$out_file" "$err_file")"

  if [[ "$rc" -ne 0 ]] && printf '%s' "$combined" | grep -qiE 'fetch failed|timed out|timeout|ECONN|ENET|EAI_AGAIN'; then
    if [[ -s "$err_file" ]]; then
      printf '[%s] current-proxy attempt failed; retrying without proxy: ' "$label" >&2
      tr '\n' ' ' <"$err_file" | cut -c1-220 >&2
      printf '\n' >&2
    fi
    sleep "${WRANGLER_JSON_RETRY_SLEEP:-2}"
    : >"$out_file"; : >"$err_file"
    set +e
    env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u all_proxy -u ALL_PROXY \
      timeout "$timeout_seconds" "$@" >"$out_file" 2>"$err_file"
    rc=$?
    set -e
    if [[ "$rc" -eq 124 ]]; then
      printf 'command timed out after %ss\n' "$timeout_seconds" >>"$err_file"
    fi
  fi

  # shellcheck disable=SC2034 # sourced helper API: callers consume these globals
  WRANGLER_JSON_OUT="$(cat "$out_file")"
  WRANGLER_JSON_ERR="$(cat "$err_file")"
  # shellcheck disable=SC2034 # sourced helper API: callers inspect the return-code global
  WRANGLER_JSON_RC="$rc"
  rm -f "$out_file" "$err_file"

  # Wrangler reports configured proxy use as a yellow WARNING on stderr even
  # when the request succeeded. Suppress only that exact informational line,
  # and only after exit 0 plus valid JSON stdout. Preserve every unknown line.
  local filter_proxy_notice=0
  if [[ "$WRANGLER_JSON_RC" -eq 0 ]] && WRANGLER_JSON_OUT="$WRANGLER_JSON_OUT" python3 -c 'import json,os; json.loads(os.environ["WRANGLER_JSON_OUT"])' >/dev/null 2>&1; then
    filter_proxy_notice=1
  fi
  WRANGLER_JSON_ERR="$(WRANGLER_JSON_ERR="$WRANGLER_JSON_ERR" FILTER_PROXY_NOTICE="$filter_proxy_notice" python3 - <<'PY'
import os,re
text=re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', os.environ.get('WRANGLER_JSON_ERR',''))
notice="Proxy environment variables detected. We'll use your proxy for fetch requests."
lines=text.splitlines()
if os.environ.get('FILTER_PROXY_NOTICE') == '1':
    lines=[line for line in lines if notice not in line]
print('\n'.join(lines), end='')
PY
)"

  if [[ -n "$WRANGLER_JSON_ERR" ]]; then
    printf '%s\n' "$WRANGLER_JSON_ERR" >&2
  fi
}
