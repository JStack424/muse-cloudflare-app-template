#!/usr/bin/env bash
# bootstrap.sh — personalize a copied template, provision ITS OWN fresh
# Cloudflare D1 databases (one for feedback/requests, one for app data) and
# a private R2 attachments bucket, install personal passphrases, and
# optionally deploy it.
#
# Default world (public template): every app gets FRESH per-app D1
# databases — `<slug>-requests` and `<slug>-data` — whose IDs bootstrap
# writes into wrangler.toml + app.config.json. No shared databases, no
# fleet control plane, nothing of another person's account is referenced.
#
# Fleet opt-in only: `--shared-db` keeps the old consolidated behavior
# (per-app tables inside shared fleet databases + a watch_registry row).
# That path exists for fleets that already run shared DBs; it is not the
# default and a new user never needs it.
set -euo pipefail
cd "$(dirname "$0")/.."

usage() {
  cat >&2 <<'USAGE'
Usage: ./scripts/bootstrap.sh --slug <name> --title "<Display Name>" [options]

Options:
  --keys-file <path>      JSON map of passphrase → person id (required unless --skip-cloud)
  --token-file <path>     local Cloudflare API token file (default: .cf-token)
  --account-id <id>     Cloudflare account ID (default: CLOUDFLARE_ACCOUNT_ID
                          env, else wrangler resolves it; pass this when the
                          token can see more than one account)
  --subdomain <name>      Cloudflare Workers subdomain for the app URL
                          (default: prompt when interactive, otherwise <your-subdomain>)
  --url <https-url>       public app URL (default: https://<slug>.<subdomain>.workers.dev)
  --admin-who <id>        admin person id, comma-separated for several
                          (default: first person in --keys-file, else "owner")
  --access-mode <mode>    public, shared, or private (default: shared)
  --install-prompt <on|off>
                          show the Home Screen install prompt (default: on)
  --shared-db             fleet-only: use shared D1 databases instead of fresh
                          per-app ones (requires --shared-requests-db)
  --shared-requests-db <name-or-id>
                          shared requests database (fleet --shared-db only)
  --shared-data-db <name-or-id>
                          shared app-data database (fleet --shared-db only)
  --skip-cloud            personalize and local-test only; do not create/deploy cloud resources
  --dry-run               print the planned local changes and exit
USAGE
  exit 64
}

SLUG=""
TITLE=""
KEYS_FILE=""
TOKEN_FILE=""
ACCOUNT_ID=""
SUBDOMAIN=""
APP_URL=""
ADMIN_WHO_ARG=""
ACCESS_MODE="shared"
INSTALL_PROMPT="on"
SHARED_DB=0
SHARED_REQUESTS_DB=""
SHARED_DATA_DB=""
SKIP_CLOUD=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --slug) SLUG="${2:-}"; shift 2 ;;
    --title) TITLE="${2:-}"; shift 2 ;;
    --keys-file) KEYS_FILE="${2:-}"; shift 2 ;;
    --token-file) TOKEN_FILE="${2:-}"; shift 2 ;;
    --account-id) ACCOUNT_ID="${2:-}"; shift 2 ;;
    --subdomain) SUBDOMAIN="${2:-}"; shift 2 ;;
    --url) APP_URL="${2:-}"; shift 2 ;;
    --admin-who) ADMIN_WHO_ARG="${2:-}"; shift 2 ;;
    --access-mode) ACCESS_MODE="${2:-}"; shift 2 ;;
    --install-prompt) INSTALL_PROMPT="${2:-}"; shift 2 ;;
    --shared-db) SHARED_DB=1; shift ;;
    --shared-requests-db) SHARED_REQUESTS_DB="${2:-}"; shift 2 ;;
    --shared-data-db) SHARED_DATA_DB="${2:-}"; shift 2 ;;
    --skip-cloud) SKIP_CLOUD=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) printf 'unknown option: %s\n' "$1" >&2; usage ;;
  esac
done

