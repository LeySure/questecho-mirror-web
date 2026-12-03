import gzip, json
d=json.load(gzip.open(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\codex_zone_1423.json.gz","rt",encoding="utf-8"))
print("zone keys", list(d.keys()))
q=d["quests"][0]
print(json.dumps(q, ensure_ascii=False)[:800])
