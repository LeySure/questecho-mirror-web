import gzip, json
for f in ("battlegrounds","classes","professions","events","other"):
    d=json.load(gzip.open(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\codex_sec_%s.json.gz"%f,"rt",encoding="utf-8"))
    print(f, [(s.get("id"), s.get("name"), len(s.get("quests") or [])) for s in d["subs"]][:12])
