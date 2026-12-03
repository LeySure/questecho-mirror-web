import json, io, os, gzip, glob, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
DATA=os.path.join(site,"data")
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
KIND={"accept":"accept","progress":"progress","complete":"complete"}
codex_q=set(); codex_g=set()
for p in glob.glob(os.path.join(DATA,"codex_zone_*.json.gz")):
    d=json.loads(gzip.decompress(open(p,"rb").read()))
    for q in d.get("quests") or []:
        qid=str(q.get("q"))
        for l in q.get("lines") or []:
            codex_q.add((qid,l.get("k")))
    for it in d.get("items") or []: pass
print("codex 任务行键", len(codex_q))

# zh 新增
idx=json.load(io.open(os.path.join(site,"zhcn_full_index_20261124.json"),encoding="utf-8"))
ours={row[0] for row in idx}
def norm(rel):
    d,f=(rel.split("/",1)+[""])[:2] if "/" in rel else ("",rel)
    n=f[:-4] if f.endswith(".ogg") else f
    if d=="quests":
        p=n.split("-"); return ("quests",p[0],p[1] if len(p)>1 else "")
    return (d,n.split("-")[0],"")
ours_n={norm(x) for x in ours}
spoken=[]
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN","SpokenQuestsAudioGossip_zhCN"):
    root=os.path.join(ADD,mod,"generated","sounds")
    for dp,_,fs in os.walk(root):
        for f in fs:
            if f.lower().endswith(".ogg"):
                rel=os.path.relpath(os.path.join(dp,f),root).replace("\\","/")
                spoken.append((mod,rel))
sn={norm(r) for _,r in spoken}
newkeys=sn-ours_n
newq=[k for k in newkeys if k[0]=="quests" and (k[1],k[2]) in codex_q]
print("zh 新增(全)", len(newkeys), "其中命中我们宝典行", len(newq), "涉及任务", len({k[1] for k in newq}))
# 有多少条已有别的变体（说明只是配音演员变体）
have_base={ (k[1],k[2]) for k in ours_n if k[0]=="quests" }
variant_only=[k for k in newq if (k[1],k[2]) in have_base]
print("  其中只是变体(同任务行已有音频)", len(variant_only), "真正没音频的行", len(newq)-len(variant_only))

# en 缺口
jb=json.load(io.open(os.path.join(DATA,"en_bind.json"),encoding="utf-8"))
eb=set()
for k in jb.get("q") or {}:
    qid,kind=k.split("|",1)
    eb.add((qid,{"quest_accept":"accept","quest_progress":"progress","quest_complete":"complete"}.get(kind,kind)))
eq=set()
eg=set()
for mod in ("SpokenQuestsAudioShared","SpokenQuestsAudioAlliance","SpokenQuestsAudioHorde"):
    root=os.path.join(ADD,mod,"generated","sounds","quests")
    for f in (os.listdir(root) if os.path.isdir(root) else []):
        if f.endswith(".ogg"):
            p=f[:-4].split("-")
            if len(p)>=2: eq.add((p[0],p[1]))
gap=[k for k in codex_q if k not in eb]
gap_sp=[k for k in gap if k in eq]
print("英文：宝典行无英文绑定", len(gap), "其中 Spoken 有音", len(gap_sp), "涉及任务", len({k[0] for k in gap_sp}))
