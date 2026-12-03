import gzip, json
d=json.load(gzip.open(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\codex_zone_1411.json.gz","rt",encoding="utf-8"))
h=[l for q in d["quests"] for l in q.get("lines") or [] if l.get("h")]
print("带河南话字幕行", len(h))
print(h[0]["a"], "|", h[0]["h"][:40])
