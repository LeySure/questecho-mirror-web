import re, io, os, json, gzip, collections
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
zone_of={}
for line in io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore"):
    m=re.match(r'\t\t\[(\d+)\] = \{ "((?:[^"\\]|\\.)*)"(.*)\},?\s*$', line)
    if not m: continue
    z=re.search(r'zones = \{([^}]*)\}', m.group(3))
    if z and z.group(1).strip(): zone_of[m.group(1)]=[x.strip() for x in z.group(1).split(",") if x.strip()]
def texts():
    t={}
    for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
        s=io.open(os.path.join(ADD,mod,"generated","text_table.lua"),encoding="utf-8",errors="ignore").read()
        t.update(dict(re.findall(r'\["([^"]+)"\]\s*=\s*"((?:[^"\\]|\\.)*)"', s, re.S)))
    return t
tx=texts()
havetx={k.split("-")[0] for k in tx if len(k.split("-"))>=2 and k.split("-")[1] in ("accept","progress","complete")}
for zid in ("1423","1453","1454"):
    d=json.load(gzip.open(os.path.join(site,"data","codex_zone_%s.json.gz"%zid),"rt",encoding="utf-8"))
    have={str(q.get("q")) for q in d.get("quests") or []}
    sp={q for q,zs in zone_of.items() if zid in (zs or [])}
    miss=sp-have
    print(zid, d.get("name"), "我们", len(have), "Spoken百科收录", len(sp), "缺", len(miss), "其中 Spoken 有文本", len(miss & havetx))