[[ -n "$SLUG" ]] || usage
[[ "$SLUG" =~ ^[a-z0-9][a-z0-9-]{1,62}$ ]] || { printf 'invalid slug: %s\n' "$SLUG" >&2; exit 1; }
[[ "$ACCESS_MODE" =~ ^(public|shared|private)$ ]] || { printf 'invalid access mode: %s (want public, shared, or private)\n' "$ACCESS_MODE" >&2; exit 1; }
[[ "$INSTALL_PROMPT" =~ ^(on|off)$ ]] || { printf 'invalid install prompt: %s (want on or off)\n' "$INSTALL_PROMPT" >&2; exit 1; }
if [[ $SHARED_DB -eq 1 && -z "$SHARED_REQUESTS_DB" ]]; then
  printf 'ERROR: --shared-db requires --shared-requests-db <name-or-id>\n' >&2
  exit 1
fi
TITLE="${TITLE:-$SLUG}"
# Full-slug prefix, '-' -> '_' + trailing underscore. Same in both modes:
# in a shared DB it isolates the app's tables; in a per-app DB it is
# harmless and keeps schema, watcher, and worker identical everywhere.
TABLE_PREFIX="$(printf '%s' "$SLUG" | tr '-' '_')_"
# Workers subdomain: explicit flag wins; otherwise ask when interactive,
# otherwise keep the <your-subdomain> placeholder (set it with --subdomain
# or --url before deploying). There is no default subdomain — a public
# template must never point at someone else's workers.dev namespace.
if [[ -z "$SUBDOMAIN" ]]; then
  if [[ -t 0 ]]; then
    printf 'Cloudflare Workers subdomain (e.g. yourname — the app will live at https://%s.<subdomain>.workers.dev): ' "$SLUG" >&2
    read -r SUBDOMAIN || true
  fi
  SUBDOMAIN="${SUBDOMAIN:-<your-subdomain>}"
fi
APP_URL="${APP_URL:-https://${SLUG}.${SUBDOMAIN}.workers.dev}"
# Fresh per-app database names (default mode). The shared mode below
# overrides these with the fleet database names.
REQUESTS_DB_NAME="${SLUG}-requests"
DATA_DB_NAME="${SLUG}-data"
if [[ $SHARED_DB -eq 1 ]]; then
  REQUESTS_DB_NAME="$SHARED_REQUESTS_DB"
  DATA_DB_NAME="$SHARED_DATA_DB"
fi
# Admin identity: explicit flag wins; otherwise the first person in the
# keys file (conventionally the owner); otherwise a placeholder the owner
# replaces before deploying.
ADMIN_WHO="$ADMIN_WHO_ARG"
if [[ -z "$ADMIN_WHO" && -n "$KEYS_FILE" && -f "$KEYS_FILE" ]]; then
  ADMIN_WHO="$(python3 - "$KEYS_FILE" <<'PY'
import json, sys
with open(sys.argv[1], 'r', encoding='utf-8') as f:
    raw = json.load(f)
obj = raw.get('keys', raw) if isinstance(raw, dict) else {}
print(next(iter(obj.values()), 'owner') if isinstance(obj, dict) and obj else 'owner')
PY
)"
fi
ADMIN_WHO="${ADMIN_WHO:-owner}"

if [[ $DRY_RUN -eq 1 ]]; then
  printf 'slug=%s\ntitle=%s\ntable_prefix=%s\nurl=%s\nsubdomain=%s\nadmin_who=%s\naccess_mode=%s\ninstall_prompt=%s\nshared_db=%s\nrequests_db=%s\ndata_db=%s\nkeys_file=%s\ntoken_file=%s\nskip_cloud=%s\n' "$SLUG" "$TITLE" "$TABLE_PREFIX" "$APP_URL" "$SUBDOMAIN" "$ADMIN_WHO" "$ACCESS_MODE" "$INSTALL_PROMPT" "$SHARED_DB" "$REQUESTS_DB_NAME" "$DATA_DB_NAME" "${KEYS_FILE:-<none>}" "${TOKEN_FILE:-<auto>}" "$SKIP_CLOUD"
  exit 0
fi

python3 - "$SLUG" "$TITLE" "$TABLE_PREFIX" "$APP_URL" "$ACCESS_MODE" "$INSTALL_PROMPT" "$SHARED_DB" "$REQUESTS_DB_NAME" "$DATA_DB_NAME" "$SUBDOMAIN" "$ADMIN_WHO" <<'PY'
import json, os, re, sys
slug, title, table_prefix, app_url, access_mode, install_prompt, shared_db, requests_db_name, data_db_name, subdomain, admin_who = sys.argv[1:12]
shared_db = shared_db == "1"
show_install_prompt = install_prompt == "on"

