#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# The launcher selections must map to validated, deterministic bootstrap inputs.
DRY_RUN="$($ROOT/scripts/bootstrap.sh --slug mode-check --title "Mode Check" --access-mode public --install-prompt off --dry-run)"
grep -q '^access_mode=public$' <<<"$DRY_RUN"
grep -q '^install_prompt=off$' <<<"$DRY_RUN"
if "$ROOT/scripts/bootstrap.sh" --slug mode-check --title "Mode Check" --access-mode strangers --dry-run >/dev/null 2>&1; then
  printf 'invalid access mode was accepted\n' >&2
  exit 1
fi
grep -q "client/src/app-mode.ts" "$ROOT/scripts/bootstrap.sh"
grep -q "APP_SETUP.md" "$ROOT/scripts/bootstrap.sh"
grep -q "showInstallPrompt.*app.config.json.*durable sources of truth" "$ROOT/scripts/bootstrap.sh"
grep -q "Fleet-wide work may improve the install-prompt implementation only when this app's choice is" "$ROOT/scripts/bootstrap.sh"
grep -q "It must never turn an.*off.*choice on, add an install gate" "$ROOT/scripts/bootstrap.sh"
grep -q "showInstallPrompt: false.*hard boundary" "$ROOT/AGENTS.md"
grep -q "Only a later user request explicitly targeting that app may change the selection" "$ROOT/AGENTS.md"

TMP="$(mktemp -d /tmp/new-app-clone.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
SOURCE="$TMP/template"
HOME="$TMP/home"
export HOME
mkdir -p "$SOURCE" "$HOME/workspace"

tar --exclude=.git --exclude=node_modules --exclude=.wrangler --exclude=client/dist \
  -C "$ROOT" -cf - . | tar --no-same-owner -C "$SOURCE" -xf -
printf 'launcher history\n' > "$SOURCE/builds.log"
printf 'feedback:9|new_app:12\n' > "$SOURCE/inflight_ids"
printf '9\n' > "$SOURCE/inflight_feedback_ids"
printf '12\n' > "$SOURCE/inflight_new_app_ids"

# Keep this a local preparation regression: new-app.sh still performs its real
# copy, stripping, and git-init paths, while the disposable bootstrap replaces
# external Cloudflare provisioning with the minimum config update it owns.
cat > "$SOURCE/scripts/bootstrap.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
slug=""
while (( $# )); do
  case "$1" in --slug) slug="$2"; shift 2;; *) shift;; esac
done
python3 - "$slug" <<'PY'
import json,sys
p='app.config.json'
c=json.load(open(p))
c['slug']=sys.argv[1]
open(p,'w').write(json.dumps(c,indent=2)+'\n')
PY
SH
chmod +x "$SOURCE/scripts/bootstrap.sh"
"$SOURCE/scripts/new-app.sh" clone-fixture "Clone Fixture" >/dev/null
DEST="$HOME/workspace/clone-fixture"

[[ -f "$DEST/builds.log" && ! -s "$DEST/builds.log" ]]
[[ ! -e "$DEST/inflight_ids" && ! -e "$DEST/inflight_feedback_ids" && ! -e "$DEST/inflight_new_app_ids" ]]
# The test's marker string is data, not a standalone marker, and must survive.
grep -q 'LAUNCHER-ONLY-START' "$DEST/test/feedback-hardening.test.ts"
# Real launcher blocks are removed, including the visual component explorer.
! grep -R -qE '^\s*(//|--|/\*|\{/\*)\s*LAUNCHER-ONLY-(START|END)\b' \
  "$DEST/client/src" "$DEST/worker/src" "$DEST/db"
