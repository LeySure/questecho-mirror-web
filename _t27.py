import json, io, os, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
idx=json.load(io.open(os.path.join(site,"zhcn_full_index_20261124.json"),encoding="utf-8"))
ours={row[0] for row in idx}
def base(rel):
    d,f=rel.split("/",1) if "/" in rel else ("",rel)
    n=f[:-4] if f.endswith(".ogg") else f
    if d=="quests":
        p=n.split("-")
        return ("quests", p[0]+"-"+(p[1] if len(p)>1 else ""))
    return (d, n.split("-")[0])
obase={base(x) for x in ours}
spoken=set()
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN","SpokenQuestsAudioGossip_zhCN"):
    root=os.path.join(ADD,mod,"generated","sounds")
    for dp,_,fs in os.walk(root):
        for f in fs:
            if f.lower().endswith(".ogg"):
                spoken.add(os.path.relpath(os.path.join(dp,f),root).replace("\\","/"))
sbase={base(x) for x in spoken}
new=sbase-obase
print("zh 归一化：Spoken", len(sbase), "我们", len(obase), "缺", len(new))
print(collections.Counter(k[0] for k in new))
print(sorted(new)[:12])
