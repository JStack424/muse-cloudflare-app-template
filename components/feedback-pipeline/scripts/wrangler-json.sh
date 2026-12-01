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
  local out_file err_file rc combined
  out_file="$(mktemp "${TMPDIR:-/tmp}/wrangler-json-out.XXXXXX")"
  err_file="$(mktemp "${TMPDIR:-/tmp}/wrangler-json-err.XXXXXX")"

  set +e
  "$@" >"$out_file" 2>"$err_file"
  rc=$?
  set -e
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
      "$@" >"$out_file" 2>"$err_file"
    rc=$?
    set -e
  fi

  # shellcheck disable=SC2034 # sourced helper API: callers consume these globals
  WRANGLER_JSON_OUT="$(cat "$out_file")"
  WRANGLER_JSON_ERR="$(cat "$err_file")"
  # shellcheck disable=SC2034 # sourced helper API: callers inspect the return-code global
  WRANGLER_JSON_RC="$rc"
  rm -f "$out_file" "$err_file"

  if [[ -n "$WRANGLER_JSON_ERR" ]]; then
    printf '%s\n' "$WRANGLER_JSON_ERR" >&2
  fi
}
