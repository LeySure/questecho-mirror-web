import io
p = r"C:\Users\xulis\WorkBuddy\2026-10-03-05-41-57\questecho-site\en\browse.html"
s = io.open(p, encoding="utf-8").read()
start = s.index("  Promise.all([")
end_marker = '  }).catch(function () {\n    document.getElementById("list").innerHTML = \'<p class="muted">Failed to load the library.</p>\';\n  });'
end = s.index(end_marker) + len(end_marker)
new = '''  var DIALECT_IDS = ["cantonese","sichuan","dongbei","henan","korean","german","spanish","spanish-latam","french","italian","japanese","portuguese","russian"];
  function fileSet(obj) {
    if (!obj) return null;
    var files = obj.files || obj;
    if (typeof files === "string") files = files.split(/\\s+/);
    var set = new Set();
    (files || []).forEach(function (f) { if (f) set.add(String(f)); });
    return set;
  }
  // 元数据（音频索引 + 各方言索引）与语料分开拉：语料先画，标记后到再补画一次。
  Promise.all([
    fetch("/data/audio_index.json?v=20261119p").then(function (r) { return r.json(); }),
    fetch("/data/dialect_cantonese_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_sichuan_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_dongbei_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_henan_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_korean_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_german_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_spanish_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_spanish-latam_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_french_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_italian_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_japanese_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_portuguese_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; }),
    fetch("/data/dialect_russian_index.json?v=20261129j").then(function (r) { return r.json(); }).catch(function () { return null; })
  ]).then(function (res) {
    audioSet = fileSet(res[0]);
    for (var i = 0; i < DIALECT_IDS.length; i++) dialectSets[DIALECT_IDS[i]] = fileSet(res[i + 1]);
    render();
  }).catch(function () {});

  (async function loadLibrary() {
    try {
      var idx = await (await fetch("/data/passages_en_index.json")).json();
      var n = idx.shards || 8;
      var parts = new Array(n);
      function gather() { var out = []; for (var i = 0; i < n; i++) if (parts[i]) out = out.concat(parts[i]); return out; }
      function loadOne(i) {
        return fetch("/data/passages_en_" + String(i).padStart(2, "0") + ".json?v=20261129j")
          .then(function (r) { return r.json(); })
          .then(function (j) { parts[i] = j || []; })
          .catch(function () { parts[i] = []; });
      }
      // 先等前两片，够画满第一页就先出画面，剩下几片后台继续。
      var FIRST = Math.min(2, n);
      var first = [];
      for (var f = 0; f < FIRST; f++) first.push(loadOne(f));
      await Promise.all(first);
      all = gather(); stats(); render();
      var rest = [];
      for (var k = FIRST; k < n; k++) rest.push(loadOne(k));
      await Promise.all(rest);
      all = gather(); stats(); render();
    } catch (e) {
      document.getElementById("list").innerHTML = '<p class="muted">Failed to load the library.</p>';
    }
  })();'''
s = s[:start] + new + s[end:]
io.open(p, "w", encoding="utf-8", newline="").write(s)
print("en browse rewritten", len(s))
