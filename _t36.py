import re, io, os, json, gzip, glob, collections
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
codex_q=set(); zone_ids=set()
for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz")):
    d=json.loads(gzip.decompress(open(p,"rb").read()))
    zone_ids.add(str(d.get("id")))
    for q in d.get("quests") or []:
        qid=str(q.get("q"))
        for l in q.get("lines") or []: codex_q.add((qid,l.get("k")))
zmap={}; titles={}
for line in io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore"):
    m=re.match(r'\t\t\[(\d+)\] = \{ "((?:[^"\\]|\\.)*)"(.*)\},\s*$', line)
    if not m: continue
    qid, title, rest = m.group(1), m.group(2), m.group(3)
    titles[qid]=title
    z=re.search(r'zones = \{ ([^}]*) \}', rest)
    if z:
        ids=[x.strip() for x in z.group(1).split(",") if x.strip().isdigit()]
        if ids: zmap[qid]=ids[0]
print("compendium 任务", len(titles), "有地区", len(zmap))
# 缺的任务
def lua_entries(path):
    s=io.open(path,encoding="utf-8",errors="ignore").read()
    return dict(re.findall(r'\["([^"]+)"\]\s*=\s*"((?:[^"\\]|\\.)*)"', s, re.S))
texts={}
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
    texts.update(lua_entries(os.path.join(ADD,mod,"generated","text_table.lua")))
miss_q={k.split("-")[0] for k in texts if len(k.split("-"))>=2 and k.split("-")[1] in ("accept","progress","complete")}
miss_q={q for q in miss_q if (q,"accept") not in codex_q and (q,"progress") not in codex_q and (q,"complete") not in codex_q}
print("我们完全没有的任务", len(miss_q))
inzone=[q for q in miss_q if zmap.get(q) in zone_ids]
print("能落进我们 70 个地区的", len(inzone))
print("落不进（无地区或地区缺失）", len(miss_q)-len(inzone))
dist=collections.Counter(zmap.get(q,"?") for q in inzone)
print("涉及地区数", len(dist), "前 8", dist.most_common(8))
