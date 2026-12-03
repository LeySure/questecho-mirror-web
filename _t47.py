import re, io, os, json, gzip, glob, collections
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
PACK=r"C:\Leysure\World of Warcraft 3.3.5a\Interface\AddOns\QuestEchoData\generated"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
# 1) Spoken 归属
zone_of={}
for line in io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore"):
    m=re.match(r'\t\t\[(\d+)\] = \{ "((?:[^"\\]|\\.)*)"(.*)\},?\s*$', line)
    if not m: continue
    z=re.search(r'zones = \{([^}]*)\}', m.group(3))
    if z and z.group(1).strip(): zone_of[m.group(1)]=[x.strip() for x in z.group(1).split(",") if x.strip()]
# 2) 我们现有 qid（全站）
have=set(); zone_ids=set()
for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz")):
    d=json.load(gzip.open(p,"rt",encoding="utf-8")); zone_ids.add(str(d["id"]))
    for q in d.get("quests") or []: have.add(str(q.get("q")))
# 3) 962 桶
bucket=collections.defaultdict(set)
for q,zs in zone_of.items():
    if q in have: continue
    hit=[z for z in zs if z in zone_ids]
    if hit: bucket[hit[0]].add(q)
tot=sum(len(v) for v in bucket.values())
# 4) 我们包里的音频覆盖
ogg=set(os.path.splitext(f)[0] for f in os.listdir(os.path.join(PACK,"sounds","quests")))
withaudio=sum(1 for v in bucket.values() for q in v if any((q+"-"+k) in ogg for k in ("accept","progress","complete")))
print("可落现有地区的缺失任务", tot, "涉及地区", len(bucket), "其中我们包里已有音频", withaudio)
top=sorted(((len(v),k) for k,v in bucket.items()), reverse=True)[:8]
print("前几", [(k,n) for n,k in top])
