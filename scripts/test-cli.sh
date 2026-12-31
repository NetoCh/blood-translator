#!/usr/bin/env bash
# Tests the blood-translator command. Usage: test-cli.sh [--quick]   (--quick: without building programs)
set -euo pipefail
source "$(dirname "$0")/env.sh"; prepare "$WORK/translator" src runtime
exec node "$here/tests/cli.mjs" "$@"
