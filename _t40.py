import re, io, os, json, gzip, glob
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
addons={}
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN"):
    g=os.path.join(ADD,mod,"generated")
    s=io.open(os.path.join(g,"title_table.lua"),encoding="utf-8",errors="ignore").read()
    for k,v in re.findall(r'\[(\d+)\]\s*=\s*"((?:[^"\\]|\\.)*)"', s):
        addons.setdefault("title",{})[k]=v
    s=io.open(os.path.join(g,"questlog_npc_lookups.lua"),encoding="utf-8",errors="ignore").read()
    for k,v in re.findall(r'\[(\d+)\]\s*=\s*(\d+)', s):
        addons.setdefault("npc",{})[k]=v
    s=io.open(os.path.join(g,"npc_name_lookups.lua"),encoding="utf-8",errors="ignore").read()
    for k,v in re.findall(r'\[(\d+)\]\s*=\s*"((?:[^"\\]|\\.)*)"', s):
        addons.setdefault("npcname",{})[k]=v
    s=io.open(os.path.join(g,"text_table.lua"),encoding="utf-8",errors="ignore").read()
    for k,v in re.findall(r'\["([^"]+)"\]\s*=\s*"((?:[^"\\]|\\.)*)"', s, re.S):
        addons.setdefault("text",{})[k]=v
print("表:", {k:len(v) for k,v in addons.items()})
d=json.load(gzip.open(os.path.join(site,"data","codex_zone_1423.json.gz"),"rt",encoding="utf-8"))
have={str(q.get("q")) for q in d.get("quests") or []}
cand=set()
for k in addons["text"]:
    p=k.split("-")
    if len(p)>=2 and p[1] in ("accept","progress","complete") and p[0] not in have:
        cand.add(p[0])
print("1423 候选", len(cand))
print("样例标题", [(q, addons["title"].get(q)) for q in list(cand)[:5]])
