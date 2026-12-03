import json, gzip, collections
rows = json.load(open("passages_static.json", encoding="utf-8"))
print("rows", len(rows))
texts = collections.Counter(r["text"] for r in rows)
print("unique text", len(texts), "dup bytes saved", sum(len(t)*(c-1) for t,c in texts.items())/1e6, "MB")
# 短键 + 空值省略 估计
def pack(r):
    o = {}
    for k, v in r.items():
        if v in ("", None, False) and k not in ("mandarin",):
            continue
        o[k] = v
    return o
raw = json.dumps(rows, ensure_ascii=False, separators=(",", ":"))
short = json.dumps([pack(r) for r in rows], ensure_ascii=False, separators=(",", ":"))
print("raw %.1f MB, 省空字段后 %.1f MB, gz 前 %.1f MB" % (len(raw)/1e6, len(short)/1e6, len(gzip.compress(short.encode(), 9))/1e6))
print("raw gz %.1f MB" % (len(gzip.compress(raw.encode(), 9))/1e6))