with open('package.json', 'r', encoding='utf-8') as f:
    pkg = json.load(f)
pkg['name'] = slug
with open('package.json', 'w', encoding='utf-8') as f:
    json.dump(pkg, f, indent=2)
    f.write('\n')

with open('app.config.json', 'r', encoding='utf-8') as f:
    cfg = json.load(f)
# The public template defaults to fresh per-app D1 databases; the shared
# fleet databases are only used when --shared-db was passed (fleet-only).
# Old shared-* keys are dropped in per-app mode so no other account's
# database IDs can linger in the config.
cfg.pop('sharedRequestsDb', None)
cfg.pop('sharedDataDb', None)
cfg.update({
    'slug': slug,
    'displayName': title,
    'deployMode': 'shared-db' if shared_db else 'per-app-db',
    'tablePrefix': table_prefix,
    # Per-app mode: the requests database is the fresh `<slug>-requests` D1
    # created below; its ID is written back after provisioning (REPLACE_ME
    # until then). Shared mode: the fleet requests database, named by flag;
    # its ID is resolved and written back the same way below.
    'databaseName': requests_db_name,
    'databaseId': 'REPLACE_ME',
    'dataDatabaseName': data_db_name,
    'dataDatabaseId': 'REPLACE_ME',
    'workerSubdomain': subdomain,
    'appUrl': app_url,
    'repoPath': os.path.abspath('.'),
    'accessMode': access_mode,
    'showInstallPrompt': show_install_prompt,
})
with open('app.config.json', 'w', encoding='utf-8') as f:
    json.dump(cfg, f, indent=2)
    f.write('\n')

# wrangler.toml: worker name + bindings. REQUESTS_DB is the database the
# feedback loop reads and writes; DB is the app's own data database.
# Per-app mode writes the fresh names with REPLACE_ME IDs (provisioning
# fills in the real IDs below); shared mode writes the fleet names/IDs.
path = 'wrangler.toml'
text = open(path, 'r', encoding='utf-8').read()
text = re.sub(r'^name = ".*?"$', f'name = "{slug}"', text, count=1, flags=re.M)
d1_block = (
    '[[d1_databases]]\n'
    'binding = "REQUESTS_DB"\n'
    f'database_name = "{requests_db_name}"\n'
    'database_id = "REPLACE_ME"'
)
if data_db_name:
    d1_block += (
        '\n\n[[d1_databases]]\n'
        'binding = "DB"\n'
        f'database_name = "{data_db_name}"\n'
        'database_id = "REPLACE_ME"'
    )
# Replace only the contiguous D1 blocks. Do not consume later R2, Durable
# Object, migration, or vars sections — those are all base app behaviors too.
d1_matches = list(re.finditer(
    r'(?ms)^\[\[d1_databases\]\]\s*\n(?:(?!^\[\[|^\[[^\[]).)*(?=^\[\[|^\[[^\[]|\Z)',
    text,
))
if not d1_matches:
    raise SystemExit('wrangler.toml has no d1_databases block')
start, end = d1_matches[0].start(), d1_matches[-1].end()
text = text[:start] + d1_block + '\n\n' + text[end:]
# Every app gets a dedicated private R2 intake bucket for wand attachments.
# Keeping the bucket per app preserves a hard storage boundary between clones.
text = re.sub(
    r'(?ms)(\[\[r2_buckets\]\]\s*\nbinding = "FEEDBACK_ATTACHMENTS"\s*\nbucket_name = ")[^"]+("\s*)',
    lambda m: m.group(1) + f'{slug}-feedback-attachments' + m.group(2),
    text,
    count=1,
)
# [vars] TABLE_PREFIX drives the worker's full-slug table names.
if re.search(r'^TABLE_PREFIX = ', text, flags=re.M):
    text = re.sub(r'^TABLE_PREFIX = ".*?"$', f'TABLE_PREFIX = "{table_prefix}"', text, count=1, flags=re.M)
elif re.search(r'^\[vars\]\s*$', text, flags=re.M):
    text = re.sub(r'(?m)^\[vars\]\s*$', f'[vars]\nTABLE_PREFIX = "{table_prefix}"', text, count=1)
else:
    text = text.rstrip() + f'\n\n[vars]\nTABLE_PREFIX = "{table_prefix}"\n'
