import io, re, subprocess, sys, os, tempfile
for p in ("browse.html", r"en\browse.html"):
    s = io.open(p, encoding="utf-8").read()
    blocks = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", s, re.S)
    ok = True
    for i, b in enumerate(blocks):
        if not b.strip():
            continue
        t = os.path.join(tempfile.gettempdir(), "chk_%d.js" % i)
        io.open(t, "w", encoding="utf-8").write(b)
        r = subprocess.run(["node", "--check", t], capture_output=True, text=True)
        if r.returncode != 0:
            ok = False
            print(p, "block", i, "FAIL", r.stderr[:400])
    print(p, "scripts", len(blocks), "syntax", "ok" if ok else "FAIL")
