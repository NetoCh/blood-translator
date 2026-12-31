#!/usr/bin/env bash
# Times fib(small) and fib(big) in each runner; the difference is the work without startup.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; source "$here/../../scripts/env.sh"
S="$WORK/bench"; mkdir -p "$S/pkg" "$S/app" "$WORK/out"
[ -d "$S/pkg/web_js" ] || cp -r "$WORK/blood-js/pkg/web_js" "$S/pkg/"
cp "$WORK/blood-js/package.lock" "$S/"; cp "$here/../ts2b_open.blood" "$S/pkg/web_js/"
sed 's/caps: \[.Stdio\]/caps: [.Env, .Stdio]/' "$here/../app/package.blood" > "$S/app/package.blood"; cp "$here/main.txt" "$S/app/main.blood"
printf 'Workspace {\n    toolchain: "0.0.26"\n    members: ["pkg/*", "app"]\n}\n' > "$S/workspace.blood"
( cd "$S" && time blood build --release app.main -o "$WORK/out/fib-release" ) 2>&1 | grep -vE '^(user|sys|$)' | head -20
cat > /tmp/fibt.py <<'PY'
import subprocess,time,sys
o=sys.argv[1]; js=sys.argv[2]; cli=sys.argv[3]
big=30
src=open(js).read().split('\n')[0]
runs={'node':lambda n:['node',js,str(n)],
 'engine interpreter (dev build)':lambda n:[cli,'--console','--max-instructions','99999999999','-e',src+f'\nconsole.log(fib({n}))'],
 'hand-written Blood, --release':lambda n:[o+'/fib-release',str(n)]}
def t(cmd):
    best=9e9
    for _ in range(5):
        a=time.perf_counter(); r=subprocess.run(cmd,capture_output=True,text=True); best=min(best,time.perf_counter()-a)
        if best>4: break
    return best,(r.stdout+r.stderr).strip()[-60:]
for k,f in runs.items():
    s,_=t(f(1)); b,out=t(f(big)); print(f'{k:34} start {s*1000:7.1f} ms   fib({big}) work {(b-s)*1000:9.1f} ms   answer {out}')
PY
python3 -I /tmp/fibt.py "$WORK/out" "$here/fib.js" "$WORK/blood-js/.tmp/js-cli"
