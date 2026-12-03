import re, io, os, json, gzip, glob, collections
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
# 我们宝典已有任务键
codex_q=set()
for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz")):
    d=json.loads(gzip.decompress(open(p,"rb").read()))
    for q in d.get("quests") or []:
        qid=str(q.get("q"))
        for l in q.get("lines") or []: codex_q.add((qid,l.get("k")))
# spoken 中文键
def lua_entries(path):
    s=io.open(path,encoding="utf-8",errors="ignore").read()
    return dict((k,v) for k,v in re.findall(r'\["([^"]+)"\]\s*=\s*"((?:[^"\\]|\\.)*)"', s, re.S))
texts={}
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
    texts.update(lua_entries(os.path.join(ADD,mod,"generated","text_table.lua")))
print("spoken 文本键", len(texts))
miss=[]
for k in texts:
    parts=k.split("-")
    if len(parts)>=2 and parts[1] in ("accept","progress","complete"):
        if (parts[0],parts[1]) not in codex_q: miss.append(k)
mq={(k.split("-")[0], k.split("-")[1]) for k in miss}
print("缺的任务行", len(mq), "涉及任务", len({x[0] for x in mq}))
# Compendium
c=io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore").read()
zmap={}
for m in re.finditer(r'\[(\d+)\]\s*=\s*\{(.{0,400}?)\n\t\}', c, re.S):
    qid=m.group(1); body=m.group(2)
    zs=re.findall(r'zones\s*=\s*\{([^}]*)\}', body)
    if zs:
        ids=[int(x) for x in re.findall(r'\d+', zs[0])]
        if ids: zmap[qid]=ids[0]
    else:
        srt=re.search(r'sort\s*=\s*"?([\w]+)"?', body)
        if srt: zmap[qid]=srt.group(1)
print("compendium 任务", len(zmap))
zone_ids={json.loads(gzip.decompress(open(p,"rb").read())).get("id") for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz"))}
print("我们地区数", len(zone_ids))
inzone=[q for q in mq if str(zmap.get(q[0])) in {str(z) for z in zone_ids}]
print("缺的行里能落进现有地区", len(inzone), "任务", len({q[0] for q in inzone}))
other=[q for q in mq if q not in inzone]
print("落不进现有地区", len(other), "任务", len({q[0] for q in other}))
print("样例", sorted(other)[:6], [zmap.get(x) for x in sorted({q[0] for q in other})[:6]])
