import json, io, os
base=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
j=json.load(io.open(os.path.join(base,"zhcn_full_index_20261124.json"),encoding="utf-8"))
print(j[:6]); print("...", j[-3:])
import collections
c=collections.Counter(x.split("/")[0] if "/" in x else "(root)" for x in j)
print(c.most_common(8))
