#!/usr/bin/env bash
# Summarises the last full engine run: totals, then failures and blocked tests by folder.
W="${TS2BLOOD_WORK:-$HOME/ts2blood-work}"; R="$W/results"
tail -n 2 "$R/engine-full.txt" | cut -c1-300
grep -vE '^Test262: [0-9]+/' "$R/engine-full.txt" | cut -c1-200 | head -30
head -c 700 "$R/engine-full.json"; echo
python3 -I - "$R/engine-full.json" "$W/test262" <<'PY'
import json,sys,collections,os
d=json.load(open(sys.argv[1])); print(type(d).__name__, list(d)[:12] if isinstance(d,dict) else len(d))
items=next((v for v in d.values() if isinstance(v,list) and v and isinstance(v[0],dict)),[]) if isinstance(d,dict) else d
print('entries',len(items), items[:1])
key=next((k for k in ('status','outcome','result') if items and k in items[0]),None)
if key:
    print(collections.Counter(str(i[key]) for i in items))
    bad=[i for i in items if str(i[key]).lower() not in ('pass','passed')]
    print(collections.Counter((str(i[key]),'/'.join(i.get('path','').split('/')[:4])) for i in bad).most_common(25))
total=sum(f.endswith('.js') and '_FIXTURE' not in f for t in ('language','built-ins') for _,_,fs in os.walk(sys.argv[2]+'/test/'+t) for f in fs)
print('test files on disk in language + built-ins:',total)
PY
