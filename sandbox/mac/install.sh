#!/bin/bash
# Installs the libre.church sandbox as a Mac app. Paste this in Terminal:
#
#   curl -fsSL https://raw.githubusercontent.com/edydex/libre.church/main/sandbox/mac/install.sh | bash
#
# Afterwards it keeps itself up to date (mac/update.mjs). Pasting it again repairs it, and renews the
# Electron and Node.js it runs on; the practice church is kept.
#
# It needs nothing installed first and no password. It downloads the source from GitHub, Node.js and
# Electron from their makers (checked against the sums below), builds the practice church on this Mac,
# and puts "libre.church sandbox" in Applications. The rest is in ~/.libre.church-sandbox.
# To remove it, quit the app and put both in the Trash.
set -euo pipefail

NODE=v24.24.0
NODE_ARM64=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
NODE_X64=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
ELECTRON=v43.2.0
ELECTRON_ARM64=ad4a0ae3c37ee05aa06c7e2ed0627608389790f0505a2b0d20319efbe33ffe28
ELECTRON_X64=1349ff423539cfe2b3edf1b14111e618db234d9ba761cbe97ea549edcb2e7a98

NAME='libre.church sandbox'
ID=church.libre.sandbox
FOLDER="$HOME/.libre.church-sandbox"
WORK=''

say() { printf '  %s\n' "$1"; }
fail() { printf '\n  %s\n\n' "$1" >&2; exit 1; }
plist() { /usr/libexec/PlistBuddy -c "$2" "$1/Contents/Info.plist"; }
download() { # address, file, sum
  curl -fsSL --retry 3 -o "$2" "$1" || fail "This could not be downloaded: $1"
  [ "$(shasum -a 256 "$2" | cut -d' ' -f1)" = "$3" ] || fail "This download is not what it should be, so it was not used: $1"
}
finish() { if [ -n "$WORK" ]; then rm -rf "$WORK"; fi; }

main() {
  local version="${1:-main}" machine node_sum electron_sum needs apps app commit
  printf '\nlibre.church sandbox\n'
  [ "$(uname -s)" = Darwin ] || fail 'This installs the Mac app. On other computers: npm run sandbox'
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then machine=arm64; node_sum=$NODE_ARM64; electron_sum=$ELECTRON_ARM64
  else machine=x64; node_sum=$NODE_X64; electron_sum=$ELECTRON_X64; fi
  [ "$(df -k "$HOME" | awk 'NR==2 { print int($4 / 1048576) }')" -ge 5 ] || fail 'It needs 5 GB of free space while it installs.'
  if pgrep -f "/$NAME.app/Contents/MacOS/" >/dev/null; then fail "“$NAME” is open. Quit it, then paste the line again."; fi

  mkdir -p "$FOLDER"
  WORK="$(mktemp -d "$FOLDER/installing.XXXXXX")"
  trap finish EXIT

  say 'Downloading…'
  download "https://github.com/electron/electron/releases/download/$ELECTRON/electron-$ELECTRON-darwin-$machine.zip" "$WORK/electron.zip" "$electron_sum"
  ditto -x -k "$WORK/electron.zip" "$WORK/electron"
  app="$WORK/electron/Electron.app"
  needs="$(plist "$app" 'Print :LSMinimumSystemVersion')"
  [ "$(printf '%s\n%s\n' "$needs" "$(sw_vers -productVersion)" | sort -t. -k1,1n -k2,2n | head -1)" = "$needs" ] || fail "It needs macOS $needs or newer. This Mac has $(sw_vers -productVersion)."
  if [ "$(cat "$FOLDER/node/version" 2>/dev/null)" != "$NODE-$machine" ]; then
    download "https://nodejs.org/dist/$NODE/node-$NODE-darwin-$machine.tar.gz" "$WORK/node.tar.gz" "$node_sum"
    mkdir "$WORK/node"; tar -xzf "$WORK/node.tar.gz" -C "$WORK/node" --strip-components 1
    echo "$NODE-$machine" > "$WORK/node/version"
    rm -rf "$FOLDER/node"; mv "$WORK/node" "$FOLDER/node"
  fi
  mkdir "$WORK/source"
  curl -fsSL --retry 3 -o "$WORK/source.tar.gz" "https://codeload.github.com/edydex/libre.church/tar.gz/$version" || fail 'The source could not be downloaded from GitHub.'
  tar -xzf "$WORK/source.tar.gz" -C "$WORK/source" --strip-components 1
  # An archive from GitHub starts with the commit it was made from.
  commit="$(gzip -dc "$WORK/source.tar.gz" 2>/dev/null | head -c 1024 | LC_ALL=C tr -d '\0' | LC_ALL=C grep -Eo 'comment=[0-9a-f]{40}' | cut -d= -f2 || true)"
  [ -n "$commit" ] && [ -f "$WORK/source/sandbox/mac/window.cjs" ] || fail 'This version of the source has no Mac app.'
  mkdir "$app/Contents/Resources/app"
  cp "$WORK/source/sandbox/mac/"{package.json,main.cjs,versions.cjs} "$app/Contents/Resources/app/"
  cp "$WORK/source/sandbox/mac/icon.icns" "$app/Contents/Resources/sandbox.icns"

  # Built in a folder of its own; one that works stays until this one does. The practice church is in "data".
  say 'Building it on this Mac. This takes a few minutes.'
  "$FOLDER/node/bin/node" "$WORK/source/sandbox/mac/update.mjs" --home="$FOLDER" --source="$WORK/source" --commit="$commit" </dev/null || fail 'It could not be built.'

  rm -f "$app/Contents/Resources/default_app.asar"
  plist "$app" "Set :CFBundleName $NAME"
  plist "$app" "Set :CFBundleDisplayName $NAME"
  plist "$app" "Set :CFBundleIdentifier $ID"
  plist "$app" 'Set :CFBundleIconFile sandbox.icns'
  # Its contents changed, so it is signed again, for this Mac only.
  codesign --force --deep --sign - "$app" 2>/dev/null || fail 'The app could not be signed on this Mac.'

  apps=/Applications; [ -w "$apps" ] || { apps="$HOME/Applications"; mkdir -p "$apps"; }
  if [ -e "$apps/$NAME.app" ]; then
    [ "$(plist "$apps/$NAME.app" 'Print :CFBundleIdentifier' 2>/dev/null)" = "$ID" ] || fail "Something else is already named “$NAME” in $apps."
    rm -rf "${apps:?}/$NAME.app"
  fi
  mv "$app" "$apps/$NAME.app"
  printf '\n  Installed: %s\n\n' "$apps/$NAME.app"
  if [ -z "${SANDBOX_NO_OPEN:-}" ]; then open "$apps/$NAME.app"; fi
}

main "$@"
