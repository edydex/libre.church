#!/bin/bash
# What wrangler calls instead of docker (manage.mjs sets it). It only changes how the files get to
# "docker build": through a pipe, because Docker installed as a snap cannot read every folder, and
# without node_modules, which the image installs for itself. Everything else goes to docker as it is.
set -o pipefail
if [ "$1" != build ]; then exec docker "$@"; fi
top="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
args=() ; shift
while [ $# -gt 1 ]; do
  case "$1" in
    -f|--file) shift ;;            # always ours, below
    *) args+=("$1") ;;
  esac
  shift
done                               # the last argument is the folder, which is the top of the repository
cat > /dev/null                    # wrangler offers the Dockerfile here; it is in the pipe already
tar -C "$top" -c --exclude=node_modules --exclude=.git --exclude=.next --exclude=.data --exclude=.wrangler --exclude=.wrangler-* \
  index.html package.json package-lock.json vite.config.js vite.show.config.js public vendor src show server sandbox \
  | docker build "${args[@]}" -f sandbox/online/Dockerfile -
