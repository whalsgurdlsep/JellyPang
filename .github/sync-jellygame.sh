#!/usr/bin/env bash
# Run from a clean JellyPang checkout. Only the index is updated.
set -euo pipefail
source_sha=$(git rev-parse --verify "${1:?source commit required}^{commit}")
prefix=JellyGame-OpenGL
state=.github/jellygame-sync
git diff --cached --quiet || { echo 'Index is not clean'; exit 1; }
expected=$(git show "HEAD:$state" | sed -n '2p')
current=$(git rev-parse "HEAD:$prefix")

# Build a filtered Git tree without executing or checking out upstream code.
temp=$(mktemp -d)
trap 'rm -f "$temp/index"; rmdir "$temp"' EXIT
tree=$(
  set -e
  export GIT_INDEX_FILE="$temp/index"
  git read-tree "$source_sha"
  git rm -rq --cached --ignore-unmatch -- .github/workflows JellyGame-S6-S22-evidence.zip Simulation.zip
  git ls-files --error-unmatch CMakeLists.txt src/main.cpp >/dev/null
  git write-tree
)
if [[ "$current" != "$expected" && "$current" != "$tree" ]]; then
  echo "::error::JellyPang/$prefix changed independently. Reconcile it with upstream before syncing."
  git diff --stat "$expected" "$current"
  exit 1
fi
if [[ "$tree" != "$current" ]]; then
  git rm -rq --cached -- "$prefix"
  git read-tree --prefix="$prefix/" "$tree"
fi
blob=$(printf '%s\n%s\n' "$source_sha" "$tree" | git hash-object -w --stdin)
git update-index --add --cacheinfo "100644,$blob,$state"
