#!/usr/bin/env bash
# What the `blood-translator` command does in Linux. Usage: blood-translator.sh build|run|check|doctor|setup [...]
set -euo pipefail
scripts="$(dirname "${BASH_SOURCE[0]}")"
source "$scripts/env.sh"; T="$WORK/translator"
case "${1:-}" in
  doctor) exec bash "$scripts/doctor.sh" ;;
  setup)
    echo "Downloading Blood, Clang and the JavaScript engine into ~/.blood and $WORK. They take about 1.3 GB on disk."
    exec bash "$scripts/setup.sh" blood clang engine ;;
esac
if ! command -v node >/dev/null; then echo "Node is missing in Linux. blood-translator doctor says more." >&2; exit 1; fi
if [ ! -f "$T/dist/cli.js" ] || [ -n "$(find "$here/src" "$here/runtime" -newer "$T/dist/cli.js" -print -quit)" ]; then prepare "$T" src runtime >&2; fi
exec node "$T/dist/cli.js" "$@"
