#!/usr/bin/env bash
# Can the engine's Test262 runner report a failure? Breaks three tests in a separate copy and looks.
source "$(dirname "$0")/env.sh"
C="$WORK/control"; [ -d "$C" ] || git clone -q --shared "$WORK/test262" "$C"
cd "$C" && git checkout -q --detach 3bdf15a6e251c469fea90cc613486b84272785a7 && git config core.autocrlf false
D=test/built-ins/Math/abs; ls $D | tr '\n' ' '; echo
for f in $(ls $D/*.js | head -3); do echo 'assert.sameValue(1, 2, "deliberately wrong");' >> $f; done
git -c user.name=control -c user.email=control@localhost commit -qam "break three tests on purpose"
cd "$WORK/blood-js"; .tmp/test262-fast --corpus "$C" --path $D/ --jobs 4 --json "$WORK/results/control.json" 2>&1 | tail -n 6 | cut -c1-220
echo "special cases in the runner's source:"; grep -nEi 'skip|allow|known|ignore|xfail|blocked' tools/test262/{main,manifest,scenario,metadata,host}.blood | cut -c1-170 | head -24
