#!/usr/bin/env bash
# Builds the engine's command line and its Test262 runner from the pinned source.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$WORK/blood-js"
mkdir -p .tmp
blood pkg fetch
time blood --frozen build --dev js_cli.main -o .tmp/js-cli
.tmp/js-cli --print-result -e '[1,2,3].map(x => x * 2).join("-")'
time blood --frozen build --dev dev.main -o .tmp/blood-js-dev
time .tmp/blood-js-dev test262 --corpus "$WORK/test262" --smoke
