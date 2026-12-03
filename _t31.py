import re, io, os, collections
p=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns\SpokenQuestsAudioShared_zhCN\generated"
s=io.open(os.path.join(p,"text_table.lua"),encoding="utf-8",errors="ignore").read()
keys=re.findall(r'\["([^"]+)"\]\s*=', s)
print("keys",len(keys))
kinds=collections.Counter(k.split("-")[-1] for k in keys)
print(kinds.most_common(10))
s2=io.open(os.path.join(p,"quest_id_lookups.lua"),encoding="utf-8",errors="ignore").read()[:400]
print(s2)
