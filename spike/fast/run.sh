#!/usr/bin/env bash
here="$(cd "$(dirname "$0")" && pwd)"; source "$here/../../scripts/env.sh"
T=$(mktemp -d); cp "$here"/*.blood "$T"; cd "$T"; blood build --release fast.main -o "$WORK/out/fib-fast" 2>&1 | tail -8
python3 -I - "$WORK/out/fib-fast" "$here/../bench/fib.js" <<'PY'
import subprocess,time,sys
def t(cmd): 
    best=9
    for _ in range(7):
        a=time.perf_counter(); r=subprocess.run(cmd,capture_output=True,text=True); best=min(best,time.perf_counter()-a)
    return best,(r.stdout+r.stderr).strip()
for k,c in (('node',['node',sys.argv[2]]),('typed Blood',[sys.argv[1]])):
    for big in (30,38):
        s,_=t(c+['1']); b,o=t(c+[str(big)]); print(f'{k:12} fib({big}) work {(b-s)*1000:8.1f} ms  answer {o}')
PY
rm -r "$T"
