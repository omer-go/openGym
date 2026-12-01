#!/bin/sh
# Builds the watch app into watch/app/dist. --dev: an app that tools/watch.py can press buttons on.
# ZEUS: the zeus command of @zeppos/zeus-cli, when it is not on the PATH.
set -e
cd "$(dirname "$0")/../app"
out="$PWD/dist"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R app.js app.json package.json app-side assets lib page "$tmp"
if [ "$1" = --dev ]; then echo 'export const DEV = true' > "$tmp/lib/dev.js"; fi
(cd "$tmp" && "${ZEUS:-zeus}" build)
rm -rf "$out"
mkdir "$out"
cp "$tmp"/dist/*.zab "$out"
ls "$out"
