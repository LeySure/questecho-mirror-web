import json, io, os, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
j=json.load(io.open(os.path.join(site,"data","en_bind.json"),encoding="utf-8"))
print("en_bind type",type(j).__name__,"n=",len(j))
ks=list(j)[:5] if isinstance(j,dict) else j[:5]
print("样本键",ks)
if isinstance(j,dict): print("样本值",[j[k] for k in ks][:3])
for mod in ("SpokenQuestsAudioShared","SpokenQuestsAudioAlliance","SpokenQuestsAudioHorde","SpokenQuestsAudioGossip"):
    root=os.path.join(ADD,mod,"generated","sounds")
    c=collections.Counter(); n=0
    for dp,_,fs in os.walk(root):
        for f in fs:
            if f.lower().endswith(".ogg"):
                n+=1
                rel=os.path.relpath(os.path.join(dp,f),root).replace("\\","/")
                c[rel.split("/")[0]]+=1
    print("%-28s %5d %s" % (mod,n,dict(c)))
