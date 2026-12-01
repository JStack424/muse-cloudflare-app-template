#!/usr/bin/env bash
# sync-from-standard-library.sh — vendor the shared component library from
# the canonical private Standard Library into this repo's components/.
#
# WHEN IT RUNS (and only then): when assembling a public push, on exactly
# one of three triggers —
#   (1) a new/changed component version is ready to publish,
#   (2) the template changed and a new public snapshot is being cut,
#   (3) the owner asks to update the public repo.
# It NEVER runs on a schedule or cron, on private-workspace commits, on
# fleet rollouts, via a watcher/hook, or automatically after a component
# change. It is cheap by design: a local file copy plus checksum compare —
# no network, no Cloudflare calls. It exits early with "in sync" when
# nothing changed, writes only changed files, and produces no commit.
# It NEVER pushes by itself: every public push is a separate step gated by
# the owner's go-ahead.
#
# WHAT IT COPIES: the 11 shared components from the canonical library
# (code + README + version each) into components/<name>/. It applies the
# public scrub on the way in (see SCRUB below) so a re-sync can never
# reintroduce a personal marker.
#
# WHAT IT DOES NOT TOUCH: the template's nested standard-library/ catalog.
# That catalog documents the template's own built-in UI components
# (activity-feed, combobox, pull-to-refresh, …) — a different catalog from
# the canonical shared components (feedback-pipeline, pull-refresh, …).
# They share no files (the pull-refresh/pull-to-refresh names differ on
# purpose), so there is nothing to sync between them; the nested catalog is
# maintained with the template itself.
#
# USAGE: ./scripts/sync-from-standard-library.sh
#   Env: STANDARD_LIBRARY_DIR (default: $HOME/workspace/standard-library)
#   If the canonical library is not present (e.g. a public user cloned
#   this repo), the script prints a note and exits 0 — the vendored
#   components/ is already current as of components/SYNCED-FROM.md.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
CANONICAL="${STANDARD_LIBRARY_DIR:-$HOME/workspace/standard-library}"
DEST="$REPO/components"

COMPONENTS=(
  feedback-pipeline
  feedback-watcher
  feedback-outbox
  auth-keys
  deploy-pipeline
  history-summaries
  icon-kit
  install-gate
  pull-refresh
  service-worker
  update-badge
)

if [[ ! -d "$CANONICAL/components" ]]; then
  printf 'canonical Standard Library not present at %s — nothing to sync.\n' "$CANONICAL" >&2
  printf 'The vendored components/ is already current as of components/SYNCED-FROM.md.\n' >&2
  exit 0
fi

CANON_COMMIT="$(git -C "$CANONICAL" rev-parse HEAD 2>/dev/null || echo "uncommitted")"
mkdir -p "$DEST"

for name in "${COMPONENTS[@]}"; do
  src="$CANONICAL/components/$name"
  dst="$DEST/$name"
  if [[ ! -d "$src" ]]; then
    printf 'WARNING: canonical component missing: %s (skipped)\n' "$name" >&2
    continue
  fi
  mkdir -p "$dst"
  # --checksum: compare file contents, not mtimes; --delete drops files
  # removed upstream. feedback-pipeline/tests/ is excluded: those files are
  # reference copies of the app's own test/ suite, which this repo already
  # ships and runs from test/ — vendoring them under components/ would make
  # the test runner discover and run them a second time from the wrong
  # location (their relative paths assume the app root).
  if [[ "$name" == "feedback-pipeline" ]]; then
    rsync -a --checksum --delete --exclude='tests/' "$src/" "$dst/" 2>/dev/null
  else
    rsync -a --checksum --delete "$src/" "$dst/" 2>/dev/null
  fi
done

