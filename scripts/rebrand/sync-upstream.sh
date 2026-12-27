#!/usr/bin/env bash
# Brings in upstream changes. Upstream is renamed on both sides of the merge, so the
# rename itself never conflicts; only real changes to the same lines do.
# usage: scripts/rebrand/sync-upstream.sh [upstream-ref]   (needs a remote named "upstream")
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
rules="$PWD/scripts/rebrand"
[ -z "$(git status --porcelain)" ] || { echo "Commit or stash your changes first." >&2; exit 1; }
git fetch upstream
old=$(cat "$rules/upstream-commit")
new=$(git rev-parse "${1:-upstream/main}^{commit}")
[ "$old" != "$new" ] || { echo "Already up to date."; exit 0; }

tmp=$(mktemp -d)
trap 'git worktree remove --force "$tmp/tree" 2>/dev/null || true; rm -rf "$tmp"' EXIT
git worktree add --quiet --detach "$tmp/tree" "$old"

renamed() { # <upstream commit> <parent args...>
  git -C "$tmp/tree" checkout --quiet --force --detach "$1"
  git -C "$tmp/tree" clean -qfdx
  node "$rules/apply.mjs" "$tmp/tree" >&2
  git -C "$tmp/tree" add -A
  local tree
  tree=$(git -C "$tmp/tree" write-tree)
  git commit-tree "$tree" "${@:2}" -m "renamed $1"
}
before=$(renamed "$old")
after=$(renamed "$new" -p "$before")

clean=yes
git cherry-pick --no-commit "$after" || clean=no
echo "$new" > "$rules/upstream-commit"

# Catalogs are regenerated from source afterwards, never merged by hand.
git checkout HEAD -- apps/{web,mobile,desktop}/src/i18n/translations

cat <<EOF

Upstream changes are staged$([ $clean = yes ] || echo ", with conflicts to resolve first"). Then run:
  pnpm install
  for c in native/*/Cargo.toml; do cargo update --workspace --manifest-path $c; done
  node scripts/rebrand/catalogs.mjs HEAD $after
  vp run check
  git add -A && git commit -m "chore: sync upstream"
  git merge -s ours --no-edit $new    # records that upstream is merged
EOF
