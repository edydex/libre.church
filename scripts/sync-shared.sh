#!/usr/bin/env bash
# Copies the shared calendar code from a Heritage Community checkout, so the church app and
# the church server show events exactly the same way. Run after changing them there:
#   scripts/sync-shared.sh ../heritage_study_bible
set -euo pipefail
source_repo="${1:-../heritage_study_bible}"
packages="$source_repo/community-server/packages"
for name in calendar-core calendar-ui; do
  [ -d "$packages/$name" ] || { echo "Not found: $packages/$name" >&2; exit 1; }
  rm -rf "vendor/$name"
  mkdir -p "vendor/$name"
  # Tests stay with their source; the app has its own.
  (cd "$packages/$name" && find . -type f ! -name '*.test.*' -print0 | xargs -0 -I{} cp --parents {} "$OLDPWD/vendor/$name/")
done
git -C "$source_repo" rev-parse --short HEAD > vendor/SOURCE_COMMIT 2>/dev/null || true
echo "Synced calendar-core and calendar-ui from $source_repo ($(cat vendor/SOURCE_COMMIT 2>/dev/null || echo unknown))"
