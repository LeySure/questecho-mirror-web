import os, json, io, collections
p=r"C:\Program Files (x86)\World of Warcraft\_forever_\Interface\@@AddOns"
for d in sorted(os.listdir(p)):
    if not d.startswith("SpokenQuestsAudio"): continue
    root=os.path.join(p,d,"generated","sounds")
    if not os.path.isdir(root): 
        print(d,"(no sounds)"); continue
    n=0; samples=[]
    for dp,_,fs in os.walk(root):
        for f in fs:
            if f.lower().endswith(".ogg"):
                n+=1
                if len(samples)<2: samples.append(os.path.relpath(os.path.join(dp,f),root).replace("\\","/"))
    print("%-32s %5d  %s" % (d,n,samples))
