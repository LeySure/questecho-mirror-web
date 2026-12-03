import json, io, os, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
jb=json.load(io.open(os.path.join(site,"data","en_bind.json"),encoding="utf-8"))
qset=set(jb.get("q") or {})
gset=set(jb.get("g") or {})
print("en_bind 任务行", len(qset), "闲聊", len(gset))
qbase=set()
for k in qset:
    qid,kind=k.split("|",1)
    qbase.add((qid, {"quest_accept":"accept","quest_progress":"progress","quest_complete":"complete"}.get(kind,kind)))
qkeys=set()
for mod in ("SpokenQuestsAudioShared","SpokenQuestsAudioAlliance","SpokenQuestsAudioHorde"):
    root=os.path.join(ADD,mod,"generated","sounds","quests")
    for f in os.listdir(root) if os.path.isdir(root) else []:
        if not f.endswith(".ogg"): continue
        p=f[:-4].split("-")
        if len(p)>=2: qkeys.add((p[0],p[1]))
gkeys=set()
root=os.path.join(ADD,"SpokenQuestsAudioGossip","generated","sounds","gossip")
for f in os.listdir(root) if os.path.isdir(root) else []:
    if f.endswith(".ogg"): gkeys.add(f[:-4].split("-")[0])
print("spoken en 任务键", len(qkeys), "闲聊键", len(gkeys))
mq=qkeys-qbase
mg=gkeys-gset
print("英文缺任务行", len(mq), "涉及任务", len({x[0] for x in mq}))
print("英文缺闲聊", len(mg))
print("任务样例", sorted(mq)[:8])
