#!/usr/bin/env bash
# Says what this computer has of everything that blood-translator needs, and how to get the rest.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
bad=0
ok() { printf '  ok       %s\n' "$1"; }
no() { printf '  MISSING  %s\n           %s\n' "$1" "$2"; bad=1; }
again="Run: blood-translator setup"

major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$major" -ge 18 ]; then ok "Node $(node -v)"; else no "Node 18 or newer in Linux" "Install it in Linux, for example from https://nodejs.org"; fi
if command -v npm >/dev/null; then ok "npm $(npm -v)"; elif [ -d "$WORK/translator/node_modules/typescript" ]; then ok "TypeScript"; else no "npm in Linux" "It comes with Node"; fi
want=$(sed -n 's/^BLOOD_VERSION=//p' "$here/scripts/setup.sh"); have=$(blood --version 2>/dev/null | grep -o '[0-9]*\.[0-9]*\.[0-9]*' | head -1)
if [ "$have" = "$want" ]; then ok "Blood $have"; else no "Blood $want${have:+ (found $have)}" "$again"; fi
if "$WORK/clang/bin/clang" --version >/dev/null 2>&1; then ok "Clang"; else no "Clang" "$again"; fi
want=$(sed -n 's/^BLOODJS_REV=//p' "$here/scripts/setup.sh"); have=$(git -C "$WORK/blood-js" rev-parse HEAD 2>/dev/null)
if [ "$have" = "$want" ]; then ok "JavaScript engine"; else no "JavaScript engine" "$again"; fi
[ $bad = 0 ] && echo "Everything is there."
exit $bad
