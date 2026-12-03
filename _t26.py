import json, io, os, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
ADD=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
idx=json.load(io.open(os.path.join(site,"zhcn_full_index_20261124.json"),encoding="utf-8"))
ours={row[0] for row in idx}
spoken=set()
for mod in ("SpokenQuestsAudioShared_zhCN","SpokenQuestsAudioAlliance_zhCN","SpokenQuestsAudioHorde_zhCN","SpokenQuestsAudioGossip_zhCN"):
    root=os.path.join(ADD,mod,"generated","sounds")
    for dp,_,fs in os.walk(root):
        for f in fs:
            if f.lower().endswith(".ogg"):
                spoken.add(os.path.relpath(os.path.join(dp,f),root).replace("\\","/"))
print("spoken zh 总数", len(spoken), "| 我们有", len(ours))
new=spoken-ours
print("新增候选", len(new))
cats=collections.Counter(x.split("/")[0] for x in new)
print(cats)
print("样例", sorted(new)[:10])
# 反向：我们有但 Spoken 没有（自产 TTS 等）
print("我们有而 Spoken 无", len(ours-spoken))
