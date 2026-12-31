#!/usr/bin/env bash
# fib(35): long enough to time reliably in each runner. Best of three.
here="$(cd "$(dirname "$0")" && pwd)"; source "$here/../../scripts/env.sh"
python3 -I - "$WORK/out" "$here/fib.js" <<'PY'
import subprocess,time,sys
o,js=sys.argv[1:]
for k,c in (('node',['node',js]),('typed Blood',[o+'/fib-fast']),('general Blood',[o+'/fib-release'])):
    r=[]
    for n in ('1','35'):
        best=99
        for _ in range(3):
            a=time.perf_counter(); subprocess.run(c+[n],capture_output=True); best=min(best,time.perf_counter()-a)
        r.append(best)
    print(f'{k:14} fib(35) work {(r[1]-r[0])*1000:8.1f} ms')
PY
