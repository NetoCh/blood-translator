#!/usr/bin/env bash
# Type-checks the translated cases without building them: quicker than test.sh. Usage: check.sh [CASE...]
set -euo pipefail
source "$(dirname "$0")/env.sh"
prepare "$WORK/translator" src runtime tests
cd "$WORK/translator"; CHECK_ONLY=1 node tests/run.mjs "$@"
