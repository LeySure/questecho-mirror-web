import json, io, os, itertools, collections
base=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
for fn in ("zhcn_full_index_20261124.json",):
    p=os.path.join(base,fn)
    if not os.path.isfile(p): print("缺",fn); continue
    j=json.load(io.open(p,encoding="utf-8"))
    print(fn, type(j).__name__, (list(j.keys())[:6] if isinstance(j,dict) else len(j)))
