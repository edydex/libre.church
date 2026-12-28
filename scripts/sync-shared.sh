#!/usr/bin/env bash
# Copies the shared calendar and sign-up form code from the church server into the app, so both show
# events and forms exactly the same way. Run after changing server/packages:
#   npm run sync-shared
set -euo pipefail
cd "$(dirname "$0")/.."
for name in calendar-core calendar-ui; do
  rm -rf "vendor/$name"
  mkdir -p "vendor/$name"
  # Tests stay with their source; the app has its own.
  (cd "server/packages/$name" && find . -type f ! -name '*.test.*' -print0 | xargs -0 -I{} cp --parents {} "$OLDPWD/vendor/$name/")
done
echo "Synced calendar-core and calendar-ui from server/packages"
