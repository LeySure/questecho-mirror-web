import re, io, os, json, gzip
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
zone_of={}; en_title={}
for line in io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore"):
    m=re.match(r'\t\t\[(\d+)\] = \{ "((?:[^"\\]|\\.)*)"(.*)\},?\s*$', line)
    if not m: continue
    en_title[m.group(1)]=m.group(2)
    z=re.search(r'zones = \{([^}]*)\}', m.group(3))
    if z and z.group(1).strip(): zone_of[m.group(1)]=[x.strip() for x in z.group(1).split(",") if x.strip()]
zh={}; npc={}; npcname={}; tx={}
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
    g=os.path.join(ADD,mod,"generated")
    s=io.open(os.path.join(g,"title_table.lua"),encoding="utf-8",errors="ignore").read(); zh.update(dict(re.findall(r'\[(\d+)\]\s*=\s*"((?:[^"\\]|\\.)*)"', s)))
    s=io.open(os.path.join(g,"questlog_npc_lookups.lua"),encoding="utf-8",errors="ignore").read(); npc.update(dict(re.findall(r'\[(\d+)\]\s*=\s*(\d+)', s)))
    s=io.open(os.path.join(g,"npc_name_lookups.lua"),encoding="utf-8",errors="ignore").read(); npcname.update(dict(re.findall(r'\[(\d+)\]\s*=\s*"((?:[^"\\]|\\.)*)"', s)))
    s=io.open(os.path.join(g,"text_table.lua"),encoding="utf-8",errors="ignore").read(); tx.update(dict(re.findall(r'\["([^"]+)"\]\s*=\s*"((?:[^"\\]|\\.)*)"', s, re.S)))
d=json.load(gzip.open(os.path.join(site,"data","codex_zone_1423.json.gz"),"rt",encoding="utf-8"))
have={str(q.get("q")) for q in d.get("quests") or []}
sp={q for q,zs in zone_of.items() if "1423" in (zs or [])}
miss=sorted(sp-have, key=lambda x:int(x))
out=[]
for q in miss:
    lines=[]
    for k in ("accept","progress","complete"):
        t=tx.get(q+"-"+k)
        if t: lines.append({"k":k,"a":"","m":t})
    if not lines: continue
    out.append({"q":q,"t":zh.get(q),"et":en_title.get(q),"c":int(q),"o":0,
                "npc":npc.get(q),"npcname":npcname.get(npc.get(q,"")) if npc.get(q) else None,"lines":lines})
print("可导入", len(out))
for x in out[:3]:
    print(json.dumps({k:x[k] for k in ("q","t","et","npc","npcname")}, ensure_ascii=False))
    print("   ", x["lines"][0]["m"][:50].replace("\n"," "))
json.dump(out, io.open("_import_epl_1423.json","w",encoding="utf-8"), ensure_ascii=False)
