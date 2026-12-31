#!/usr/bin/env bash
# Translates TypeScript to Blood and builds a program. Usage: ts2blood.sh FILE.ts [-o PROGRAM] [--release] [--out-dir FOLDER]
set -euo pipefail
source "$(dirname "$0")/env.sh"; T="$WORK/translator"
if [ ! -f "$T/dist/cli.js" ] || [ -n "$(find "$here/src" "$here/runtime" -newer "$T/dist/cli.js" -print -quit)" ]; then prepare "$T" src runtime; fi
exec node "$T/dist/cli.js" "$@"
