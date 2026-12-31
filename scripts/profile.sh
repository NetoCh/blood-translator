#!/usr/bin/env bash
# Shows where a translated program spends its time. Usage: profile.sh PROGRAM [ARGUMENTS]. Build it with --symbols first.
set -euo pipefail
source "$(dirname "$0")/env.sh"; O="$WORK/out"
gcc -O2 -shared -fPIC -o "$O/sampler.so" "$here/tools/sampler.c"
timeout 60 env SAMPLER_OUT="$O/samples.txt" LD_PRELOAD="$O/sampler.so" "$@" | tail -12
nm -n --defined-only "$1" | grep -i ' t ' > "$O/symbols.txt"
python3 -I - "$O" <<'PY'
import bisect, collections, re, sys
o = sys.argv[1]
table = [(int(l.split()[0], 16), l.split()[2]) for l in open(o + "/symbols.txt")]
starts = [a for a, _ in table]
def name(a):
    i = bisect.bisect_right(starts, a) - 1
    return re.sub(r"^(blood_|_B)", "", table[i][1])[:90] if 0 <= i and a < starts[-1] + 65536 else "(library)"
own, total, n = collections.Counter(), collections.Counter(), 0
for line in open(o + "/samples.txt"):
    f = [name(int(a, 16)) for a in line.split()]
    if not f: continue
    n += 1; own[f[0]] += 1
    for x in set(f): total[x] += 1
print(f"{n} samples")
print("time in the function itself"); [print(f"{100*c/n:6.1f}%  {x}") for x, c in own.most_common(28)]
print("time in it and what it calls (24 callers deep)"); [print(f"{100*c/n:6.1f}%  {x}") for x, c in total.most_common(45)]
PY
