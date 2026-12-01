#!/usr/bin/env bash
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)/scripts/feedback-worktree.sh"
TMP="$(mktemp -d /tmp/feedback-worktree-test.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT
REPO="$TMP/demo"
mkdir -p "$REPO/scripts"
cp "$SRC" "$REPO/scripts/feedback-worktree.sh"
chmod +x "$REPO/scripts/feedback-worktree.sh"
printf '{"slug":"isolation-test","appUrl":"http://127.0.0.1:9"}\n' > "$REPO/app.config.json"
printf 'base\n' > "$REPO/shared.txt"
printf 'main base\n' > "$REPO/unrelated.txt"
git -C "$REPO" init -q
git -C "$REPO" config user.email test@example.invalid
git -C "$REPO" config user.name Test
git -C "$REPO" add .
git -C "$REPO" commit -qm base

# One chosen batch shares one worktree. Canceling any member abandons the whole
# batch while unrelated dirty main-tree work survives byte-for-byte.
printf 'main dirty change\n' >> "$REPO/unrelated.txt"
BEFORE="$(sha256sum "$REPO/unrelated.txt")"
WT1="$($REPO/scripts/feedback-worktree.sh begin 101,102)"
[[ "$($REPO/scripts/feedback-worktree.sh begin 102,101)" == "$WT1" ]]
printf 'requests 101 and 102\n' >> "$WT1/shared.txt"
$REPO/scripts/feedback-worktree.sh active | grep -qx 101
$REPO/scripts/feedback-worktree.sh active | grep -qx 102
$REPO/scripts/feedback-worktree.sh abandon 101
[[ ! -d "$WT1" ]]
[[ "$(sha256sum "$REPO/unrelated.txt")" == "$BEFORE" ]]
[[ "$(cat "$REPO/shared.txt")" == "base" ]]

# Separate chosen batches stay isolated. Abandoning one batch cannot remove or
# modify another batch's unfinished work.
WT2="$($REPO/scripts/feedback-worktree.sh begin 103,104)"
WT3="$($REPO/scripts/feedback-worktree.sh begin 105)"
[[ "$WT2" != "$WT3" ]]
printf 'batch 103-104\n' >> "$WT2/shared.txt"
printf 'batch 105\n' >> "$WT3/shared.txt"
$REPO/scripts/feedback-worktree.sh abandon 104
[[ ! -d "$WT2" ]]
[[ -d "$WT3" ]]
grep -q 'batch 105' "$WT3/shared.txt"
! grep -q 'batch 103-104' "$WT3/shared.txt"
$REPO/scripts/feedback-worktree.sh active | grep -qx 105
$REPO/scripts/feedback-worktree.sh abandon 105

# A permission-blocked member can leave the owned batch without discarding the
# shared changes for the remaining releasable members.
WT_SPLIT="$($REPO/scripts/feedback-worktree.sh begin 112,113,114)"
$REPO/scripts/feedback-worktree.sh retain 112,113,114 112,114
[[ "$($REPO/scripts/feedback-worktree.sh path 114,112)" == "$WT_SPLIT" ]]
! $REPO/scripts/feedback-worktree.sh active | grep -qx 113
$REPO/scripts/feedback-worktree.sh abandon 112
[[ ! -d "$WT_SPLIT" ]]

# A batch refuses before deploy when main advanced after begin.
git -C "$REPO" add unrelated.txt
git -C "$REPO" commit -qm 'preserve unrelated main edit'
WT4="$($REPO/scripts/feedback-worktree.sh begin 106,107)"
printf 'main advanced\n' >> "$REPO/shared.txt"
git -C "$REPO" add shared.txt
git -C "$REPO" commit -qm 'advance main after batch begin'
if "$REPO/scripts/feedback-worktree.sh" check 106,107 >"$TMP/check.out" 2>"$TMP/check.err"; then
  echo 'check unexpectedly allowed an obsolete batch base' >&2
  exit 1
else
  [[ "$?" == 1 ]]
fi
grep -q 'main advanced since batch' "$TMP/check.err"
[[ -d "$WT4" ]]
$REPO/scripts/feedback-worktree.sh abandon 106

