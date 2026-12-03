import brotli, gzip, os, glob
tot_raw = tot_gz = tot_br = 0
for p in sorted(glob.glob("passages_static_*.json.gz")):
    raw = gzip.open(p, "rb").read()
    tot_raw += len(raw); tot_gz += os.path.getsize(p); tot_br += len(brotli.compress(raw, quality=11))
print("raw %.1f MB | gzip %.1f MB | brotli %.1f MB" % (tot_raw/1e6, tot_gz/1e6, tot_br/1e6))
