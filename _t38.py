import re, io, os, json, gzip, glob, collections
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
# 宝典现有任务 & 地区
codex_q=set(); zone_ids=set(); zone_name={}
for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz")):
    d=json.loads(gzip.decompress(open(p,"rb").read()))
    zid=str(d.get("id")); zone_ids.add(zid); zone_name[zid]=d.get("name")
    for q in d.get("quests") or []:
        qid=str(q.get("q"))
        for l in q.get("lines") or []: codex_q.add((qid,l.get("k")))
# Compendium：逐条解析（每条一行）
zone_of={}; sort_of={}; title_of={}
pat=re.compile(r'\t\t\[(\d+)\] = \{ "((?:[^"\\]|\\.)*)"(.*)\},?\s*$')
for line in io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore"):
    m=pat.match(line)
    if not m: continue
    qid,title,rest=m.group(1),m.group(2),m.group(3)
    title_of[qid]=title
    z=re.search(r'zones = \{([^}]*)\}', rest)
    if z and z.group(1).strip():
        zone_of[qid]=[x.strip() for x in z.group(1).split(",") if x.strip()]
    s=re.search(r'sort = "?([^",}]*)"?', rest)
    if s: sort_of[qid]=s.group(1).strip()
print("compendium", len(title_of), "带 zones", len(zone_of), "带 sort", len(sort_of))
# Spoken 中文任务键
def lua_entries(path):
    t=io.open(path,encoding="utf-8",errors="ignore").read()
    return dict(re.findall(r'\["([^"]+)"\]\s*=\s*"((?:[^"\\]|\\.)*)"', t, re.S))
texts={}
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
    texts.update(lua_entries(os.path.join(ADD,mod,"generated","text_table.lua")))
miss={k.split("-")[0] for k in texts if len(k.split("-"))>=2 and k.split("-")[1] in ("accept","progress","complete")}
miss={q for q in miss if (q,"accept") not in codex_q and (q,"progress") not in codex_q and (q,"complete") not in codex_q}
print("我们完全没收录且 Spoken 有音的任务", len(miss))
b_inzone=[]; b_zmissing=collections.Counter(); b_sort=collections.Counter(); b_none=[]
for q in miss:
    zs=zone_of.get(q) or []
    if any(z in zone_ids for z in zs): b_inzone.append(q)
    elif zs: b_zmissing[zs[0]]+=1
    elif q in sort_of: b_sort[sort_of[q]]+=1
    else: b_none.append(q)
print("A 能落进现有地区", len(b_inzone))
print("B 有地区但地区不在我们库里", sum(b_zmissing.values()), "涉及地区", len(b_zmissing), b_zmissing.most_common(6))
print("C 只有 sort（职业/专业/节日等）", sum(b_sort.values()), dict(b_sort))
print("D Compendium 里也没有", len(b_none))