# Every member remains seen during deploy; one land places the exact shared
# branch on main while preserving unrelated dirt.
mkdir -p "$TMP/bin"
cat > "$TMP/bin/curl" <<'SH'
#!/usr/bin/env bash
printf '%s\n' '{"data":{"exists":true,"status":"seen","summary":null}}'
SH
chmod +x "$TMP/bin/curl"
WT5="$($REPO/scripts/feedback-worktree.sh begin 108,109)"
printf 'batch 108-109 safely deployed\n' >> "$WT5/shared.txt"
git -C "$WT5" add shared.txt
git -C "$WT5" commit -qm 'batch 108-109'
printf 'still unrelated and dirty\n' >> "$REPO/unrelated.txt"
DIRTY_BEFORE="$(sha256sum "$REPO/unrelated.txt")"
PATH="$TMP/bin:$PATH" "$REPO/scripts/feedback-worktree.sh" check 108,109
PATH="$TMP/bin:$PATH" "$REPO/scripts/feedback-worktree.sh" land 108,109
grep -q 'batch 108-109 safely deployed' "$REPO/shared.txt"
[[ "$(sha256sum "$REPO/unrelated.txt")" == "$DIRTY_BEFORE" ]]
[[ ! -d "$WT5" ]]
STATE5="$($REPO/scripts/feedback-worktree.sh metadata 108,109)"
[[ -n "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("landed_commit",""))' "$STATE5")" ]]
"$REPO/scripts/feedback-worktree.sh" finalize 108,109

# Land keeps one simple landed_commit marker until History completion. There is
# no durable release phase or lock state for a replacement process to inherit.
WTJ="$($REPO/scripts/feedback-worktree.sh begin 115)"
printf 'landed batch 115\n' >> "$WTJ/shared.txt"
git -C "$WTJ" add shared.txt
git -C "$WTJ" commit -qm 'batch 115'
STATEJ="$($REPO/scripts/feedback-worktree.sh metadata 115)"
PATH="$TMP/bin:$PATH" "$REPO/scripts/feedback-worktree.sh" land 115
[[ -f "$STATEJ" && ! -d "$WTJ" ]]
[[ -n "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("landed_commit",""))' "$STATEJ")" ]]
! grep -q '"release"' "$STATEJ"
"$REPO/scripts/feedback-worktree.sh" finalize 115
[[ ! -e "$STATEJ" ]]

# Simulate SIGKILL between main fast-forward and writing landed_commit. A retry
# recognizes that main is already the exact target, records the one marker, and
# never creates a second owner or rewrites unrelated history.
WTR="$($REPO/scripts/feedback-worktree.sh begin 116)"
printf 'landing recovery 116\n' >> "$WTR/shared.txt"
git -C "$WTR" add shared.txt
git -C "$WTR" commit -qm 'batch 116'
STATER="$($REPO/scripts/feedback-worktree.sh metadata 116)"
TARGETR="$(git -C "$WTR" rev-parse HEAD)"
BRANCHR="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["branch"])' "$STATER")"
git -C "$REPO" merge --ff-only "$BRANCHR" >/dev/null
PATH="$TMP/bin:$PATH" "$REPO/scripts/feedback-worktree.sh" land 116
[[ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["landed_commit"])' "$STATER")" == "$TARGETR" ]]
"$REPO/scripts/feedback-worktree.sh" finalize 116

# Uncommitted batch files cannot be uploaded ahead of the commit that land will
# fast-forward. The preflight preserves them for repair.
WT6="$($REPO/scripts/feedback-worktree.sh begin 110,111)"
printf 'staged batch edit\n' >> "$WT6/shared.txt"
git -C "$WT6" add shared.txt
printf 'unstaged batch edit\n' >> "$WT6/unrelated.txt"
printf 'untracked batch edit\n' > "$WT6/new-file.txt"
if PATH="$TMP/bin:$PATH" "$REPO/scripts/feedback-worktree.sh" check 110,111 >"$TMP/dirty.out" 2>"$TMP/dirty.err"; then
  echo 'check unexpectedly allowed uncommitted batch source' >&2
  exit 1
else
  [[ "$?" == 1 ]]
fi
grep -q 'commit before final deploy' "$TMP/dirty.err"
[[ -d "$WT6" ]]
$REPO/scripts/feedback-worktree.sh abandon 110

! grep -q 'git stash' "$SRC"
! grep -q 'reset --hard' "$SRC"
! grep -q 'git clean' "$SRC"
printf 'feedback worktree isolation regression checks passed\n'
