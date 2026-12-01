#!/usr/bin/env bash
# new-app.sh — run from the TEMPLATE directory (now app-template = launcher).
# Usage: ./scripts/new-app.sh <slug> "<Display Name>" [bootstrap options]
set -euo pipefail
TEMPLATE_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SLUG="${1:-}"
TITLE="${2:-$SLUG}"
if [[ -z "$SLUG" ]]; then
  printf 'usage: ./scripts/new-app.sh <slug> "<Display Name>" [bootstrap options]\n' >&2
  exit 64
fi
shift
if [[ $# -gt 0 ]]; then shift; fi
DEST="$HOME/workspace/$SLUG"
[[ ! -e "$DEST" ]] || { printf 'destination already exists: %s\n' "$DEST" >&2; exit 1; }
mkdir -p "$DEST"
# Copy contents without template git/build/cache state.
tar --exclude=.git --exclude=node_modules --exclude=.wrangler --exclude=client/dist --exclude=.cf-token --exclude=.admin-key \
  --exclude=builds.log --exclude=inflight_ids --exclude=inflight_feedback_ids --exclude=inflight_new_app_ids \
  -C "$TEMPLATE_ROOT" -cf - . | tar --no-same-owner -C "$DEST" -xf -
# Runtime history and ownership always belong to the new app, never the launcher.
: > "$DEST/builds.log"
rm -f "$DEST/inflight_ids" "$DEST/inflight_feedback_ids" "$DEST/inflight_new_app_ids"

# Reset any inherited D1 binding so the clone can never point at the
# template's database: bootstrap.sh only creates a fresh D1 when
# databaseId is REPLACE_ME/empty in app.config.json.
export DEST SLUG
python3 - <<'PY'
import json, re, os
dest = os.environ["DEST"]
cfg_path = os.path.join(dest, "app.config.json")
with open(cfg_path, "r", encoding="utf-8") as f:
    cfg = json.load(f)
# Reset the inherited per-app-DB identity — bootstrap will set
# databaseName/databaseId to the fresh per-app databases
# and assign the clone's full-slug table prefix.
cfg["databaseId"] = "REPLACE_ME"
cfg["databaseName"] = "PENDING-bootstrap"
cfg["tablePrefix"] = ""
with open(cfg_path, "w", encoding="utf-8") as f:
    json.dump(cfg, f, indent=2)
    f.write("\n")
toml_path = os.path.join(dest, "wrangler.toml")
text = open(toml_path, "r", encoding="utf-8").read()
text = re.sub(r'^database_id = ".*?"$', 'database_id = "REPLACE_ME"', text, count=1, flags=re.M)
open(toml_path, "w", encoding="utf-8").write(text)
print("reset inherited database_id -> REPLACE_ME")
PY

# Strip launcher-only feature so clones are clean blanks.
python3 - <<'PY'
import os, pathlib, re
dest = pathlib.Path(os.environ["DEST"])
stripped = 0
for p in dest.rglob("*"):
    if not p.is_file():
        continue
    try:
        txt = p.read_text(encoding='utf-8')
    except:
        continue
    if 'LAUNCHER-ONLY-START' not in txt:
        continue
    out = []
    skipping = False
    # Match only standalone comment markers. String literals in tests may
    # intentionally mention "// LAUNCHER-ONLY-START" and must survive cloning.
    marker_re = re.compile(r'^\s*(?://|--|/\*|\{/\*)\s*LAUNCHER-ONLY-(START|END)\b')
    for line in txt.splitlines(True):
        marker = marker_re.match(line)
        if marker and marker.group(1) == 'START':
            if skipping:
                raise RuntimeError(f'nested launcher marker in {p}')
            skipping = True
            continue
        if marker and marker.group(1) == 'END':
            if not skipping:
                raise RuntimeError(f'unmatched launcher end marker in {p}')
            skipping = False
            continue
        if skipping:
            continue
        out.append(line)
    if skipping:
        raise RuntimeError(f'unclosed launcher marker in {p}')
    new_txt = ''.join(out)
    import re as _re
    new_txt = _re.sub(r'\n{3,}', '\n\n', new_txt)
    if new_txt != txt:
        p.write_text(new_txt, encoding='utf-8')
        print(f"stripped {p.relative_to(dest)}")
        stripped += 1
print(f"strip complete, {stripped} files cleaned")
# Launcher-only explorer fixtures are not part of generated apps.
import shutil
shutil.rmtree(dest / "client" / "public" / "standard-library", ignore_errors=True)
PY

cd "$DEST"
git init -q -b main
git config user.name "Pip (Hatch)"
git config user.email "pip@hatch.local"
printf '✓ created %s (blank, launcher features stripped)\n' "$DEST"
./scripts/bootstrap.sh --slug "$SLUG" --title "$TITLE" "$@"
printf '✓ app repo ready: %s\n' "$DEST"
