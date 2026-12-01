#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
REPO="$TMP/repo"
mkdir -p "$REPO/scripts" "$REPO/client/src" "$REPO/worker/src" "$TMP/bin"
cp "$ROOT/scripts/deploy.sh" "$REPO/scripts/deploy.sh"
for migration in migrate-status-changed-at.sh migrate-feedback-plans.sh migrate-feedback-queue-index.sh migrate-feedback-canceled-index.sh; do
  cat > "$REPO/scripts/$migration" <<'SH'
#!/usr/bin/env bash
exit 0
SH
done
chmod +x "$REPO/scripts/deploy.sh" "$REPO/scripts/migrate-status-changed-at.sh" "$REPO/scripts/migrate-feedback-plans.sh" "$REPO/scripts/migrate-feedback-queue-index.sh" "$REPO/scripts/migrate-feedback-canceled-index.sh"
printf '%s\n' '{"slug":"stamp-test","appUrl":"https://stamp-test.invalid","databaseId":"db-test"}' > "$REPO/app.config.json"
printf 'export const APP_VERSION = "base";\n' > "$REPO/client/src/version.ts"
printf 'export const APP_VERSION = "base";\n' > "$REPO/worker/src/version.ts"
printf '.cf-token\nclient/src/version.ts\nworker/src/version.ts\n' > "$REPO/.gitignore"
printf 'token\n' > "$REPO/.cf-token"
printf 'feature\n' > "$REPO/feature.txt"
cat > "$TMP/bin/npx" <<'SH'
#!/usr/bin/env bash
exit 0
SH
cat > "$TMP/bin/bun" <<'SH'
#!/usr/bin/env bash
exit 0
SH
cat > "$TMP/bin/curl" <<'SH'
#!/usr/bin/env bash
if printf '%s\n' "$*" | grep -q '/actions'; then printf '403'; else printf '200'; fi
SH
chmod +x "$TMP/bin/"*
git -C "$REPO" init -q
git -C "$REPO" config user.email test@example.invalid
git -C "$REPO" config user.name Test
git -C "$REPO" add .
git -C "$REPO" commit -qm base
printf 'request edit\n' >> "$REPO/feature.txt"
PATH="$TMP/bin:$PATH" "$REPO/scripts/deploy.sh" 'feedback request' >/dev/null
[[ -z "$(git -C "$REPO" status --porcelain)" ]]
cmp -s "$REPO/client/src/version.ts" <(git -C "$REPO" show HEAD:client/src/version.ts)
cmp -s "$REPO/worker/src/version.ts" <(git -C "$REPO" show HEAD:worker/src/version.ts)
git -C "$REPO" log -1 --format=%s | grep -q '^chore: stamp deploy '
printf 'deploy committed-source regression checks passed\n'
