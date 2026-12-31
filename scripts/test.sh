#!/usr/bin/env bash
# Translates the test programs, builds them as one Blood program and compares each with Node. Usage: test.sh [CASE...]
set -euo pipefail
source "$(dirname "$0")/env.sh"
prepare "$WORK/translator" src runtime tests
cd "$WORK/translator"; node tests/run.mjs "$@"
