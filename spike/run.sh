#!/usr/bin/env bash
# Throwaway: builds and runs the hand-written spike against a copy of the engine.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; source "$here/../scripts/env.sh"
S="$WORK/spike"; mkdir -p "$S/pkg" "$S/app"
[ -d "$S/pkg/web_js" ] || cp -r "$WORK/blood-js/pkg/web_js" "$S/pkg/"
cp "$WORK/blood-js/package.lock" "$S/"
cp "$here/ts2b_open.blood" "$S/pkg/web_js/"; cp "$here"/app/*.blood "$S/app/"
printf 'Workspace {\n    toolchain: "0.0.26"\n    members: ["pkg/*", "app"]\n}\n' > "$S/workspace.blood"
cd "$S"; mkdir -p "$WORK/out"
time blood build --dev app.main -o "$WORK/out/spike"
time "$WORK/out/spike"
