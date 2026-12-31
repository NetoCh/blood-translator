#!/usr/bin/env bash
# Times the same TypeScript in Node and as a translated, optimised Blood program. One run at a time, best of nine.
set -euo pipefail
source "$(dirname "$0")/env.sh"; T="$WORK/translator"; prepare "$T" src runtime tests
cd "$T"
if [ "${1:-}" != "--no-build" ]; then time node dist/cli.js build tests/bench/bench.ts --release --out-dir "$WORK/build/bench" -o "$WORK/out/bench"; fi
node node_modules/typescript/bin/tsc --ignoreConfig --target es2024 --module esnext --skipLibCheck --outDir "$WORK/build/bench-js" tests/bench/bench.ts || true
cp "$WORK/build/bench-js/bench.js" "$WORK/build/bench-js/bench.mjs"
python3 -I - "$WORK" <<'PY'
import json,subprocess,sys
w=sys.argv[1]
def run(cmd,best):
    r=subprocess.run(cmd,capture_output=True,text=True,timeout=120)
    if r.returncode: print(r.stderr[:500])
    for l in r.stdout.splitlines():
        n,v,ms=json.loads(l); best.setdefault(n,(v,[]))[1].append(ms)
a,b={},{}
for _ in range(9): # in turns, so that a busy moment hits both
    run(['node',w+'/build/bench-js/bench.mjs'],a); run([w+'/out/bench'],b)
a,b=({n:(v,min(t),sorted(t)[len(t)//2]) for n,(v,t) in x.items()} for x in (a,b))
print("Best of 9 runs, with the middle one in brackets")
print(f"{'':24}{'Node ms':>14}{'Blood ms':>14}{'slower':>9}  same answer")
for n,(v,ms,mid) in a.items():
    x,y,m2=b.get(n,(None,float('nan'),float('nan')))
    print(f"{n:24}{f'{ms:.1f} ({mid:.1f})':>14}{f'{y:.1f} ({m2:.1f})':>14}{f'{y/ms:.1f}x':>9}  {'yes' if x==v else f'NO {v} {x}'}")
PY