# ADMIN_WHO is the worker's admin allowlist (comma-separated person ids).
# It comes from --admin-who, else the first person in the keys file.
if re.search(r'^ADMIN_WHO = ', text, flags=re.M):
    text = re.sub(r'^ADMIN_WHO = ".*?"$', f'ADMIN_WHO = "{admin_who}"', text, count=1, flags=re.M)
elif re.search(r'^\[vars\]\s*$', text, flags=re.M):
    text = re.sub(r'(?m)^\[vars\]\s*$', f'[vars]\nADMIN_WHO = "{admin_who}"', text, count=1)
else:
    text = text.rstrip() + f'\n\n[vars]\nADMIN_WHO = "{admin_who}"\n'
open(path, 'w', encoding='utf-8').write(text)

path = 'client/index.html'
text = open(path, 'r', encoding='utf-8').read()
text = re.sub(r'<title>.*?</title>', f'<title>{title.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")}</title>', text, count=1)
text = re.sub(r'(name="apple-mobile-web-app-title" content=").*?(")', lambda m: m.group(1) + title + m.group(2), text, count=1)
open(path, 'w', encoding='utf-8').write(text)

# Stamp BOTH manifests: client/manifest.webmanifest is the bundled one
# (what iOS add-to-home-screen actually reads); client/public/ is a static copy.
for path in ('client/manifest.webmanifest', 'client/public/manifest.webmanifest'):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            mf = json.load(f)
        mf['name'] = title
        # Home-screen icon label: try to fit iOS's short-line limit
        mf['short_name'] = title if len(title) <= 12 else title.split()[0]
        mf['description'] = f'{title} — built with Pip'
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(mf, f, separators=(',', ':'))
            f.write('\n')
    except FileNotFoundError:
        pass

path = 'client/src/App.tsx'
text = open(path, 'r', encoding='utf-8').read()
text = re.sub(r'export const APP_TITLE = ".*?";', 'export const APP_TITLE = %s;' % json.dumps(title), text, count=1)
open(path, 'w', encoding='utf-8').write(text)

path = 'worker/src/index.ts'
text = open(path, 'r', encoding='utf-8').read()
text = re.sub(r'export const APP_SLUG = ".*?";', 'export const APP_SLUG = %s;' % json.dumps(slug), text, count=1)
open(path, 'w', encoding='utf-8').write(text)

path = 'client/src/app-mode.ts'
text = open(path, 'r', encoding='utf-8').read()
text = re.sub(r'export const APP_ACCESS_MODE: AppAccessMode = ".*?";', f'export const APP_ACCESS_MODE: AppAccessMode = {json.dumps(access_mode)};', text, count=1)
text = re.sub(r'export const SHOW_INSTALL_PROMPT = (?:true|false);', f'export const SHOW_INSTALL_PROMPT = {str(show_install_prompt).lower()};', text, count=1)
open(path, 'w', encoding='utf-8').write(text)

mode_guidance = {
    'public': 'The main experience is visible without signing in. Keep visitor-facing content public; put editing, feedback, and other owner controls behind the subtle Owner login.',
    'shared': 'The whole app is passphrase-gated. Invited collaborators are peers and may use the app controls after signing in.',
    'private': 'The whole app is passphrase-gated immediately and intended for one owner. Do not add user-account UI unless explicitly requested.',
}[access_mode]
with open('APP_SETUP.md', 'w', encoding='utf-8') as f:
    f.write(f'''# App setup\n\nThis document records app-specific product decisions selected when the app was created. It is durable project policy, not starter copy. Read it before planning or applying app-wide or fleet-wide changes.\n\n- Access mode: **{access_mode}**\n- Home Screen install prompt: **{install_prompt}**\n\n{mode_guidance}\n\n## Install-prompt invariant\n\nThe human-readable choice above and `showInstallPrompt` in `app.config.json` are the durable sources of truth. Fleet-wide work may improve the install-prompt implementation only when this app's choice is **on**. It must never turn an **off** choice on, add an install gate to this app, or treat a fleet standard as permission to change the choice. Only a later user request explicitly targeting this app may change it.\n\nThese choices were selected in App Template and applied deterministically by `scripts/bootstrap.sh`. Preserve them unless the user explicitly asks to change this app's setup. If this document and `app.config.json` ever disagree, do not enable the feature; stop and reconcile the mismatch first.\n''')
PY

