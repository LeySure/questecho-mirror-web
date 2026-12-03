import re, io, os, json, gzip, glob, collections
site=r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site"
C=r"C:\Leysure\World of Warcraft 3.3.5a\Interface\AddOns\QuestEchoData-zhCN\generated\compendium.lua"
game={}
for line in io.open(C,encoding="utf-8",errors="ignore"):
    m=re.match(r'\t\t\[(\d+)\] = \{ (\d+), "', line)
    if m: game[m.group(1)]=m.group(2)
site_q={}
for p in glob.glob(os.path.join(site,"data","codex_zone_*.json.gz")):
    d=json.load(gzip.open(p,"rt",encoding="utf-8"))
    for q in d.get("quests") or []: site_q[str(q["q"])]=str(d["id"])
print("游戏宝典任务", len(game), "官网宝典任务", len(site_q))
only_game=set(game)-set(site_q); only_site=set(site_q)-set(game)
print("只在游戏里", len(only_game), "只在官网", len(only_site))
print("只在游戏里的地区分布", collections.Counter(game[q] for q in only_game).most_common(10))
print("只在官网的地区分布", collections.Counter(site_q[q] for q in only_site).most_common(10))
