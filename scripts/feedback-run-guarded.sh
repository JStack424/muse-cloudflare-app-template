#!/usr/bin/env bash
# Compatibility entry point. New code should call feedback-release.sh.
set -euo pipefail
exec "$(cd "$(dirname "$0")" && pwd)/feedback-release.sh" "$@"
