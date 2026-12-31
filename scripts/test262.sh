#!/usr/bin/env bash
# Runs Test262's tests through the translator. Usage: test262.sh [--root test/built-ins] [--every N] [--from N] [PATH-PART...]
set -euo pipefail
source "$(dirname "$0")/env.sh"
prepare "$WORK/translator262" src runtime tests # its own copy, so that test.sh may run at the same time
cd "$WORK/translator262"; node tests/test262.mjs "$@"
