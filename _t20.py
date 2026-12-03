import json, io, random, urllib.request
j=json.load(io.open(r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\data\dialect_henan_index.json",encoding="utf-8"))
fs=j["files"]
named=[f for f in fs if "-accept" in f]
print("总数",len(fs),"名字式",len(named))
print("样例",named[:6])
def head(u):
    try:
        r=urllib.request.Request(u,headers={"Range":"bytes=0-0","User-Agent":"Mozilla/5.0"})
        return urllib.request.urlopen(r,timeout=15).status
    except Exception as e:
        return getattr(e,"code",str(e)[:40])
for f in named[:4]:
    print(f, head("https://questecho.dpdns.org/audio/dialect/henan/"+f))
