import gzip, json, time
t=time.time(); s=gzip.open(r"passages_static.json.gz","rb").read(); print("gz read", round(time.time()-t,2), len(s))
t=time.time(); d=json.loads(s); print("parse", round(time.time()-t,2), len(d))