printf '→ install\n'
bun install

# A clone must never reach its first deploy with App Template's inherited art.
# Install a deterministic, slug-specific icon now; the creation worker may
# replace it with generated artwork later through the same verified helper.
printf '→ install unique starter icon\n'
bun ./scripts/install-app-icon.mjs --slug "$SLUG" --title "$TITLE"
bun ./scripts/install-app-icon.mjs --verify --slug "$SLUG"

# Every generated app gets a repo-local commit identity; no global git config
# or prior repo initialization is assumed on a fresh copy.
[[ -d .git ]] || git init -q -b main
git config user.name "Pip (Hatch)"
git config user.email "pip@hatch.local"

# Commit the personalized starting point BEFORE the local checks: the
# watcher/release regression tests resolve HEAD (feedback-release records
# the landed commit), so the gate below needs a commit to exist. Without
# this, every fresh clone failed its own bootstrap gate on that one test.
# The post-check commit below stays as the rollback-safe checkpoint and is
# a no-op when the checks change nothing tracked.
git add -A
if ! git diff --cached --quiet; then
  git commit -m "chore: initialize $SLUG"
fi

printf '→ local checks\n'
printf 'export const APP_VERSION = "bootstrap-local";\n' > client/src/version.ts
printf 'export const APP_VERSION = "bootstrap-local";\n' > worker/src/version.ts
npx tsc --noEmit
bun test test/actions.test.ts
bun run build:client

# Commit before any cloud work so the personalized starting point is always
# rollback-safe even if authentication/provisioning fails.
git add -A
if ! git diff --cached --quiet; then
  git commit -m "chore: initialize $SLUG"
fi

if [[ $SKIP_CLOUD -eq 1 ]]; then
  printf '✓ local app is personalized and checks pass (cloud setup skipped).\n'
  exit 0
fi

if [[ -z "$KEYS_FILE" ]]; then
  printf 'ERROR: --keys-file is required for a public app so feedback remains scoped per person.\n' >&2
  exit 1
fi
[[ -f "$KEYS_FILE" ]] || { printf 'ERROR: keys file not found: %s\n' "$KEYS_FILE" >&2; exit 1; }
KEYS_JSON="$(python3 - "$KEYS_FILE" <<'PY'
import json, re, sys
path = sys.argv[1]
with open(path, 'r', encoding='utf-8') as f:
    raw = json.load(f)
# Accept either {"keys": {...}} or the raw map.
obj = raw.get('keys', raw) if isinstance(raw, dict) else None
if not isinstance(obj, dict) or not obj:
    raise SystemExit('keys file must contain an object: {passphrase: person-id}')
out = {}
for phrase, who in obj.items():
    p = str(phrase).strip()
    w = str(who).strip().lower()
    if not p or not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,31}', w):
        raise SystemExit('invalid passphrase/person pair: %r -> %r' % (phrase, who))
    out[p] = w
print(json.dumps(out, separators=(',', ':')))
PY
)"

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  if [[ -n "$TOKEN_FILE" ]]; then
    cp "$TOKEN_FILE" .cf-token
  elif [[ -f .cf-token ]]; then
    TOKEN_FILE=".cf-token"
  else
    printf 'ERROR: no CLOUDFLARE_API_TOKEN and no token file at .cf-token\n' >&2
    exit 1
  fi
  CLOUDFLARE_API_TOKEN="$(tr -d '[:space:]' < .cf-token)"
fi
export CLOUDFLARE_API_TOKEN
# Pin the Cloudflare account when given: a token that can see more than one
# account makes wrangler refuse to choose in non-interactive mode, so
# multi-account users pass --account-id (or set CLOUDFLARE_ACCOUNT_ID).
if [[ -n "$ACCOUNT_ID" ]]; then
  export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"
fi

# Provision the private attachment bucket before the first deploy. A retry after
# a partial bootstrap is safe: Cloudflare reports an existing bucket and the
# script continues, while every other creation failure stays visible.
R2_BUCKET="${SLUG}-feedback-attachments"
printf '→ private feedback attachments: %s\n' "$R2_BUCKET"
R2_CREATE_LOG="$(mktemp)"
if ! npx wrangler r2 bucket create "$R2_BUCKET" >"$R2_CREATE_LOG" 2>&1; then
  if ! grep -qiE 'already exists|already been taken' "$R2_CREATE_LOG"; then
    cat "$R2_CREATE_LOG" >&2
    rm -f "$R2_CREATE_LOG"
    exit 1
  fi
