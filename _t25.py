import json, io, os, collections, re
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
idx=json.load(io.open(os.path.join(site,"zhcn_full_index_20261124.json"),encoding="utf-8"))
names={row[0] for row in idx}
print("our zh files", len(names), [n for n in list(names)[:3]])
print("followup:", sum(1 for n in names if n.startswith("followup/")))
j=json.load(io.open(os.path.join(site,"data","dialect_english_index.json"),encoding="utf-8"))
fs=j["files"] if isinstance(j,dict) else j
print("en index", len(fs), fs[:3])
print("品类", collections.Counter(x.split('/')[0] for x in fs).most_common(5))