! grep -q 'standardLibraryOpen\|standardLibraryRoute\|navigateStandardLibrary\|data-standard-library-explorer\|View standard library' "$DEST/client/src/App.tsx"
# The copy-first component documentation survives for local adaptation.
[[ -f "$DEST/standard-library/README.md" && -f "$DEST/standard-library/COMPONENT_TEMPLATE.md" ]]
[[ -f "$DEST/standard-library/components/modal/README.md" && -f "$DEST/client/src/app-modal.tsx" ]]
[[ -f "$DEST/standard-library/components/combobox/README.md" && -f "$DEST/client/src/combobox.tsx" ]]
[[ -f "$DEST/standard-library/components/photo-cropper/README.md" && -f "$DEST/client/src/photo-cropper.tsx" ]]
[[ -f "$DEST/standard-library/components/fullscreen-media-viewer/README.md" && -f "$DEST/client/src/fullscreen-media-viewer.tsx" ]]
[[ -f "$DEST/standard-library/components/version-update-toast/README.md" && -f "$DEST/client/src/version-update-toast.tsx" && -f "$DEST/client/src/version-update-toast-integration.tsx" ]]
[[ -f "$DEST/standard-library/components/filter-chip-bar/README.md" && -f "$DEST/client/src/filter-chip-bar.tsx" ]]
[[ -f "$DEST/standard-library/components/media-carousel/README.md" && -f "$DEST/client/src/media-carousel.tsx" ]]
[[ -f "$DEST/standard-library/components/activity-feed/README.md" && -f "$DEST/client/src/activity-feed.tsx" ]]
[[ -f "$DEST/standard-library/components/owner-managed-access/README.md" && -f "$DEST/client/src/owner-managed-access.tsx" && -f "$DEST/client/src/owner-managed-access-state.ts" && -f "$DEST/worker/src/owner-managed-access-contract.ts" ]]
[[ ! -e "$DEST/client/public/standard-library/photo-cropper-sample.svg" ]]
[[ ! -e "$DEST/client/public/standard-library/media-landscape.svg" && ! -e "$DEST/client/public/standard-library/media-portrait.svg" ]]
grep -q 'copy-first' "$DEST/AGENTS.md"
grep -q 'Keep standard' "$DEST/standard-library/components/modal/README.md"
# Generated apps keep the queue snapshot's production-batch safety contract.
grep -q 'typeof (db as any).batch === "function"' "$DEST/worker/src/index.ts"
grep -q 'never merge a partial union' "$DEST/worker/src/index.ts"
! grep -q 'modalPlaygroundOpen\|data-standard-library-modal-page\|data-standard-library-combobox-page\|data-standard-library-photo-cropper-page\|data-standard-library-media-viewer-page\|data-standard-library-media-carousel-page\|data-standard-library-filter-chip-bar-page\|data-standard-library-activity-feed-page' "$DEST/client/src/App.tsx"
# Attachment tests derive the clone bucket from its configured slug.
grep -q 'const attachmentBucket = `\${appSlug}-feedback-attachments`' "$DEST/test/feedback-attachments.test.ts"
! grep -q 'bucket_name = \\"app-template-feedback-attachments' "$DEST/test/feedback-attachments.test.ts"
[[ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["slug"])' "$DEST/app.config.json")" == "clone-fixture" ]]

# A caller that starts on Node 18 must have the newest installed NVM Node
# prepended as soon as it sources the Wrangler helper.
mkdir -p "$TMP/system-bin" "$HOME/.nvm/versions/node/v22.99.0/bin"
printf '#!/usr/bin/env bash\nprintf "v18.19.1\\n"\n' > "$TMP/system-bin/node"
printf '#!/usr/bin/env bash\nprintf "v22.99.0\\n"\n' > "$HOME/.nvm/versions/node/v22.99.0/bin/node"
chmod +x "$TMP/system-bin/node" "$HOME/.nvm/versions/node/v22.99.0/bin/node"
PATH="$TMP/system-bin:/usr/bin:/bin"
export PATH
# shellcheck source=../scripts/wrangler-json.sh
source "$DEST/scripts/wrangler-json.sh"
[[ "$(node --version)" == "v22.99.0" ]]

! grep -R -q 'newAppRequestHistory' "$DEST/client" "$DEST/worker"
! grep -R -q 'App creation history' "$DEST/client" "$DEST/worker"

printf 'new-app disposable clone regression checks passed\n'