fi
rm -f "$R2_CREATE_LOG"

# Resolve a D1 database name-or-id to its UUID (wrangler.toml needs the UUID;
# `wrangler d1 execute` accepts either). A bare UUID passes through.
d1_uuid() {
  local want="$1"
  if [[ "$want" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; then
    printf '%s' "$want"
    return 0
  fi
  npx wrangler d1 list --json 2>/dev/null | python3 -c 'import json,sys; want=sys.argv[1]; dbs=json.load(sys.stdin); print(next((d["uuid"] for d in dbs if d.get("name")==want), ""))' "$want"
}

# Create a D1 database and print its UUID. `wrangler d1 create` has no
# --json flag in wrangler 4.x; its text output embeds the database_id either
# as a JSON snippet ("database_id": "<uuid>") or a TOML snippet
# (database_id = "<uuid>"), depending on the wrangler version — match both.
d1_create_uuid() {
  local name="$1"
  npx wrangler d1 create "$name" 2>/dev/null | python3 -c 'import re,sys; m=re.search(r"database_id[^0-9a-f]*\"([0-9a-f-]{36})\"", sys.stdin.read()); print(m.group(1) if m else "")'
}

# Write the resolved database IDs into wrangler.toml + app.config.json so
# the deploy below (and every later deploy) binds the right databases.
write_db_ids() {
  local requests_id="$1" data_id="$2"
  python3 - "$requests_id" "$data_id" <<'PY'
import json, re, sys
requests_id, data_id = sys.argv[1], sys.argv[2]
with open('app.config.json', 'r', encoding='utf-8') as f:
    cfg = json.load(f)
cfg['databaseId'] = requests_id
cfg['dataDatabaseId'] = data_id
with open('app.config.json', 'w', encoding='utf-8') as f:
    json.dump(cfg, f, indent=2)
    f.write('\n')
text = open('wrangler.toml', 'r', encoding='utf-8').read()
# Replace the two REPLACE_ME ids in binding order: REQUESTS_DB first, DB second.
ids = iter([requests_id, data_id])
text = re.sub(r'database_id = "REPLACE_ME"', lambda m: f'database_id = "{next(ids)}"', text, count=2)
open('wrangler.toml', 'w', encoding='utf-8').write(text)
PY
}

DB_NAME="$REQUESTS_DB_NAME"
if [[ $SHARED_DB -eq 1 ]]; then
  # Fleet-only: resolve the shared database names to UUIDs and bind them.
  # No databases are created here; the fleet already owns them.
  printf '→ shared databases (fleet mode): %s\n' "$REQUESTS_DB_NAME"
  REQUESTS_DB_ID="$(d1_uuid "$REQUESTS_DB_NAME")"
  [[ -n "$REQUESTS_DB_ID" ]] || { printf 'ERROR: shared requests DB not found: %s\n' "$REQUESTS_DB_NAME" >&2; exit 1; }
  DATA_DB_ID=""
  if [[ -n "$DATA_DB_NAME" ]]; then
    DATA_DB_ID="$(d1_uuid "$DATA_DB_NAME")"
    [[ -n "$DATA_DB_ID" ]] || { printf 'ERROR: shared data DB not found: %s\n' "$DATA_DB_NAME" >&2; exit 1; }
  fi
  write_db_ids "$REQUESTS_DB_ID" "$DATA_DB_ID"
else
  # Default: create fresh per-app D1 databases. A retry after a partial
  # bootstrap is safe: an existing name resolves to its UUID instead of
  # failing, so re-running never duplicates databases.
  printf '→ fresh per-app databases: %s, %s\n' "$REQUESTS_DB_NAME" "$DATA_DB_NAME"
  REQUESTS_DB_ID="$(d1_uuid "$REQUESTS_DB_NAME")"
  if [[ -z "$REQUESTS_DB_ID" ]]; then
    REQUESTS_DB_ID="$(d1_create_uuid "$REQUESTS_DB_NAME")"
  fi
  [[ -n "$REQUESTS_DB_ID" ]] || { printf 'ERROR: could not create or find D1 database %s\n' "$REQUESTS_DB_NAME" >&2; exit 1; }
  DATA_DB_ID="$(d1_uuid "$DATA_DB_NAME")"
  if [[ -z "$DATA_DB_ID" ]]; then
    DATA_DB_ID="$(d1_create_uuid "$DATA_DB_NAME")"
  fi
  [[ -n "$DATA_DB_ID" ]] || { printf 'ERROR: could not create or find D1 database %s\n' "$DATA_DB_NAME" >&2; exit 1; }
  write_db_ids "$REQUESTS_DB_ID" "$DATA_DB_ID"
fi

# Render the clone's FULL-slug-prefixed tables into its requests database.
# db/schema.sql is self-contained (all feedback tables, indexes, triggers),
# so a fresh database needs nothing else; the migration scripts deploy.sh
# runs later are idempotent replays for existing databases.
RENDERED_SCHEMA="$(mktemp)"
python3 - "$TABLE_PREFIX" "$RENDERED_SCHEMA" <<'PY'
import re, sys
prefix, out_path = sys.argv[1], sys.argv[2]
if not re.fullmatch(r'[a-z][a-z0-9_]{0,30}_', prefix):
    raise SystemExit(f'invalid TABLE_PREFIX: {prefix!r}')
text = open('db/schema.sql', 'r', encoding='utf-8').read()
open(out_path, 'w', encoding='utf-8').write(text.replace('{{TABLE_PREFIX}}', prefix))
PY
printf '→ schema: %sfeedback in %s\n' "$TABLE_PREFIX" "$DB_NAME"
npx wrangler d1 execute "$DB_NAME" --remote --file="$RENDERED_SCHEMA" >/dev/null
rm -f "$RENDERED_SCHEMA"

if [[ $SHARED_DB -eq 1 ]]; then
  # Registry row: fleet control plane the fleet watcher routes from.
  # Fleet-only — a public user has no fleet control plane, so per-app mode
  # skips it entirely. The repo path uses $HOME, never a hardcoded home.
  REG_SQL="$(mktemp)"
  cat db/registry.sql > "$REG_SQL"
  python3 - "$SLUG" "$TITLE" "$TABLE_PREFIX" >> "$REG_SQL" <<'PY'
import os, sys
slug, title, prefix = sys.argv[1:4]
t = title.replace("'", "''")
repo = os.path.join(os.environ["HOME"], "workspace", slug)
print(
    "INSERT OR REPLACE INTO watch_registry (slug, display_name, table_prefix, feedback_table, repo_path, enabled) "
    f"VALUES ('{slug}', '{t}', '{prefix}', '{prefix}feedback', '{repo}', 1);"
)
PY
  printf '→ watch_registry row for %s\n' "$SLUG"
  npx wrangler d1 execute "$DB_NAME" --remote --file="$REG_SQL" >/dev/null
  rm -f "$REG_SQL"
fi

printf '→ install personal passphrases + separate builder credential\n'
printf '%s' "$KEYS_JSON" | npx wrangler secret put APP_KEYS >/dev/null
ADMIN_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(36))')"
printf '%s\n' "$ADMIN_KEY" > .admin-key
chmod 600 .admin-key
printf '%s' "$ADMIN_KEY" | npx wrangler secret put ADMIN_KEY >/dev/null

printf '→ provisioned; deploying through checked pipeline\n'
./scripts/deploy.sh "bootstrap $SLUG"

if [[ $SHARED_DB -eq 1 ]]; then
  # Deterministic launch marker (fleet-only): the fleet launcher's feedback
  # watcher scans this directory every poll and wakes an announce worker the
  # moment it appears — the "app is live, here's the link" message comes from
  # machinery, not from a prompt telling an agent to remember it. The announce
  # worker renames the marker to .announced-* after sending; if it crashes
  # the marker stays pending and the next poll retries. A public user has no
  # fleet watcher, so per-app mode skips the marker.
  MARKER_DIR="$HOME/hooks/state/new-app-launches"
  mkdir -p "$MARKER_DIR"
  cat > "$MARKER_DIR/${SLUG}.pending.json" <<EOF
{"slug":"$SLUG","title":"$TITLE","url":"$APP_URL","launched_at_ms":$(date +%s%3N)}
EOF
  printf '✓ launch marker dropped: %s\n' "$MARKER_DIR/${SLUG}.pending.json"
fi
printf '✓ $SLUG is live: %s\n' "$APP_URL"
