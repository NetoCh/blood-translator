#!/usr/bin/env bash
# Runs the whole of Test262's language and built-ins folders against the engine, unfiltered.
set -uo pipefail
source "$(dirname "$0")/env.sh"
cd "$WORK/blood-js"; ulimit -c 0; mkdir -p "$WORK/results"
time .tmp/test262-fast --corpus "$WORK/test262" --path test/language/ --path test/built-ins/ \
  --jobs "${JOBS:-7}" --timeout 20 --json "$WORK/results/engine-full.json" > "$WORK/results/engine-full.txt" 2>&1
tail -n 3 "$WORK/results/engine-full.txt" | cut -c1-400