# Public scrub, applied on every sync so a re-sync can never reintroduce a
# personal marker. Two parts:
#  (a) the watcher template's fallback app URL must use the rendered
#      subdomain variable, never a hardcoded workers.dev namespace;
#  (b) the canonical library carries the template author's personal
#      defaults — a hardcoded passphrase (`jstack`), the owner's first name
#      in instructions/attributions, and app-specific references. Those are
#      generalized on the way in: the admin key is the credential fallback
#      (matching this repo's own scripts/), names become "the owner", and
#      the keys-file example uses a placeholder identity.
python3 - "$DEST" <<'PY'
import os, sys
dest = sys.argv[1]
pairs = [
    ('https://__APP_SLUG__.jstack424.workers.dev', 'https://__APP_SLUG__.__WORKER_SUBDOMAIN__.workers.dev'),
    ('APP_KEY="${APP_KEY:-jstack}"', 'APP_KEY="${APP_KEY:-$ADMIN_KEY}"'),
    ('-H "x-app-key: jstack"', '-H "x-app-key: $ADMIN_KEY"'),
    ("-H 'x-app-key: jstack'", '-H "x-app-key: $ADMIN_KEY"'),
    ('APP_KEY=jstack FEEDBACK_SUMMARIES_JSON=', 'FEEDBACK_SUMMARIES_JSON='),
    ('APP_KEY=jstack ', 'APP_KEY=$ADMIN_KEY '),
    ('2. Create a keys file for the new app. Default is `jstack` → `joe` per USER PREFERENCE (template default passphrase is \'jstack\'). Reuse `/tmp/jstack-default-keys.json` if it exists (it contains `{"jstack":"joe"}`). Otherwise create `/tmp/<slug>-keys.json` with `{"jstack":"joe"}`. Never commit it.',
     '2. Create a keys file for the new app. Use a passphrase only the owner knows, mapped to the owner identity, e.g. create `/tmp/<slug>-keys.json` with `{"owner-key":"owner"}`. Never commit it.'),
    ('Joe needs to do nothing', 'the owner needs to do nothing'),
    ('Joe must take a concrete action', 'the owner must take a concrete action'),
    ('no Joe action needed', 'no owner action needed'),
    ('Waiting on Joe', 'Waiting on the owner'),
    ('Joe: <the exact action or decision needed>', 'the owner: <the exact action or decision needed>'),
    ('Joe must act', 'the owner must act'),
    ("Joe's call 2026-08-15", "the owner's call 2026-08-15"),
    ("(Joe's rule, added 2026-08-19)", "(added 2026-08-19)"),
    ('(2026-08-17 Heffy jam)', '(2026-08-17 queue jam)'),
    ("Heffy gallery/Q&A", "a portfolio app's gallery/Q&A"),
    ("Some of Joe's apps", "Some apps"),
    ("Joe's rule (2026-08-12): commit BEFORE deploy, always.", "the owner's rule (2026-08-12): commit BEFORE deploy, always."),
    ("(2026-08-17, feedback #23, joe)", "(2026-08-17, feedback #23, the owner)"),
    ('"joe"', '"owner"'),
]
for dirpath, _dirnames, filenames in os.walk(dest):
    for fn in filenames:
        p = os.path.join(dirpath, fn)
        if fn == ".sync-manifest":
            continue
        try:
            text = open(p, 'r', encoding='utf-8').read()
        except Exception:
            continue
        orig = text
        for old, new in pairs:
            text = text.replace(old, new)
        if text != orig:
            open(p, 'w', encoding='utf-8').write(text)
PY

# True checksum compare of the final (post-scrub) vendored state: rsync
# alone cannot tell "in sync", because the scrubbed files always differ
# from canonical by design. The manifest records the post-scrub hashes plus
# the canonical commit; a match means nothing changed.
MANIFEST="$DEST/.sync-manifest"
CURRENT_MANIFEST="$(cd "$DEST" && find "${COMPONENTS[@]}" -type f -print0 | sort -z | xargs -0 sha256sum 2>/dev/null; printf 'canonical=%s\n' "$CANON_COMMIT")"
if [[ -f "$MANIFEST" ]] && [[ "$(cat "$MANIFEST")" == "$CURRENT_MANIFEST" ]]; then
  printf 'components/ is in sync with canonical %s — nothing changed.\n' "$CANON_COMMIT"
  exit 0
fi

# Regenerate components/REGISTRY.md from what was vendored (version from
# the component's VERSION file, else its README "**Version:**" line).
python3 - "$DEST" "$CANON_COMMIT" <<'PY'
import os, re, sys
dest, commit = sys.argv[1], sys.argv[2]
names = ["feedback-pipeline", "feedback-watcher", "feedback-outbox", "auth-keys",
         "deploy-pipeline", "history-summaries", "icon-kit", "install-gate",
         "pull-refresh", "service-worker", "update-badge"]
