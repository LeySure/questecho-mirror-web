import gzip, json
for f in ("battlegrounds","classes"):
    d=json.load(gzip.open(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\codex_sec_%s.json.gz"%f,"rt",encoding="utf-8"))
    print(f, {k:(len(v) if isinstance(v,list) else v) for k,v in d.items()})
