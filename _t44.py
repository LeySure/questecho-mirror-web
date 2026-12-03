import re, io, os, collections
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
rows=collections.defaultdict(list)
zh={}
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
    t=io.open(os.path.join(ADD,mod,"generated","title_table.lua"),encoding="utf-8",errors="ignore").read()
    zh.update(dict(re.findall(r'\[(\d+)\]\s*=\s*"((?:[^"\\]|\\.)*)"', t)))
for line in io.open(os.path.join(ADD,"Spoken_Quests","Data","Compendium.lua"),encoding="utf-8",errors="ignore"):
    m=re.match(r'\t\t\[(\d+)\] = \{ "((?:[^"\\]|\\.)*)"(.*)\},?\s*$', line)
    if not m: continue
    z=re.search(r'zones = \{([^}]*)\}', m.group(3))
    if not z: continue
    for zid in [x.strip() for x in z.group(1).split(",") if x.strip()]:
        if zid in ("1459","1460","1461"):
            rows[zid].append((m.group(1), zh.get(m.group(1)) or m.group(2)))
for zid,v in rows.items():
    print(zid, len(v), v[:8])
