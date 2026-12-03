import gzip, json, os, re, io, glob, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
for z in ("1423","1453","1454","1459","1460","1461"):
    p=os.path.join(site,"data","codex_zone_%s.json.gz"%z)
    if os.path.exists(p):
        d=json.load(gzip.open(p,"rt",encoding="utf-8")); print(z, d.get("name"), "任务", len(d.get("quests") or []))
    else:
        print(z,"缺文件")
