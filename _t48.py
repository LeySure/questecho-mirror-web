import gzip,json,glob,os
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
tree=json.load(gzip.open(os.path.join(site,"data","codex_zones.json.gz"),"rt",encoding="utf-8"))
nq={}
for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz")):
    d=json.load(gzip.open(p,"rt",encoding="utf-8")); nq[str(d["id"])]=len(d.get("quests") or [])
n=0
for c in tree["continents"]:
    for z in c["zones"]:
        k=str(z["id"])
        if k in nq: z["nq"]=nq[k]; n+=1
with gzip.open(os.path.join(site,"data","codex_zones.json.gz"),"wt",encoding="utf-8") as f:
    json.dump(tree,f,ensure_ascii=False,separators=(",",":"))
print("更新地区计数",n)
for c in tree["continents"]:
    print(c["name"][1], sum(z["nq"] for z in c["zones"]))
