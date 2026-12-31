#!/usr/bin/env bash
source "$(dirname "$0")/../scripts/env.sh"; T=$(mktemp -d); cp "$(dirname "$0")"/ctl/*.blood $T; cd $T
for f in a b c; do (blood run $f.blood > $f.out 2>&1; true) & done; wait; for f in a b c; do echo "== $f"; head -c 900 $f.out; done; rm -r $T
