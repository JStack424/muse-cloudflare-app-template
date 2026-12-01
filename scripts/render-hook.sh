#!/usr/bin/env bash
# Render the Hatch polling script for this app into ~/hooks/scripts/.
# Then add it with the hooks tool from the newly created app chat (see HOOK_SETUP.md).
set -euo pipefail
cd "$(dirname "$0")/.."
HOOK_ID="${1:-$(python3 -c 'import json; print(json.load(open("app.config.json"))["slug"])')}-feedback"
OUT="$HOME/hooks/scripts/${HOOK_ID}.sh"
mkdir -p "$HOME/hooks/scripts"
python3 - "$OUT" "$HOOK_ID" <<'PY'
import json, sys
out, hook_id = sys.argv[1], sys.argv[2]
with open('app.config.json', 'r', encoding='utf-8') as f:
    cfg = json.load(f)
text = open('templates/feedback-watcher.template.sh', 'r', encoding='utf-8').read()
prefix = cfg.get('tablePrefix', '')
replacements = {
    '__REPO_PATH__': cfg.get('repoPath', '$HOME/workspace/' + cfg['slug']),
    '__DATABASE_NAME__': cfg['databaseName'],
    '__FEEDBACK_TABLE__': f'{prefix}feedback',
    '__NEW_APP_TABLE__': f'{prefix}new_app_requests',
    '__APP_SLUG__': cfg['slug'],
    '__WORKER_SUBDOMAIN__': cfg.get('workerSubdomain', '<your-subdomain>'),
    '__APP_TITLE__': cfg['displayName'],
    '__APP_NAME__': cfg['displayName'],
    '__HOOK_ID__': hook_id,
}
for old, new in replacements.items():
    text = text.replace(old, new)
with open(out, 'w', encoding='utf-8') as f:
    f.write(text)
PY
chmod +x "$OUT"
printf '%s\n' "$OUT"
