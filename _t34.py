import gzip, json
d=json.load(gzip.open(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\codex_zone_1411.json.gz","rt",encoding="utf-8"))
for q in d["quests"]:
    if any(l.get("h") for l in q.get("lines") or []):
        print(q.get("q"), q.get("t"))
