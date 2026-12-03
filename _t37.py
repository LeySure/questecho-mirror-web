import gzip, json, glob
tot=hh=0
for p in glob.glob(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\codex_zone_*.json.gz"):
    d=json.load(gzip.open(p,"rt",encoding="utf-8"))
    for q in d.get("quests") or []:
        for l in q.get("lines") or []:
            if l.get("ah"):
                tot+=1
                if l.get("h"): hh+=1
print("河南话可播行", tot, "带河南话字幕", hh)