blurb = {
    "feedback-pipeline": "End-to-end feedback contract: fail-closed auth, admin credential, CAS queue, bounded release",
    "feedback-watcher": "Hook script + builder prompt + stall-reclaim (the 60s watcher)",
    "feedback-outbox": "Failed submissions stash locally, auto-retry",
    "auth-keys": "Per-person passphrases + admin gating",
    "deploy-pipeline": "typecheck → test → build → deploy → smoke",
    "history-summaries": "Feedback history in bounded server-side pages",
    "icon-kit": "Every icon surface in one deploy",
    "install-gate": "Mandatory install interstitial + `?skipInstall=1` bypass",
    "pull-refresh": "Touch pull-to-refresh",
    "service-worker": "Offline cache / push",
    "update-badge": "“New version available” dot + reload",
}
lines = ["# Components — Registry\n",
         "Shared building blocks, vendored copy-first from the canonical Standard Library.\n",
         "Copy a component's source into your app and adapt it locally — do not depend on\n",
         "this repo at runtime and do not expect updates to flow in automatically. Future\n",
         "pulls of this repo get the latest vendored versions.\n",
         "\n",
         "| Component | Version | What it is |\n",
         "| --- | --- | --- |\n"]
for name in names:
    d = os.path.join(dest, name)
    version = "—"
    vpath = os.path.join(d, "VERSION")
    if os.path.isfile(vpath):
        version = open(vpath, 'r', encoding='utf-8').read().strip()
    else:
        rpath = os.path.join(d, "README.md")
        if os.path.isfile(rpath):
            m = re.search(r"\*\*Version:\*\*\s*([0-9]+\.[0-9]+\.[0-9]+)", open(rpath, 'r', encoding='utf-8').read())
            if m:
                version = m.group(1)
    lines.append(f"| {name} | {version} | {blurb[name]} |\n")
lines.append("\nSee SYNCED-FROM.md for the canonical source commit and the sync rules.\n")
with open(os.path.join(dest, "REGISTRY.md"), 'w', encoding='utf-8') as f:
    f.write("".join(lines))
PY

cat > "$DEST/SYNCED-FROM.md" <<EOF
# Synced from the canonical Standard Library

- **Canonical source (private):** \`~/workspace/standard-library/\` — the template author's workspace, not part of this repo.
- **Canonical commit:** \`$CANON_COMMIT\`
- **Synced:** $(date -u +%Y-%m-%d)
- **How:** \`./scripts/sync-from-standard-library.sh\` (local copy + checksum compare; exits early when in sync; never pushes).
- **When it runs:** only when assembling a public push — (1) a new/changed component version to publish, (2) the template changed and a new public snapshot is being cut, (3) the owner asks. Never on a schedule, on private commits, on fleet rollouts, via a watcher/hook, or automatically after a component change.
- **Public scrub applied on sync:** the watcher template's fallback app URL uses the rendered \`__WORKER_SUBDOMAIN__\` variable, never a hardcoded workers.dev namespace; the canonical library's personal defaults are generalized on the way in — hardcoded passphrase \`jstack\` becomes the \`\$ADMIN_KEY\` fallback (matching this repo's own scripts), first-name references become "the owner", and the keys-file example uses a placeholder \`owner-key\`/\`owner\` identity.
- **Excluded from vendoring:** \`feedback-pipeline/tests/\` — those files are reference copies of the app's own \`test/\` suite, which this repo already ships and runs from \`test/\`. Vendoring them under \`components/\` would make the test runner discover and run them a second time from the wrong location.
- **Existing apps are never auto-updated.** An app picks up a new component only when its owner copies it in (new app from a fresh pull, or through that app's own feedback queue). The guarantee is narrower and honest: **future pulls get the latest.**
EOF

# Record the post-scrub checksum manifest so the next run can tell "in sync"
# (see the compare above). The manifest itself is not part of the compare.
printf '%s\n' "$CURRENT_MANIFEST" > "$MANIFEST"

printf 'components/ synced from canonical %s.\n' "$CANON_COMMIT"
