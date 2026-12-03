// QuestEcho 官网 — 公共逻辑：采集文本解析、提交、查询与统计

// 内置语料的贡献者标记。底库来自插件自带的中文对照表，不是玩家提交，
// 浏览页给它单独打标，避免和真实投稿混为一谈。
var QE_SEED_MARK = "内置语料";

// stats.json 单独用这个版本号，改统计口径/重算投稿时只失效这 1KB 文件，
// 不跟着 QE_DATA_BUILD 一起让整份台词库缓存作废。
var QE_STATS_BUILD = "20261123a";

// 任务详情按任务段落显示发布者。任务 ID → { a: 接任务/进行中, c: 交任务 }。
// 每项是 [NPC 中文名, 头像编号]；没有对应 NPC 就不显示名字和头像。
var QUEST_NPC = { "419": { a: ["驾驶员塞克·锤足", 5131], c: ["驾驶员塞克·锤足", 5131] } };

// =====================================================================
// 静态数据层（本地静态语料 + Cloudflare 投稿后端的救急通道）
// 数据 = 本地官方语料 data/passages_static.json + Cloudflare 投稿后端。
// 全部在浏览器内存里筛选/计数/分页，不再依赖任何数据库，域名不变、音频同域。
// =====================================================================
let _qeDataset = null;
let _qeDatasetPromise = null;

// 带超时的 fetch：弱网/服务端挂起时最多等 ms 毫秒，超时抛 AbortError。
// 超时值按文件大小选（小文件 12~15s，大语料 60~120s），防止请求永久悬挂。
function qeFetchT(url, ms, opt) {
  // 上古浏览器没有 AbortController：不能中断请求，但也不能让它永远悬挂。
  // 用 Promise 包一层超时，成功/失败两条分支都清定时器（不用 finally，iOS 11.2 无此方法）。
  if (typeof AbortController !== "function") {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error("请求超时"));
      }, ms || 45000);
      fetch(url, opt || {}).then(
        function (r) { if (done) return; done = true; clearTimeout(timer); resolve(r); },
        function (e) { if (done) return; done = true; clearTimeout(timer); reject(e); }
      );
    });
  }
  var ctl = new AbortController();
  var timer = setTimeout(function () { ctl.abort(); }, ms || 45000);
  var clear = function () { clearTimeout(timer); };
  // 不用 Promise.prototype.finally：iOS Safari 11.2 及更早没有它，会让所有数据请求
  // 在同步阶段抛 TypeError（表现为「页面能开、内容永远载入中」）。then 两分支等效。
  return fetch(url, Object.assign({}, opt || {}, { signal: ctl.signal })).then(
    function (r) { clear(); return r; },
    function (e) { clear(); throw e; }
  );
}

// 投稿后端基址推导（见 config.js 注释）
function qeApiBase() {
  if (window.QE_API_BASE && window.QE_API_BASE.trim()) return window.QE_API_BASE.trim();
  return location.origin + "/api";
}

// ---- 音频索引（data/audio_index.json）------------------------------------
// 背景：CF 投稿行存在 D1 里，audio_url 需要"回填接口"才能写回，而 Worker 只有
// 投稿/投票接口（没有回填通道）→ 玩家投稿即使语音已做好也听不到。
// 解法：发布流程把新音频拷进网站 audio/ 后重生成 audio_index.json（文件名清单），
// 前端按 <qid>-<event>.ogg 的固定命名规则直接命中 —— 音频一上线, 投稿立刻可播，
// 不依赖任何 D1 写操作。官方语料行同样兜底推导（静态包万一漏绑也能救）。
let _qeAudioIndex = null;
let _qeAudioIndexPromise = null;
const QE_KIND2EV = { quest_accept: "accept", quest_complete: "complete", quest_progress: "progress" };

function _fetchAudioIndex() {
  if (_qeAudioIndex) return Promise.resolve(_qeAudioIndex);
  if (_qeAudioIndexPromise) return _qeAudioIndexPromise;
  _qeAudioIndexPromise = (async () => {
    const build = window.QE_DATA_BUILD || "";
    const cands = [];
    if (typeof DecompressionStream === "function") {
      cands.push({ url: "data/audio_index.json.gz?v=" + build, gz: true });
    }
    cands.push({ url: "data/audio_index.json?v=" + build, gz: false });
    for (const c of cands) {
      try {
        // 10 秒足够拿一个 116KB 的清单；它只是可选增强（失败即空集、不推导），
        // 原先给 30 秒意味着异常时整张台词库要干等半分钟才出得来。
        const res = await qeFetchT(c.url, 10000);
        if (!res.ok) continue;
        if (c.gz) {
          qeWarmCache(c.url, res.clone());   // 与语料同待遇：首访补写，二次访问 0 下载
          const obj = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
          _qeAudioIndex = new Set(obj.files || []);
          return _qeAudioIndex;
        }
        qeWarmCache(c.url, res.clone());
        const obj = await res.json();
        _qeAudioIndex = new Set(obj.files || []);
        return _qeAudioIndex;
      } catch (e) { /* 换下一候选 */ }
    }
    _qeAudioIndex = new Set();   // 拿不到就空集：不推导，不阻断其它功能
    return _qeAudioIndex;
  })();
  return _qeAudioIndexPromise;
}

// ---- 方言音频索引（data/dialect_<id>_index.json，每种方言一张）------------
// 已上线的方言音与普通话同名，托管在 audio/dialect/<id>/ 下；这张清单决定哪几条
// 能出该方言按钮（音色逐条克隆自普通话版）。拿不到就空集：不出按钮，不阻断。
let _qeDialectIndexes = null;   // { <方言id>: Set(去掉 audio/ 前缀的相对路径) }
let _qeDialectIndexPromise = null;
function qeDialectIds() {
  // 普通话就是 audio_url 本身，没有独立目录；"计划中"的方言还没有索引文件。
  return (window.QE_DIALECTS || []).filter(function (d) {
    // 英文不做克隆索引：地址来自 Tigris，按任务 ID / hash 直接绑定，不额外拉一份清单。
    return d.id !== "mandarin" && d.id !== "english" && !d.planned;
  }).map(function (d) { return d.id; });
}
function _fetchDialectIndex() {
  if (_qeDialectIndexes) return Promise.resolve(_qeDialectIndexes);
  if (_qeDialectIndexPromise) return _qeDialectIndexPromise;
  _qeDialectIndexPromise = (async () => {
    const build = window.QE_DATA_BUILD || "";
    const out = {};
    await Promise.all(qeDialectIds().map(async function (id) {
      // 裸 json 合计 590KB（粤语 370KB + 四川话 217KB），gz 后 ~110KB。
      // 首页统计区也要按行算方言命中，这份清单不再只是台词库的私货，统一走 gz 优先。
      const cands = [];
      if (typeof DecompressionStream === "function") {
        cands.push({ url: "data/dialect_" + id + "_index.json.gz?v=" + build, gz: true });
      }
      cands.push({ url: "data/dialect_" + id + "_index.json?v=" + build, gz: false });
      for (const c of cands) {
        try {
          const res = await qeFetchT(c.url, 10000);
          if (!res.ok) continue;
          qeWarmCache(c.url, res.clone());
          const obj = c.gz
            ? await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json()
            : await res.json();
          out[id] = new Set((obj && obj.files) || obj || []);
          return;
        } catch (e) { /* 换下一候选 */ }
      }
    }));
    _qeDialectIndexes = out;
    return out;
  })();
  return _qeDialectIndexPromise;
}

// ---- 物品（书籍）语音绑定表（data/item_audio_bind.json）--------------------
// 背景：物品行（kind='item'）既没有 quest_id 可拼命名，也没有 npc_id 可哈希——
// 唯一钥匙是文本本身。本地 363 个物品语音（book-<pageId>.ogg 单页 /
// bookall-<首页Id>.ogg 整本）与网站的对应关系由 _apply_item_bindings.js
// 离线算好（页库文本匹配，见 questecho-tools），产物就是这张表：
// 去空白文本 → audio_url。投稿行的 audio_url 同样没有 D1 回填通道，查表补绑。
let _qeItemBind = null;
let _qeItemBindPromise = null;

// 与 _apply_item_bindings.js 的 matchKey 一致：去掉全部空白后作键
function _qeTextKey(t) {
  return String(t || "").replace(/\s/g, "");
}

function _fetchItemBind() {
  if (_qeItemBind) return Promise.resolve(_qeItemBind);
  if (_qeItemBindPromise) return _qeItemBindPromise;
  _qeItemBindPromise = (async () => {
    const build = window.QE_DATA_BUILD || "";
    const cands = [];
    if (typeof DecompressionStream === "function") {
      cands.push({ url: "data/item_audio_bind.json.gz?v=" + build, gz: true });
    }
    cands.push({ url: "data/item_audio_bind.json?v=" + build, gz: false });
    for (const c of cands) {
      try {
        const res = await qeFetchT(c.url, 10000);
        if (!res.ok) continue;
        qeWarmCache(c.url, res.clone());
        let obj;
        if (c.gz) {
          obj = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
        } else {
          obj = await res.json();
        }
        _qeItemBind = (obj && obj.bind) || {};
        return _qeItemBind;
      } catch (e) { /* 换下一候选 */ }
    }
    _qeItemBind = {};   // 拿不到就空表：物品行不可播放，不阻断其它功能
    return _qeItemBind;
  })();
  return _qeItemBindPromise;
}

// ---- 闲聊（gossip）音频绑定表 ----------------------------------------------
// 闲聊文件名是 md5(npc_id + 去空白文本) 的 32 位 hash，无法像任务类那样从
// qid+event 推出来，所以 2026-11-10 之前投稿的闲聊即使语音早已上线也标「待配音」。
// 表由 outputs/_gen_gossip_bind.py 生成：key = md5(npc_id + "|" + 去空白文本)，
// value = 实际 ogg 文件名。投稿快照刷新后重跑该脚本即可。
let _qeGossipBind = null;
let _qeGossipBindPromise = null;

function _fetchGossipBind() {
  if (_qeGossipBind) return Promise.resolve(_qeGossipBind);
  if (_qeGossipBindPromise) return _qeGossipBindPromise;
  _qeGossipBindPromise = (async () => {
    const build = window.QE_DATA_BUILD || "";
    const cands = [];
    if (typeof DecompressionStream === "function") {
      cands.push({ url: "data/gossip_audio_bind.json.gz?v=" + build, gz: true });
    }
    cands.push({ url: "data/gossip_audio_bind.json?v=" + build, gz: false });
    for (const c of cands) {
      try {
        const res = await qeFetchT(c.url, 10000);
        if (!res.ok) continue;
        qeWarmCache(c.url, res.clone());
        let obj;
        if (c.gz) {
          obj = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
        } else {
          obj = await res.json();
        }
        _qeGossipBind = (obj && obj.bind) || {};
        return _qeGossipBind;
      } catch (e) { /* 换下一候选 */ }
    }
    _qeGossipBind = {};   // 拿不到就空表：闲聊不推导，不阻断其它功能
    return _qeGossipBind;
  })();
  return _qeGossipBindPromise;
}

// ---- 语音评价票数（后端 /votes 全量拉取）-----------------------------------
// 为什么需要单独拉：官方语料行（off_*）不在后端 submissions 表里，票数拿不到
// LEFT JOIN 的兜底，此前永远显示 0 —— 表现为「投完票一刷新就没了，也筛不出
// 有差评」。这里在加载数据集时一次性取回全部非零票数，回填到每一行。
// 拿不到（后端不可达 / 超时）就当作全 0：浏览不中断，与投稿降级同一策略。
let _qeVoteMap = null;
let _qeVoteMapPromise = null;

function _fetchVoteMap() {
  if (_qeVoteMap) return Promise.resolve(_qeVoteMap);
  if (_qeVoteMapPromise) return _qeVoteMapPromise;
  _qeVoteMapPromise = (async () => {
    // 2026-11-08：D1 免费层是**账号每日 500 万行读**，/api/votes 全表查询与
    // /api/submissions 一样会烧额度；超限后连 POST 投票都写不进去（错误码 7500）。
    // 官网不再打任何 D1 读接口，票数直读发版时从 /export 生成的静态快照。
    // 刷新快照 = outputs/_gen_submissions_static.py + bump QE_DATA_BUILD + 部署。
    try {
      const r = await qeFetchT("data/votes_static.json?v=" + (window.QE_DATA_BUILD || ""), 12000);
      const o = r.ok ? await r.json() : null;
      _qeVoteMap = (o && o.votes) || {};
    } catch (e) {
      _qeVoteMap = {};
    }
    return _qeVoteMap;
  })();
  return _qeVoteMapPromise;
}

// 票数键形如 <entry_id>@<语音版本>（off_123@cantonese）。迁移前的裸 entry_id 视为普通话。
function _splitEntryId(key) {
  const k = String(key || "");
  const at = k.indexOf("@");
  return at > 0 ? [k.slice(0, at), k.slice(at + 1)] : [k, "mandarin"];
}

// 把票数回填到行上（{ "off_1@mandarin": [up, down], "off_1@sichuan": [up, down] }）。
// 一条台词可能同时有三份配音，票按语音分开记：
//   r.votesByDialect = { mandarin: [u, d], sichuan: [u, d] }
//   r.votes_up/down  = 各语音合计（供「有赞 / 有差评」筛选与「差评最多」排序）
function _applyVotes(rows, vmap) {
  if (!vmap) return;
  const keys = Object.keys(vmap);
  // 空表有两种可能：确实没人投过，或 /votes 拉取失败。后者不能把接口
  // （投稿行 LEFT JOIN）给的票数清零，所以直接跳过。
  if (!keys.length) return;
  const perBase = Object.create(null);
  for (const k of keys) {
    const p = _splitEntryId(k);
    (perBase[p[0]] || (perBase[p[0]] = {}))[p[1]] = vmap[k];
  }
  for (const r of rows) {
    const m = perBase[r.id];
    if (!m) { if (!r.votesByDialect) r.votesByDialect = {}; continue; }
    r.votesByDialect = m;
    let up = 0, down = 0;
    for (const d in m) {
      up += m[d][0] || 0;
      down += m[d][1] || 0;
    }
    r.votes_up = up;
    r.votes_down = down;
  }
}

// 只补空、不覆盖已有值（静态包/后端显式给过 audio_url 的保持原样）
function _deduceAudio(rows) {
  if (!_qeAudioIndex || !_qeAudioIndex.size) return;
  for (const r of rows) {
    if (r.audio_url) continue;
    const ev = QE_KIND2EV[r.kind];
    const q = String(r.quest_id || "").trim();
    if (!ev || !q) continue;
    const fn = q + "-" + ev + ".ogg";
    if (_qeAudioIndex.has(fn)) {
      r.audio_url = "audio/" + fn;
      r.voiced = { mandarin: true };
    }
  }
}

// 物品行单独推导：文本去空白作键查 item_audio_bind.json（书籍语音绑定表）。
// 静态包里已绑定的行走不到这里（audio_url 非空即跳过），主要服务投稿行。
function _deduceItemAudio(rows) {
  if (!_qeItemBind || !Object.keys(_qeItemBind).length) return;
  for (const r of rows) {
    if (r.audio_url) continue;
    if (r.kind !== "item") continue;
    const url = _qeItemBind[_qeTextKey(r.text)];
    if (url) {
      r.audio_url = url;
      r.voiced = { mandarin: true };
    }
  }
}

// 闲聊行查绑定表：只认有 npc_id 的投稿行，命中即补 audio_url。
// 生成表时已校验 ogg 存在；这里再顺手用 audio_index 二次校验（拿不到索引时不阻断）。
function _deduceGossipAudio(rows) {
  if (!_qeGossipBind || !Object.keys(_qeGossipBind).length) return;
  for (const r of rows) {
    if (r.audio_url || r.kind !== "gossip") continue;
    const nid = String(r.npc_id || "").trim();
    if (!/^\d+$/.test(nid)) continue;
    const fn = _qeGossipBind[md5(nid + "|" + _qeTextKey(r.text))];
    if (!fn) continue;
    if (_qeAudioIndex && _qeAudioIndex.size && !_qeAudioIndex.has(fn)) continue;
    r.audio_url = "audio/" + fn;
    r.voiced = { mandarin: true };
  }
}

// 方言行标记：audio_url 文件名在某方言索引里 → voiced.<方言id> = true。
// 「语音版本 = 某方言」筛选与侧栏计数都靠这张标记；索引拿不到时为空操作。
function _applyDialectVoiced(rows) {
  if (!_qeDialectIndexes) return;
  const ids = Object.keys(_qeDialectIndexes);
  if (!ids.length) return;
  for (const r of rows) {
    if (!r.audio_url) continue;
    // 与 browse.html 一致: 用去掉 audio/ 前缀的相对路径(地区音带 maps/<id>/ 层级)
    const drel = String(r.audio_url).replace(/^audio\//, "");
    for (const id of ids) {
      if (_qeDialectIndexes[id].has(drel)) {
        if (!r.voiced) r.voiced = {};
        r.voiced[id] = true;
      }
    }
  }
}

// 台词库展示口径（2026-11-21，与 questecho-tools/_gen_site_data.js 的 _isIgnoredRow 一致）：
//   ① 整条文本只有一层 <> 包裹，而且没有配音 —— WoW 客户端的动作/旁白文本
//      （「<这具尸体残缺不全…>」），既无配音、也挂不到任务时，不进台词库。
//      如果有 audio_url / mandarin，或带 quest_id / quest_title，说明是真实任务旁白，
//      必须保留，不能因为尖括号就搜不到（2026-11-21 修）。
//   ② 既无 npc_id / quest_id，也无 npc_name / quest_title / book_name 的行 —— 查不到来源。
//      region（有 zone/name）与 item（有书名）天生没有 NPC/任务 ID，不在此列。
// 生成侧已按同一规则过滤（stats / 分片 / 投稿快照），这里再兜一层：
// 老浏览器读兜底的未压缩 passages_static.json 时也不会漏出来。
var _QE_NARRATION_RE = /^\s*<[^<>]*>\s*$/;
function _qeBlank(v) { return String(v === null || v === undefined ? "" : v).trim() === ""; }
function _qeKeptRow(r) {
  if (_QE_NARRATION_RE.test(String(r.text || "")) && !(r.audio_url || r.mandarin) && _qeBlank(r.quest_id) && _qeBlank(r.quest_title)) return false;
  var k = r.kind || "gossip";
  if (k === "region" || k === "item") return true;
  return !(_qeBlank(r.npc_id) && _qeBlank(r.quest_id) && _qeBlank(r.npc_name) &&
           _qeBlank(r.quest_title) && _qeBlank(r.book_name));
}

// 官方记录 -> 统一结构
function _mapOfficial(r, i) {
  const mand = !!r.mandarin;
  return {
    id: "off_" + i,
    source: "official",
    flavor: r.flavor || "",
    kind: r.kind || "gossip",
    npc_id: r.npc_id || "",
    npc_name: r.npc_name || "",
    quest_id: r.quest_id || "",
    quest_title: r.quest_title || "",
    text: r.text || "",
    book_name: r.book_name || "",    // 书籍标题（独立字段，作卡片标题 + 可搜索）
    book_pages: r.book_pages || null, // 书籍多页合并展示：[{n:页码, t:页文本, a:单页语音|null}]
    audio_url: r.audio_url || null,   // 相对路径 audio/<qid>-<event>.ogg，生产同域可读
    audio_lang: "zh",
    contributor: r.contributor || "", // 官方语料留空为「无贡献者」；「官方文本·xxx / 玩家昵称」原样带出
    voiced: { mandarin: mand },
    votes_up: 0,
    votes_down: 0,
    created_at: null,
  };
}

// 后端投稿 -> 统一结构
function _mapSubmission(s) {
  return {
    id: "sub_" + s.id,
    source: "submission",
    flavor: s.flavor || "",
    kind: s.kind || "gossip",
    npc_id: s.npc_id || "",
    npc_name: s.npc_name || "",
    quest_id: s.quest_id || "",
    quest_title: s.quest_title || "",
    text: s.text || "",
    audio_url: s.audio_url || null,
    audio_lang: s.audio_lang || "zh",
    contributor: s.contributor || "无名",
    voiced: { mandarin: !!s.audio_url },
    votes_up: s.votes_up || 0,
    votes_down: s.votes_down || 0,
    created_at: _qeTime(s.created_at),
  };
}

// 投稿时间归一：API 当前返回 epoch ms 数字，也兼容数字字符串与日期字符串。
// 历史坑（2026-10-12 修）：曾经直接 Date.parse(s.created_at)，而 Date.parse 只收
// 字符串 —— 传数字会被强转成 "1791768793000" 这种非法日期串，返回 NaN。
// 于是「最新收录」排序的时间键全变 0，整体退化成 id 字符串比较：
// "sub_99" 霸占榜首，玩家刚提交的 sub_785 沉到第 20 位，被误认为"没收录"。
function _qeTime(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return isFinite(v) ? v : 0;
  const n = Number(v);
  if (isFinite(n) && n > 1e12) return n; // 数字字符串形式的 epoch ms
  const p = Date.parse(v);
  return isNaN(p) ? 0 : p;
}

function _qeFind(id) {
  return _qeDataset ? _qeDataset.find(function (x) { return x.id === id; }) : null;
}

// 把已下载的数据文件顺手写进 Service Worker 缓存（qe-static-<BUILD>，名字与 sw.js 一致）。
// 全新访客的首访里，数据请求常发生在 SW 激活之前（拦截不到、存不进去），
// 这一步补写之后，第二次访问就能纯本地命中、0 下载。
function qeWarmCache(url, res) {
  try {
    if (!("caches" in window)) return;
    // sw.js 已把 /data/* 交回浏览器 HTTP 缓存（7 天），这里再往 Cache Storage
    // 写一份不会有人读，只是白占移动端配额（20 个分片约 4 MB）。
    if (url.indexOf("data/") === 0 || url.indexOf("/data/") >= 0) return;
    caches.open("qe-static-" + (window.QE_BUILD || "0"))
      .then(function (c) { return c.put(url, res); })
      .catch(function () {});
  } catch (e) {}
}

// 官方语料加载：优先 gzip 预压缩版（主域名没有传输层压缩，11MB 裸传太慢；
// .gz 约 3.4MB，用浏览器自带 DecompressionStream 现场解压），
// 浏览器不支持解压或 .gz 缺失/失败时自动回退未压缩 .json（老路保持可用）。
// 每个候选最多试 2 次；HTTP 4xx（文件不存在类）直接换候选，不空转。
async function _fetchOfficialJSON() {
  const build = window.QE_DATA_BUILD || "";
  const cands = [];
  if (typeof DecompressionStream === "function") {
    cands.push({ url: "data/passages_static.json.gz?v=" + build, gz: true, to: 60000 });
  }
  cands.push({ url: "data/passages_static.json?v=" + build, gz: false, to: 120000 });
  let lastErr = null;
  for (const c of cands) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await qeFetchT(c.url, c.to);
        if (!res.ok) { const e = new Error("HTTP " + res.status); e.http = res.status; throw e; }
        if (c.gz) {
          qeWarmCache(c.url, res.clone());   // clone 必须在读 body 之前
          const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
          return await new Response(stream).json();
        }
        qeWarmCache(c.url, res.clone());
        return await res.json();
      } catch (e) {
        lastErr = e;
        if (e && e.http >= 400 && e.http < 500) break;  // 文件不存在/被拒：换下一候选
      }
    }
  }
  throw new Error("语料文件加载失败：" + ((lastErr && lastErr.message) || lastErr));
}

// 可选数据放行闸：音频索引 / 方言索引 / 绑表 / 票数 / 投稿快照，合计 1MB 上下，
// 以前和首屏分片一起发车，把国内 250KB/s 的带宽全占住，首屏反而被拖慢。
// 现在等首屏第一帧落地再放行（兜底 2.5 秒），先让用户看到内容。
var _qeGateResolve = null;
var _qeGate = new Promise(function (r) { _qeGateResolve = r; });
function _qeMarkFirstPaint() {
  if (_qeGateResolve) { var r = _qeGateResolve; _qeGateResolve = null; r(); }
}
setTimeout(_qeMarkFirstPaint, 2500);

// 首屏预览片：语料末尾 60 行（默认排序「最新」= id.desc 的最前面几条）。
// 2026-12-03：首访先拿这 11KB 左右把第一页画出来，不必对着空屏等一整个分片。
async function _fetchHead() {
  const build = window.QE_DATA_BUILD || "";
  const cands = [];
  if (typeof DecompressionStream === "function") {
    cands.push({ url: "data/passages_static_head.json.gz?v=" + build, gz: true, to: 12000 });
  }
  cands.push({ url: "data/passages_static_head.json?v=" + build, gz: false, to: 20000 });
  for (const c of cands) {
    try {
      const res = await qeFetchT(c.url, c.to);
      if (!res.ok) continue;
      if (c.gz) {
        const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
        return await new Response(stream).json();
      }
      return await res.json();
    } catch (e) { /* 换候选 */ }
  }
  throw new Error("预览片不可用");
}

// 官方语料：分片按「新 → 旧」取，每批 3 片，到一批就刷新一次列表。
// 以前先等前 3 片（约 620KB）才出首屏，国内 250KB/s 的链路要 2.5 秒；
// 现在预览片先到先画，分片从最新的一片开始补，首屏基本只剩一次往返。
async function _fetchOfficial(onPartial) {
  const build = window.QE_DATA_BUILD || "";
  // 预览片先发车（11KB），不等它、也不让它被分片挤掉
  _fetchHead().then(function (rows) {
    if (onPartial && Array.isArray(rows) && rows.length) {
      try { onPartial(rows); } catch (e) { /* 首屏渲染失败不影响全量 */ }
      _qeMarkFirstPaint();
    }
  }).catch(function () {});
  try {
    const idxRes = await qeFetchT("data/passages_static_index.json?v=" + build, 15000);
    if (idxRes.ok) {
      const idx = await idxRes.json();
      if (idx && idx.shards > 0) {
        const parts = new Array(idx.shards);
        const order = [];
        for (let i = idx.shards - 1; i >= 0; i--) order.push(i);
        const BATCH = 3;
        for (let k = 0; k < order.length; k += BATCH) {
          await Promise.all(order.slice(k, k + BATCH).map(function (i) {
            return _fetchShard(build, i).then(function (arr) { parts[i] = arr; });
          }));
          if (onPartial) {
            // 按分片原顺序拼，保证映射出的 id 与全量时一致（默认排序靠 id 倒序）
            const acc = [];
            for (let i = 0; i < idx.shards; i++) {
              const arr = parts[i];
              if (arr && arr.length) for (const r of arr) acc.push(r);
            }
            if (acc.length) {
              try { onPartial(acc); } catch (e) { /* 半份渲染失败不影响全量 */ }
              _qeMarkFirstPaint();
            }
          }
        }
        const rawRows = [];
        for (const arr of parts) {
          if (arr && arr.length) for (const r of arr) rawRows.push(r);
        }
        if (rawRows.length) return rawRows;
      }
    }
  } catch (e) { /* 分片不可用，走整包兜底 */ }
  // 兜底：单个大文件（旧版 / 分片缺失时的退路）
  const base = await _fetchOfficialJSON();
  return base;
}

async function _fetchShard(build, i) {
  const name = "data/passages_static_" + String(i).padStart(2, "0");
  const cands = [];
  // 预压缩 brotli 分片优先：_headers 让 .json.br 以 Content-Encoding: br 直出，
  // 浏览器原生解码（21 片合计 3.0MB，比离线 gzip 的 4.2MB 小 28%），浏览器拿到坏响应会走下一档。
  cands.push({ url: name + ".json.br?v=" + build, gz: false, to: 30000 });
  cands.push({ url: name + ".json?v=" + build, gz: false, to: 30000 });
  if (typeof DecompressionStream === "function") {
    cands.push({ url: name + ".json.gz?v=" + build, gz: true, to: 30000 });
  }
  for (const c of cands) {
    try {
      const res = await qeFetchT(c.url, c.to);
      if (!res.ok) continue;
      if (c.gz) {
        qeWarmCache(c.url, res.clone());
        const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
        return await new Response(stream).json();
      }
      qeWarmCache(c.url, res.clone());
      return await res.json();
    } catch (e) { /* 换候选 */ }
  }
  return [];
}

// 地区台词加载（「地区」类型）：与官方语料同款 gzip 优先 + 回退逻辑。
// 地区数据量小（~194KB gz），并行加载不拖累主语料。
async function _fetchRegionsJSON() {
  const build = window.QE_DATA_BUILD || "";
  const cands = [];
  if (typeof DecompressionStream === "function") {
    cands.push({ url: "data/passages_regions.json.gz?v=" + build, gz: true, to: 30000 });
  }
  cands.push({ url: "data/passages_regions.json?v=" + build, gz: false, to: 60000 });
  let lastErr = null;
  for (const c of cands) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await qeFetchT(c.url, c.to);
        if (!res.ok) { const e = new Error("HTTP " + res.status); e.http = res.status; throw e; }
        if (c.gz) {
          qeWarmCache(c.url, res.clone());
          const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
          return await new Response(stream).json();
        }
        qeWarmCache(c.url, res.clone());
        return await res.json();
      } catch (e) {
        lastErr = e;
        if (e && e.http >= 400 && e.http < 500) break;
      }
    }
  }
  throw new Error("地区数据加载失败：" + ((lastErr && lastErr.message) || lastErr));
}

// 地区行 -> 统一结构（字段对齐 _mapOfficial，便于后续统一的计数/筛选/试听/投票）。
// id 用 off_(1000000+i)：与官方 off_<i>（≤26585）错开，且仍匹配投票白名单 ^(off|sub)_\d{1,7}$。
function _mapRegion(r, i) {
  const mand = !!r.mandarin;
  return {
    id: "off_" + (1000000 + i),
    source: "region",
    flavor: r.flavor || "",
    kind: "region",
    npc_id: "",
    npc_name: "",
    quest_id: "",
    quest_title: "",
    zone: r.zone || "",
    name: r.name || "",
    text: r.text || "",
    audio_url: r.audio_url || null,
    audio_lang: "zh",
    contributor: "",
    voiced: { mandarin: mand },
    votes_up: 0,
    votes_down: 0,
    created_at: null,
  };
}

// 首领台词加载（「首领」类型）：与地区同款 gzip 优先 + 回退逻辑。
// 235 行 / gz 约 60KB，跟地区并行拉，不阻塞主语料。
async function _fetchBossesJSON() {
  const build = window.QE_DATA_BUILD || "";
  const cands = [];
  if (typeof DecompressionStream === "function") {
    cands.push({ url: "data/passages_dungeon_bosses.json.gz?v=" + build, gz: true, to: 30000 });
  }
  cands.push({ url: "data/passages_dungeon_bosses.json?v=" + build, gz: false, to: 60000 });
  let lastErr = null;
  for (const c of cands) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await qeFetchT(c.url, c.to);
        if (!res.ok) { const e = new Error("HTTP " + res.status); e.http = res.status; throw e; }
        if (c.gz) {
          qeWarmCache(c.url, res.clone());
          const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
          return await new Response(stream).json();
        }
        qeWarmCache(c.url, res.clone());
        return await res.json();
      } catch (e) {
        lastErr = e;
        if (e && e.http >= 400 && e.http < 500) break;
      }
    }
  }
  throw new Error("首领数据加载失败：" + ((lastErr && lastErr.message) || lastErr));
}

// 首领行 -> 统一结构（字段对齐 _mapOfficial / _mapRegion）。
// id 用 off_(2000000+i)：与官方 off_<i>（≤26585）、地区 off_(1000000+i) 都错开，
// 仍匹配投票白名单 ^(off|sub)_\d{1,7}$。
function _mapBoss(r, i) {
  const mand = !!r.mandarin;
  return {
    id: "off_" + (2000000 + i),
    source: "boss",
    flavor: r.flavor || "",
    kind: "boss",
    npc_id: r.npc_id || "",
    npc_name: r.npc_name || "",
    quest_id: "",
    quest_title: "",
    zone: r.zone || "",
    dungeon: r.dungeon || "",
    name: r.name || "",
    text: r.text || "",
    audio_url: r.audio_url || null,
    audio_lang: "zh",
    contributor: "",
    voiced: { mandarin: mand },
    votes_up: 0,
    votes_down: 0,
    created_at: null,
  };
}

// 投稿列表（single-flight，静态快照直读）。
// 2026-11-08：这条 /api/submissions?limit=5000 每次要读 3838 行 + LEFT JOIN，
// 是 D1 免费层 500 万行/日读额度的最大消耗者 —— 每天到下午就把额度烧光，
// 连 /api/votes 一起 500（点查还能过、全表查询全挂）。官网改为直接读发版时
// 生成的静态快照：数据来自 D1 /export 全量导出，不走行读额度，字段与 API 一致。
// 刷新数据 = 重跑 outputs/_gen_submissions_static.py + bump QE_DATA_BUILD + 部署。
let _qeSubsPromise = null;
function _fetchSubmissionsJSON() {
  if (_qeSubsPromise) return _qeSubsPromise;
  var subsBuild = window.QE_DATA_BUILD || "";
  // 2.4MB 投稿快照优先走 .gz（约 0.65MB）；不支持解压或请求失败时回落明文 JSON。
  _qeSubsPromise = (async function () {
    if (typeof DecompressionStream === "function") {
      try {
        var gzr = await qeFetchT("data/submissions_static.json.gz?v=" + subsBuild, 30000);
        if (gzr.ok) {
          return await new Response(gzr.body.pipeThrough(new DecompressionStream("gzip"))).json();
        }
      } catch (e) { /* 解压失败：回落明文 */ }
    }
    var r = await qeFetchT("data/submissions_static.json?v=" + subsBuild, 30000);
    if (!r.ok) throw new Error("snapshot HTTP " + r.status);
    return r.json();
  })()
    .catch(function (e) {
      console.warn("静态投稿快照不可用，仅显示官方语料：", e);
      _qeSubsPromise = null;   // 失败不缓存，下次进页面还能重试
      return null;
    });
  return _qeSubsPromise;
}

// ---- 英文语音绑定表（data/en_bind.json）------------------------------------
// 中文行和英文语音包不是同一套文件名，靠任务 ID / 闲聊音频 hash / 地图路径对齐。
// 拿不到就空表：不阻断，也不出英文按钮。
let _qeEnBind = null;
let _qeEnBindPromise = null;
function _fetchEnBind() {
  if (_qeEnBind) return Promise.resolve(_qeEnBind);
  if (_qeEnBindPromise) return _qeEnBindPromise;
  const build = window.QE_DATA_BUILD || "";
  _qeEnBindPromise = (async () => {
    const cands = [];
    if (typeof DecompressionStream === "function") {
      cands.push({ url: "data/en_bind.json.gz?v=" + build, gz: true });
    }
    cands.push({ url: "data/en_bind.json?v=" + build, gz: false });
    for (const c of cands) {
      try {
        const res = await qeFetchT(c.url, 15000);
        if (!res.ok) continue;
        qeWarmCache(c.url, res.clone());
        const obj = c.gz
          ? await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json()
          : await res.json();
        _qeEnBind = obj;
        return obj;
      } catch (e) { /* 换下一候选 */ }
    }
    _qeEnBind = { base: "", q: {}, g: {}, m: {} };
    return _qeEnBind;
  })();
  return _qeEnBindPromise;
}
function _applyEnBind(rows) {
  const b = _qeEnBind;
  if (!b || !b.base) return;
  rows.forEach(function (r) {
    const u = String(r.audio_url || "");
    if (!u) return;
    let rel = "";
    if (r.kind === "gossip") {
      const h = (u.split("/").pop() || "").replace(/\.ogg$/, "");
      rel = (b.g || {})[h];
    } else if (r.kind === "region") {
      rel = (b.m || {})[u.split("/").slice(-2).join("/")];
    } else if (r.quest_id) {
      rel = (b.q || {})[r.quest_id + "|" + r.kind];
    }
    if (rel) {
      r.en_url = b.base + rel;
      r.voiced = r.voiced || {};
      r.voiced.english = true;   // 「语音版本 = 英文」筛选与计数直接用绑定结果
    }
  });
}

// 加载合并数据集：官方语料（必读）+ 后端投稿（可选）+ 地区台词（可选，不可达则只用官方）
async function loadDataset() {
  if (_qeDataset) return _qeDataset;
  if (_qeDatasetPromise) return _qeDatasetPromise;
  _qeDatasetPromise = (async () => {
    try {
      // 三件事并行发起，别再串联：
      //   ① 官方语料（必读）② 音频索引（可选增强，拿不到就跳过推导）
      //   ③ 后端投稿（可能不可达，失败降级为只显示官方）
      // 原先是「语料跑完才请求索引、索引完了才请求投稿」，三者延迟直接相加；
      // 现在总耗时取决于最慢的一个，且任何一路失败都不会连累其它两路。
      const idxPromise = _qeGate.then(function () { return _fetchAudioIndex(); }).catch(function () {});
      // 物品 / 闲聊语音绑定表（可选增强）：拿不到就跳过，对应行仅不可播放
      const itemBindPromise = _qeGate.then(function () { return _fetchItemBind(); }).catch(function () {});
      const gossipBindPromise = _qeGate.then(function () { return _fetchGossipBind(); }).catch(function () {});
      const enBindPromise = _qeGate.then(function () { return _fetchEnBind(); }).catch(function () {});
      // 票数（可选增强）：内部已兜底，失败返回空表，不阻断。
      const votePromise = _qeGate.then(function () { return _fetchVoteMap(); });
      // 投稿列表与 qeCountsLight 共用同一个 Promise，不重复发请求。
      const subsPromise = _qeGate.then(function () { return _fetchSubmissionsJSON(); });
      const regionsPromise = _qeGate.then(function () {
        return _fetchRegionsJSON().catch(function (e) {
          console.warn("地区数据不可达，跳过地区类型：", e);
          return null;
        });
      });
      const bossesPromise = _qeGate.then(function () {
        return _fetchBossesJSON().catch(function (e) {
          console.warn("首领数据不可达，跳过首领类型：", e);
          return null;
        });
      });
      // 方言索引也等首屏放行：以前是语料跑完才串行发起，白白多等一轮往返。
      const dialectPromise = _qeGate.then(function () {
        return _fetchDialectIndex().catch(function () { return null; });
      });
      const rawRows = await _fetchOfficial(function (earlyRaw) {
        // 首屏先渲染：只做最轻的映射（不推导音频、不合并投稿/地区/票数），
        // 播放按钮靠静态包里自带的 audio_url，够用。
        try {
          const early = earlyRaw.map(_mapOfficial).filter(_qeKeptRow);
          if (early.length && typeof window.qeOnPartial === "function") window.qeOnPartial(early);
        } catch (e) { /* 首屏只是提前画，失败就算了，全量照常 */ }
      });
      const rows = rawRows.map(_mapOfficial).filter(_qeKeptRow);
      await idxPromise;
      await dialectPromise;         // 各方言索引(拿到空集则不出该方言按钮)
      await itemBindPromise;
      await gossipBindPromise;
      await enBindPromise;
      await votePromise;
      const subs = await subsPromise;
      if (Array.isArray(subs)) {
        for (const s of subs) { const m = _mapSubmission(s); if (_qeKeptRow(m)) rows.push(m); }
      }
      const regions = await regionsPromise;
      if (Array.isArray(regions)) {
        regions.forEach(function (r, i) { const m = _mapRegion(r, i); if (_qeKeptRow(m)) rows.push(m); });
      }
      const bosses = await bossesPromise;
      if (Array.isArray(bosses)) {
        bosses.forEach(function (r, i) { const m = _mapBoss(r, i); if (_qeKeptRow(m)) rows.push(m); });
      }
      _applyVotes(rows, _qeVoteMap);   // 官方行 + 投稿行 + 地区行统一回填赞/踩（拿不到时为空操作）
      _deduceAudio(rows);   // 官方行 + 投稿行 + 地区行统一推导（拿不到索引时为空操作）
      _deduceItemAudio(rows);   // 物品行查绑定表（拿不到表时为空操作）
      _deduceGossipAudio(rows);   // 闲聊行按 npc_id + 文本查绑定表
      _applyDialectVoiced(rows);   // 各方言行标记，供「语音版本」筛选与计数
      _applyEnBind(rows);          // 中文行 → 英文语音地址（任务 ID / hash / 地图路径对齐）
      _qeDataset = rows;
      try { if (typeof window.qeOnFull === "function") window.qeOnFull(); } catch (e) {}
      return rows;
    } catch (e) {
      // 失败不留残念：清掉缓存的 promise，页面上的「重试」才能重新发起加载。
      _qeDatasetPromise = null;
      throw e;
    }
  })();
  return _qeDatasetPromise;
}

// 取某条台词在指定语音版本下的 [赞, 踩]。
// dialect 为空 = 「全部语音版本」→ 返回各语音合计（任意一条语音有票就算）。
function qeVotePair(r, dialect) {
  if (!dialect) return [r.votes_up || 0, r.votes_down || 0];
  const p = r.votesByDialect && r.votesByDialect[dialect];
  return p ? [p[0] || 0, p[1] || 0] : [0, 0];
}

// 「待配音」的统计范围：config.js 里 voiceScope 标记的端（60 年代 + 无限服）。
// TBC / WLK 已冻结不转语音，不能再挂在待配音里。侧栏数字与列表谓词共用这一个判断。
const QE_VOICE_PLAN_IDS = (window.QE_FLAVORS || []).filter(function (f) { return f.voiceScope; }).map(function (f) { return f.id; });
function qeInVoicePlan(flavor) { return QE_VOICE_PLAN_IDS.indexOf(flavor) >= 0; }

// 把界面筛选状态翻译成内存谓词
function qePredicate(state) {
  const q = (state.q || "").trim().toLowerCase();
  const contribRe = /^官方/;
  return function (r) {
    if (state.flavor && r.flavor !== state.flavor) return false;
    if (state.kind && r.kind !== state.kind) return false;
    // 配音状态按「当前语音版本」判：没选版本时按普通话（默认口径）。
    // 这两段必须互斥 —— 以前「已配音 / 待配音」写死 mandarin，同时下面的
    // 「语音版本」又默认 mandarin，于是 待配音 = 要有普通话 AND 不能有普通话，
    // 结果永远是 0 条（侧栏却写着 1311）。2026-11-02 修。
    const vDial = state.dialect || "mandarin";
    if (state.voice === "done" && !(r.voiced && r.voiced[vDial])) return false;
    if (state.voice === "todo") {
      if (r.voiced && r.voiced[vDial]) return false;
      // TBC / WLK 已冻结不转语音，不计入「待配音」（与侧栏数字、首页覆盖率同口径）。
      if (!qeInVoicePlan(r.flavor)) return false;
    }
    if (!state.voice && state.dialect && (!q || state.dialect !== "mandarin")) {
      if (!(r.voiced && r.voiced[state.dialect])) return false;
    }
    // 搜索时不要被默认“普通话已配音”挡住：否则宝典里有的未配音任务，按标题搜会得到 0 条。
    // 语音评价：跟着「语音版本」走 —— 选粤语就只算粤语那条配音的票，
    // 选「全部语音版本」则任意一条语音有票就算命中。
    if (state.vote) {
      const p = qeVotePair(r, state.dialect);
      if (state.vote === "bad" && (p[1] || 0) < 1) return false;
      if (state.vote === "good" && (p[0] || 0) < 1) return false;
    }
    if (state.contrib === "yes" && !(r.contributor && !contribRe.test(r.contributor))) return false;
    if (state.contrib === "no" && (r.contributor && !contribRe.test(r.contributor))) return false;
    if (q) {
      const hay = (r.text + " " + (r.quest_title || "") + " " + (r.npc_name || "") + " " +
        (r.book_name || "") + " " + (r.dungeon || "") + " " +
        (r.quest_id || "") + " " + (r.npc_id || "") + " " + (r.zone || "") + " " + (r.name || "")).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  };
}

function qeSort(rows, sort, dialect) {
  const arr = rows.slice();
  if (sort === "old") {
    arr.sort(function (a, b) { return (a.created_at || 0) - (b.created_at || 0) || a.id.localeCompare(b.id); });
  } else if (sort === "kind") {
    arr.sort(function (a, b) { return a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id); });
  } else if (sort === "bad") {
    // 差评优先复查：与「语音评价」筛选同一口径，按当前语音版本排序。
    arr.sort(function (a, b) {
      return (qeVotePair(b, dialect)[1] || 0) - (qeVotePair(a, dialect)[1] || 0) || a.id.localeCompare(b.id);
    });
  } else {
    // new：最新收录在前（投稿按时间，官方排后）
    arr.sort(function (a, b) { return (b.created_at || 0) - (a.created_at || 0) || b.id.localeCompare(a.id); });
  }
  return arr;
}

// 内存里一次性取出命中行与总数：{rows, total}
async function qeQuery(state) {
  const all = await loadDataset();
  return qeQueryFrom(all, state);
}
// 同一套筛选/排序/分页，但作用在给定数据集上（首屏提前渲染用半份数据）。
function qeQueryFrom(all, state) {
  const filtered = all.filter(qePredicate(state));
  const sorted = qeSort(filtered, state.sort, state.dialect);
  const total = sorted.length;
  const size = state.pageSize || 30;
  const from = (state.page - 1) * size;
  return { rows: sorted.slice(from, from + size), total: total };
}

// 空的计数骨架。voice 与 totals 是同一组数字的两个位置（浏览页两处都在用）。
function _emptyCounts() {
  return { flavor: {}, kind: {}, dialect: {}, dialectByFlavor: {}, voice: {}, audio: {}, vote: {}, voteBy: {}, contrib: {}, totals: { all: 0, done: 0 }, exact: false };
}

// 把一批「统一结构」的行（_mapOfficial / _mapSubmission 的输出）累计进计数。
// 台词库的全量计算与首页「官方基线 + 投稿增量」共用这一段，口径永远一致。
function _countRows(cnt, rows) {
  if (!cnt.totals) cnt.totals = { all: 0, done: 0 };
  for (const r of rows) {
    cnt.totals.all++;
    const mand = !!(r.voiced && r.voiced.mandarin);
    if (mand) cnt.totals.done++;
    if (r.flavor) cnt.flavor[r.flavor] = (cnt.flavor[r.flavor] || 0) + 1;
    if (r.kind) cnt.kind[r.kind] = (cnt.kind[r.kind] || 0) + 1;
    // 端 × 语音的交叉计数：首页「普通话覆盖率」分母只算还在配音计划里的端
    // （TBC / WLK 已冻结），拿 flavor 与 dialect 两个独立总数算不出交叉值。
    if (!cnt.dialectByFlavor) cnt.dialectByFlavor = {};
    const perFlavor = r.flavor ? (cnt.dialectByFlavor[r.flavor] || (cnt.dialectByFlavor[r.flavor] = {})) : null;
    for (const d of window.QE_DIALECTS) {
      if (r.voiced && r.voiced[d.id]) {
        cnt.dialect[d.id] = (cnt.dialect[d.id] || 0) + 1;
        if (perFlavor) perFlavor[d.id] = (perFlavor[d.id] || 0) + 1;
      }
    }
    if (r.audio_url) cnt.audio.yes = (cnt.audio.yes || 0) + 1;
    else cnt.audio.no = (cnt.audio.no || 0) + 1;
    if ((r.votes_down || 0) >= 1) cnt.vote.bad = (cnt.vote.bad || 0) + 1;
    if ((r.votes_up || 0) >= 1) cnt.vote.good = (cnt.vote.good || 0) + 1;
    // 分语音计数：侧栏「语音评价」选到某个方言时用它，避免拿合计去对单条配音的票。
    if (!cnt.voteBy) cnt.voteBy = {};
    for (const d of window.QE_DIALECTS) {
      const p = r.votesByDialect && r.votesByDialect[d.id];
      if (!p) continue;
      const bucket = cnt.voteBy[d.id] || (cnt.voteBy[d.id] = { good: 0, bad: 0 });
      if ((p[0] || 0) >= 1) bucket.good++;
      if ((p[1] || 0) >= 1) bucket.bad++;
    }
    const hasContrib = !!(r.contributor && !/^官方/.test(r.contributor));
    if (hasContrib) cnt.contrib.yes = (cnt.contrib.yes || 0) + 1;
    else cnt.contrib.no = (cnt.contrib.no || 0) + 1;
  }
  cnt.voice.all = cnt.totals.all;
  cnt.voice.done = cnt.totals.done;
  cnt.voice.todo = cnt.totals.all - cnt.totals.done;
}

// 左侧筛选栏 + 顶部概览计数（全局，不受当前筛选影响）
async function qeComputeCounts() {
  const all = await loadDataset();
  const cnt = _emptyCounts();
  _countRows(cnt, all);
  cnt.exact = true;   // 全量算过：voteBy 可用，侧栏可以按语音版本显示
  return cnt;
}

// ---- 工具 ------------------------------------------------------------------
function esc(s) {
  return String(s === null || s === undefined ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// 标准 MD5，按 UTF-8 字节计算，与 PostgreSQL md5() 完全一致。
// 用来算 text_hash。前端投稿 / 种子灌库 / 存量回刷三项口径必须统一，
// 否则去重索引 (flavor,kind,npc_id,quest_id,text_hash) 永远拦不住同类重复
// （官方文本压成单空格、玩家投稿保留 \n\n，字节不同 → 旧 FNV 哈希也对不上）。
function md5(input) {
  const utf8 = unescape(encodeURIComponent(input));
  const bytes = [];
  for (let i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i) & 0xff);
  const s = [7,12,17,22, 7,12,17,22, 7,12,17,22, 7,12,17,22,
             5,9,14,20, 5,9,14,20, 5,9,14,20, 5,9,14,20,
             4,11,16,23, 4,11,16,23, 4,11,16,23, 4,11,16,23,
             6,10,15,21, 6,10,15,21, 6,10,15,21, 6,10,15,21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = (Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296)) >>> 0;
  const origLen = bytes.length;
  const bitLen = origLen * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 4; i++) bytes.push((bitLen >>> (8 * i)) & 0xff);
  for (let i = 0; i < 4; i++) bytes.push(0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  function rotl(x, c) { return ((x << c) | (x >>> (32 - c))) >>> 0; }
  function add32(x, y) { return (x + y) >>> 0; }
  for (let i = 0; i < bytes.length; i += 64) {
    const M = [];
    for (let j = 0; j < 16; j++) {
      const o = i + j * 4;
      M[j] = (bytes[o] | (bytes[o+1] << 8) | (bytes[o+2] << 16) | (bytes[o+3] << 24)) >>> 0;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let n = 0; n < 64; n++) {
      let F, g;
      if (n < 16) { F = (B & C) | (~B & D); g = n; }
      else if (n < 32) { F = (D & B) | (~D & C); g = (5*n + 1) % 16; }
      else if (n < 48) { F = B ^ C ^ D; g = (3*n + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7*n) % 16; }
      F = (F + A + K[n] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = add32(B, rotl(F, s[n]));
    }
    a0 = add32(a0, A); b0 = add32(b0, B); c0 = add32(c0, C); d0 = add32(d0, D);
  }
  function hex(x) {
    let out = "";
    for (let i = 0; i < 4; i++) out += ((x >>> (8*i)) & 0xff).toString(16).padStart(2, "0");
    return out;
  }
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}

// 空白归一化：折叠所有 ASCII 空白为单空格 + 去首尾空白。
// 与 PostgreSQL regexp_replace(text,'\s+',' ','g') + btrim 等价（仅 ASCII 空白，
// 不含全角空格等非 ASCII），用于 text_hash 输入，使「官方压成单空格 / 投稿保留 \n\n」
// 也能算出同一哈希。
function normalizeWhitespace(s) {
  return String(s).replace(/[ \t\n\r\v\f]+/g, " ").trim();
}

// text_hash = md5(空白归一化文本)。前端批内去重、前端预去重、后端唯一索引全部用它，
// 与 seed_full.js（Node crypto md5）和存量回刷 SQL（PG md5）三项口径完全一致。
function hashText(s) {
  return md5(normalizeWhitespace(s));
}

// 预去重的分组键：任务类按 quest_id + 类型；闲聊类按 npc_id + 类型。
// 刻意不含 flavor —— 同一句台词被不同端复用（如无限服沿用 60 年代任务 ID）时，
// 文本相同即视为已收录；分行比对时再看文本哈希是否命中。
function _qeDedupKey(x) {
  const kind = x.kind || "";
  const q = String(x.quest_id || "").trim();
  if (q) return "q|" + q + "|" + kind;
  const n = String(x.npc_id || "").trim();
  if (n) return "n|" + n + "|" + kind;
  return "";
}

function unescapeLua(s) {
  // SavedVariables 里回车也是字面转义 \r，先去掉再还原 \n —— 与插件 Harvest.lua
  // 导出时的处理保持一致（那边也是先 gsub 掉 \r），否则同一句台词在两条通道里
  // 会变成两个不同的字符串。
  return s.replace(/\\r/g, "").replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

function parsePairs(src, out) {
  const re = /(\w+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,}\s]+))/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out[m[1]] = m[2] !== undefined ? unescapeLua(m[2]) : m[3];
  }
}

// SavedVariables 序列化用的是带方括号的键名（["kind"] = "gossip"），
// 上面那个只认裸键的正则匹配不到，这里单独一套，两种写法通吃。
function parsePairsKV(src, out) {
  const re = /\[?\s*"?(\w+)"?\s*\]?\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,}\s]+))/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out[m[1]] = m[2] !== undefined ? unescapeLua(m[2]) : m[3];
  }
}

// 解析插件 /qe harvest 导出的文本块。多行文本在插件端已转义成 \n，
// 因此每条记录固定占一行，逐行读取即可，不受文本内含 { } 影响。
function parseHarvest(raw) {
  if (!raw || raw.indexOf("QuestEchoHarvest") < 0) return null;
  const meta = {};
  const items = [];
  let inItems = false;
  // 粘进来的内容偶尔会被压成一行，先按结构还原成逐条一行的形状
  const src = raw
    .replace(/items\s*=\s*\{/g, "items={\n")
    .replace(/\},\s*\{/g, "},\n{");
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (!inItems) {
      if (line.indexOf("items") >= 0) inItems = true;
      const m = line.match(/meta\s*=\s*\{([^}]*)\}/);
      if (m) parsePairs(m[1], meta);
      continue;
    }
    const body = line.replace(/,+$/, "");
    if (body === "}" || body === "}}") { inItems = false; continue; }
    if (body.charAt(0) !== "{") continue;
    const rec = {};
    parsePairs(body, rec);
    if (rec.t && rec.t.length > 0) items.push(rec);
  }
  if (items.length === 0 && !meta.flavor) return null;
  // /qe harvest 导出的 meta.flavor 就是插件自己报的客户端，与存档里的
  // DetectedFlavor 同义 —— 统一挂到 meta.client 上，下游只认 client。
  meta.client = meta.flavor || "";
  return { meta: meta, items: items };
}

// 解析插件的 SavedVariables 存档文件（QuestEcho.lua），从中取出 QuestEchoDB.harvest.items。
// 存档里还有 profile（设置），**一律不碰**：只读 harvest，
// 提交前也只把 harvest 的条目发出去。文件里没有 meta，端信息靠推断，顺序是：
//   1) 任务 ID（最可靠，见 detectFlavor）；
//   2) profile 里手工设过的 HarvestFlavor（玩家用过 /qe flavor <名称> 才会有）；
//   3) 都没有才让页面弹选择框 —— 只有纯闲聊、一条任务 ID 都认不出来的极端情况。
function parseSavedVariables(raw) {
  if (!raw) return null;
  const head = raw.slice(0, 4000);
  if (head.indexOf("QuestEchoDB") < 0 && raw.indexOf("QuestEchoDB") < 0) return null;

  // 定位 harvest -> items 两级表，避免把 log（聊天记录）当台词读进来
  // 注意：不能用后行断言 (?<!...)，Safari 16.4 以下不支持，整个脚本会直接语法错误。
  // 两种写法都允许：带方括号的 ["harvest"] 和裸键 harvest。
  const mHarvest = raw.match(/\[\s*"harvest"\s*\]\s*=\s*\{|[^\w"']harvest\s*=\s*\{/);
  if (!mHarvest) return null;
  // 裸键分支会多吞掉一个前导字符，用捕获组补回来
  const hStart = mHarvest.index + mHarvest[0].length;
  const afterHarvest = raw.slice(hStart);
  const mItems = afterHarvest.match(/\[\s*"items"\s*\]\s*=\s*\{|[^\w"']items\s*=\s*\{/);
  if (!mItems) return null;

  // 花括号配对，圈出 items 表的范围
  const start = mItems.index + mItems[0].length;
  // 若匹配的是裸键分支，mItems[0] 开头多带了一个字符，这里不影响：多吃的那个字符
  // 在 raw 里是键名前一个字符（通常是换行或空格），跳过它只会前进一格，无副作用。
  let depth = 1;
  let i = start;
  while (i < afterHarvest.length && depth > 0) {
    const c = afterHarvest.charAt(i);
    if (c === "{") depth++;
    else if (c === "}") depth--;
    i++;
  }
  const body = afterHarvest.slice(start, depth === 0 ? i - 1 : i);

  // 逐条记录：以  xxx = {  开头，到行首的 }, 结束
  const items = [];
  let cur = null;
  for (const line of body.split(/\r?\n/)) {
    if (cur === null) {
      if (/\{\s*$/.test(line)) cur = "";
      continue;
    }
    cur += line + "\n";
    if (/^\s*\},?\s*$/.test(line)) {
      const rec = {};
      parsePairsKV(cur, rec);
      // 存档里字段叫 kind，/qe harvest 导出的文本块里叫 k，统一成 k 给下游
      if (!rec.k && rec.kind) rec.k = rec.kind;
      if (rec.t && rec.t.length > 0) items.push(rec);
      cur = null;
    }
  }
  if (items.length === 0) return null;

  // 插件自己报的客户端：HarvestFlavor 是玩家 /qe flavor 手工设的（优先），
  // DetectedFlavor 是 1.9.12 起登录时按 interface 号自动写的。
  // 这个字段很关键 —— 无限服的旧世界任务沿用 60 年代任务 ID，
  // 只看 ID 会把它们误判成香草 60 年代。
  function pick(re) {
    const m = raw.match(re);
    return m ? m[1] : "";
  }
  const manual = pick(/\[\s*"HarvestFlavor"\s*\]\s*=\s*"([^"]*)"/);
  const detected = pick(/\[\s*"DetectedFlavor"\s*\]\s*=\s*"([^"]*)"/);
  const client = (manual || detected || "").trim();
  // 角色名：插件登录时把 UnitName("player") 写进 profile.Player。
  // 客户端会把任务文本里的 $n 实名替换掉，正文里因此夹着玩家自己的名字，
  // 提交时要按这个字段换回"勇士"（老版本插件没写，就靠文本现场识别）。
  const player = pick(/\[\s*"Player"\s*\]\s*=\s*"([^"]*)"/);
  // 老版本插件不会写 DetectedFlavor，但它一直在 playTrace.interface 里记着
  // 客户端的 interface 号（那正是 1.9.12 之后用来推断客户端的同一个值）。
  // 存档里出现的就是它，所以老版本的文件也能认出端，不必等玩家升级插件。
  const iface = pick(/\[\s*"interface"\s*\]\s*=\s*(\d+)/);
  const meta = {
    flavor: detectFlavor(items) || client || "",
    client: client,
    interface: iface,
    player: player,
    locale: hasCJK(items) ? "zhCN" : "enUS",
  };
  return { meta: meta, items: items, source: "savedvariables" };
}

// 端标记靠任务 ID 直接判定，不用玩家手选。
// 界线与 config.js 的 QE_FLAVORS 一致：60 年代 <10000，TBC 10000–12515，
// WLK 12516–24999，无限服 >=25000（无限服的新任务 ID 全在 25000 以上）。
// 一批台词里按多数票决定，避免个别跨界 ID 带偏。
function flavorOfQuest(qid) {
  const q = parseInt(qid, 10);
  if (!q) return "";
  if (q >= 25000) return "forever";
  if (q >= 12516) return "wlk";
  if (q >= 10000) return "tbc";
  return "era";
}
function detectFlavor(items) {
  const votes = {};
  for (const r of items) {
    const f = flavorOfQuest(r.qid);
    if (f) votes[f] = (votes[f] || 0) + 1;
  }
  let best = "", n = 0;
  for (const k in votes) if (votes[k] > n) { best = k; n = votes[k]; }
  return best;
}

// 插件报的客户端名 -> 站内的四个客户端 id。
// 插件那边是按 interface 号认的：1.12 乌龟服 = vanilla112、1.15 怀旧 60 = era、
// 1.60 无限服 = forever、2.5 怀旧 TBC = tbc、3.3.5a = wrath335、3.4 怀旧 WLK = wrath。
// 3.3.5a / 怀旧 WLK 沿用任务 ID 分档（老 TBC/WLK 任务要落到各自档位），所以这里
// 只给 tbc/wlk 兜底，真正优先的是下面的 forever 专用规则。
var QE_CLIENT_ALIAS = {
  vanilla112: "era",
  era: "era",
  tbc: "tbc",
  wrath335: "wlk",
  wrath: "wlk",
  wlk: "wlk",
  forever: "forever",
};
function normalizeClientFlavor(f) {
  return QE_CLIENT_ALIAS[String(f || "").toLowerCase()] || "";
}

// 客户端 interface 号 -> 站内端 id。这是插件 inferFlavor 用的同一张表，
// 也是老版本存档里唯一能拿到的端信息（playTrace.interface）。
// 只认无限服那一个：TBC/WLK 的台词本来就按任务 ID 分档落库，
// 端名在这儿没有别的用处；认不出来的号一律当没有，不猜。
var QE_FOREVER_IFACES = { "16001": 1, "16000": 1 };
function flavorOfInterface(n) {
  var s = String(n == null ? "" : n);
  return QE_FOREVER_IFACES[s] ? "forever" : "";
}

// 一批台词到底该算哪个客户端 —— 提示文案与实际入库都用这一个判断，
// 免得「页面上写香草 60、库里其实存成无限服」这种自相矛盾。
// 判定顺序与 submitPassages 完全一致：
//   1) 插件报的客户端（HarvestFlavor / DetectedFlavor）；
//   2) 存档里的 interface 号（无限服 16001）；
//   3) 批内有 >=25000 的任务 ID（无限服专有号段）。
// 都不满足才说「按任务 ID 逐条判定」—— 这里绝不能用「任务 ID 多数票」，
// 无限服的旧世界内容沿用 60 年代 ID，投票结果必然偏向香草 60。
function describeBatchClient(parsed) {
  const meta = (parsed && parsed.meta) || {};
  const items = (parsed && parsed.items) || [];
  const raw = String(meta.client || "").toLowerCase();
  if (raw === "forever") return { id: "forever", by: "addon" };
  const norm = normalizeClientFlavor(raw);
  if (norm && norm !== "forever") return { id: norm, by: "addon" };
  if (flavorOfInterface(meta.interface) === "forever") return { id: "forever", by: "iface" };
  if (items.some((r) => flavorOfQuest(r.qid) === "forever")) return { id: "forever", by: "quest" };
  return { id: "", by: "quest" };
}

// 这批会不会整批按无限服入库（含无任务 ID 的纯闲聊）——
// 与 describeBatchClient 同源，submitPassages 直接复用。
function batchForcesForever(parsed) {
  const meta = (parsed && parsed.meta) || {};
  const raw = String(meta.client || "").toLowerCase();
  if (raw) return raw === "forever" || normalizeClientFlavor(raw) === "forever";
  return flavorOfInterface(meta.interface) === "forever" ||
         ((parsed.items || []).some((r) => flavorOfQuest(r.qid) === "forever"));
}

// ---- 角色名归一化 ----------------------------------------------------------
// 客户端在把任务文本交给插件**之前**，就把 $n（玩家名）实名替换掉了 ——
// 玩家采集到的正文里因此夹着自己的角色名（无限服那位就留下一堆 "Xo"）。
// 站里只做中文台词、称呼统一成"勇士"，所以提交前先把角色名换回去。
//
// 名字从哪来：
//   1) 新版插件在存档/导出里报的 player（UnitName）—— 最准；
//   2) 老版本没这个字段，就从这一批文本里现场找：中文台词里的拉丁字母基本只有
//      两种 —— 游戏代号（全大写或带数字，如 OOX-22/FE）和玩家角色名
//      （大小写混写、贴着中文标点、反复出现）。判据保守，宁可漏也别误伤：
//        · 2~16 个纯字母，前后不贴数字/连字符/撇号/斜杠（排除 OOX-22/FE、A-Me 01）
//        · 至少一个小写字母（排除 OOX、TBC 这类全大写缩写）
//        · 至少出现在 3 条台词、共 4 次，且至少 2 次紧挨中文或中文标点
var QE_NAME_SAFE = { the: 1, you: 1, and: 1, of: 1, in: 1, to: 1, my: 1, is: 1, on: 1 };
var QE_NAME_MIN_ITEMS = 3;
var QE_NAME_MIN_HITS = 4;

function scanLatinTokens(text) {
  var out = [];
  var re = /[A-Za-z]{2,16}/g;
  var m;
  while ((m = re.exec(text)) !== null) {
    var s = m.index, e = s + m[0].length;
    var pb = s > 0 ? text.charAt(s - 1) : "";
    var pa = e < text.length ? text.charAt(e) : "";
    if (/[0-9'’\-\/]/.test(pb) || /[0-9'’\-\/]/.test(pa)) continue;
    out.push({ tok: m[0], pb: pb, pa: pa });
  }
  return out;
}
function isNameContext(pb, pa) {
  return /[\u4e00-\u9fff，。！？；：、“”‘’（）《》…—·]/.test(pb + pa);
}
function detectPlayerNames(items, meta) {
  var declared = String((meta && meta.player) || "").trim();
  var names = [];
  if (declared) {
    // 插件直接报了角色名：全名 + 空格拆开的每一段都算（客户端换 $n 时可能只取一段）
    names.push(declared);
    declared.split(/\s+/).forEach(function (p) { if (p) names.push(p); });
    return names;
  }
  var stat = {};
  for (var i = 0; i < items.length; i++) {
    var t = String(items[i].t || "");
    if (!QE_CJK_RE.test(t)) continue;
    var seen = {};
    var toks = scanLatinTokens(t);
    for (var j = 0; j < toks.length; j++) {
      var tk = toks[j].tok;
      if (!/[a-z]/.test(tk)) continue;
      if (QE_NAME_SAFE[tk.toLowerCase()]) continue;
      var st = stat[tk] || (stat[tk] = { hits: 0, items: 0, ctx: 0 });
      st.hits++;
      if (!seen[tk]) { seen[tk] = 1; st.items++; }
      if (isNameContext(toks[j].pb, toks[j].pa)) st.ctx++;
    }
  }
  for (var k in stat) {
    if (stat[k].items >= QE_NAME_MIN_ITEMS && stat[k].hits >= QE_NAME_MIN_HITS && stat[k].ctx >= 2) {
      names.push(k);
    }
  }
  return names;
}
function replacePlayerNames(text, names) {
  if (!names.length) return { text: text, n: 0 };
  var sorted = names.slice().sort(function (a, b) { return b.length - a.length; });
  var n = 0;
  for (var i = 0; i < sorted.length; i++) {
    var esc = sorted[i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 前后不能贴着别的拉丁字母/数字/连字符，否则是别的词的一部分
    var re = new RegExp("(^|[^A-Za-z0-9'’\\-\\/])" + esc + "(?![A-Za-z0-9'’\\-\\/])", "g");
    text = text.replace(re, function (mm, pre) { n++; return pre + "勇士"; });
  }
  return { text: text, n: n };
}
// 对一批台词做归一化（就地改 items[i].t）。返回 {names, hits} 供页面提示。
function normalizeBatchNames(parsed) {
  var items = (parsed && parsed.items) || [];
  var names = detectPlayerNames(items, (parsed && parsed.meta) || {});
  var hits = 0;
  if (names.length) {
    for (var i = 0; i < items.length; i++) {
      var r = replacePlayerNames(String(items[i].t || ""), names);
      if (r.n) { items[i].t = r.text; hits += r.n; }
    }
  }
  return { names: names, hits: hits };
}

// 游戏占位符兜底（极端情况：插件采到的是未渲染原文，或玩家直接粘贴的文本里
// 还带着占位符）。规则与语音管线 wow_tokens.py 对齐：
//   <name|class|race|gender|creature|player>（含被吃掉了右尖括号的） -> 勇士
//   $N/$n/$C/$c/$R/$r（玩家名/职业/种族）                          -> 勇士
//   $<数字><字母>（运行时数字：$2063w 已收集数 / $4581d 天数）       -> 若干 / 若干天
//   $B$B / $B（段落标记）                                          -> 空行 / 换行
// 只认带字母后缀的 $数字（$2oa / $2063w）—— 纯数字的 $100 不碰，免得误伤金额。
// 只对含中文的条目动手，英文段落保持原样。
var QE_LT_PH = /[<＜]\s*(name|class|race|gender|creature|player)\s*[>＞]?/gi;
var QE_NAME_PH = /\$[NnCcRr]/g;
var QE_NUM_PH = /\$(\d+)([A-Za-z]{1,4})/g;
var QE_PARA_PH = /\$[Bb]\$[Bb]|\$[Bb]/g;

function normalizeBatchText(parsed) {
  var items = (parsed && parsed.items) || [];
  var hits = 0;
  for (var i = 0; i < items.length; i++) {
    var t = String(items[i].t || "");
    if (!t || (!QE_CJK_RE.test(t))) continue;
    if (t.indexOf("$") < 0 && t.indexOf("<") < 0 && t.indexOf("＜") < 0) continue;
    var before = t;
    t = t.replace(QE_LT_PH, "勇士").replace(QE_NAME_PH, "勇士");
    t = t.replace(QE_NUM_PH, function (m, d, suf) {
      return /d/i.test(suf) ? "若干天" : "若干";
    });
    t = t.replace(QE_PARA_PH, function (m) { return /^\$[Bb]\$[Bb]$/.test(m) ? "\n\n" : "\n"; });
    if (t !== before) { items[i].t = t; hits++; }
  }
  return { hits: hits };
}

function hasCJK(items) {
  let n = 0;
  for (const r of items) {
    if (/[\u4e00-\u9fff]/.test(r.t || "")) n++;
    if (n >= 3) return true;
  }
  return n > 0;
}

// 统一入口：先按 /qe harvest 的文本块解析，再按存档文件解析
function parseAny(raw) {
  return parseHarvest(raw) || parseSavedVariables(raw);
}

function flavorName(id) {
  const f = window.QE_FLAVORS.find((x) => x.id === id);
  return f ? f.name : id;
}
function kindName(id) {
  const k = window.QE_KINDS.find((x) => x.id === id);
  return k ? k.name : id;
}
function dialectName(id) {
  const d = window.QE_DIALECTS.find((x) => x.id === id);
  return d ? d.name : id;
}
function era60Flavors() {
  return window.QE_FLAVORS.filter((f) => f.era60).map((f) => f.id);
}

// ---- 每日额度（前端限流） --------------------------------------------------
function todayKey(prefix) {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return (prefix || "qe_submit_") + d.getFullYear() + m + day;
}
function todayUsed(prefix) {
  try { return parseInt(localStorage.getItem(todayKey(prefix)) || "0", 10) || 0; }
  catch (e) { return 0; }
}
function addUsed(n, prefix) {
  try { localStorage.setItem(todayKey(prefix), String(todayUsed(prefix) + n)); } catch (e) {}
}

// 采集器(Harvest.lua)写进存档的 kind 与站内分类(QE_KINDS)不是同一套名字：
// 采集侧叫 quest_detail / quest_greeting / book，库里叫 quest_accept / gossip / item。
// 不归一化的话，玩家提交的任务台词会落进一个分类表里不存在的 kind，
// 浏览页筛不到、统计也数不进去。
var QE_KIND_ALIAS = {
  quest_detail: "quest_accept",
  quest_accept: "quest_accept",
  quest_complete: "quest_complete",
  quest_progress: "quest_progress",
  quest_greeting: "gossip",
  greeting: "gossip",
  gossip: "gossip",
  book: "item",
  item: "item",
  gameobject: "gameobject",
};

function normalizeKind(k) {
  return QE_KIND_ALIAS[k] || (window.QE_KINDS.some(function (x) { return x.id === k; }) ? k : "gossip");
}

// ---- 灌水过滤（前端第一道，服务端 RLS 还有第二道） ------------------------
// 判据全是"正常台词不可能长这样"：太短/太长、带链接或联系方式、整段同一个字、
// 广告关键词。命中就直接丢掉，不入库。
var QE_JUNK_RE =
  /(https?:\/\/|www\.|@[a-z0-9_-]+\.[a-z]{2,}|微信|weixin|加群|代练|代打|刷金|出售|低价|联系我|扫码|[Qq]{2}\s*[:：]?\s*\d{5,}|\d{7,})/;
// 服务端的 RLS 策略还有一条「只收中文」的闸门（整段英文、/run 宏、兽人语会被拒）。
// 这里逐条预演一遍同样的判据，免得好端端一批提交被一条脏数据整批打回。
var QE_CJK_RE = /[\u4e00-\u9fff]/;
function serverZhOk(t) {
  if (!QE_CJK_RE.test(t)) return false;
  if (/CQuestLog\.|(^|\s)\/run\s/.test(t)) return false;
  var lead = t.match(/^[^\u4e00-\u9fff]*/);
  if (lead && lead[0].length > 30) return false;
  var cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  if (t.length >= 80 && cjk / t.length < 0.2) return false;
  return true;
}

function looksSane(text) {
  var t = (text || "").trim();
  if (t.length < 4 || t.length > 1200) return false;
  if (QE_JUNK_RE.test(t)) return false;
  if (!serverZhOk(t)) return false;
  // 同一字符占比超过 70% —— "啊啊啊啊啊啊"、"。。。。。"
  var counts = {};
  var max = 0;
  for (var i = 0; i < t.length; i++) {
    var c = t.charAt(i);
    if (/\s/.test(c)) continue;
    counts[c] = (counts[c] || 0) + 1;
    if (counts[c] > max) max = counts[c];
  }
  var solid = t.replace(/\s/g, "").length || 1;
  return max / solid <= 0.7;
}

// ---- 提交台词 --------------------------------------------------------------
async function submitPassages(parsed, contributor) {
  const meta = parsed.meta || {};
  const phFix = normalizeBatchText(parsed);
  const nameFix = normalizeBatchNames(parsed);
  const batchFlavor = meta.flavor || "";
  const clientRaw = (meta.client || "").toLowerCase();
  const clientNorm = normalizeClientFlavor(clientRaw);
  const forceForever = batchForcesForever(parsed);
  const rows = [];
  const seenInBatch = new Set();
  let junk = 0;
  let noFlavor = 0;
  for (const r of parsed.items) {
    const text = (r.t || "").trim();
    if (!text) continue;
    if (!looksSane(text)) { junk++; continue; }
    // 有任务 ID 就按 ID；没有（纯闲聊）跟着同批任务走；一批里一条 ID 都没有才用插件报的客户端。
    const rf = forceForever
      ? "forever"
      : (flavorOfQuest(r.qid) || batchFlavor || clientNorm || "");
    if (!rf) { noFlavor++; continue; }     // 判不出客户端就不猜，宁缺勿错
    const h = hashText(text);
    if (seenInBatch.has(h)) continue;
    seenInBatch.add(h);
    rows.push({
      flavor: rf,
      kind: normalizeKind(r.k),
      npc_id: (r.nid || "") ? String(r.nid).slice(0, 40) : "",
      npc_name: (r.nn || "") ? String(r.nn).slice(0, 80) : "",
      quest_id: (r.qid || "") ? String(r.qid).slice(0, 40) : "",
      quest_title: (r.qt || "") ? String(r.qt).slice(0, 120) : "",
      text: text,
      text_hash: h,
      contributor: contributor || "无名",
    });
  }
  if (rows.length === 0) {
    return { added: 0, skipped: 0, duplicates: 0, junk: junk, noFlavor: noFlavor,
             nameFix: nameFix, phFix: phFix };
  }

  // 本地预去重：与已加载的官方 + 投稿比对，避免把已收录的再发一遍。
  // 说明（2026-10-11 修复）：旧实现靠 x.text_hash 建集合，而数据行从未携带该字段
  // （_mapOfficial/_mapSubmission 都没产出），导致查重集合恒为空、预去重等于不生效。
  // 现改为按分组键建索引，只对每条待提交所在分组内的行现算哈希比对 ——
  // 分组通常只有个位数行，毫秒级完成，避免全量 2.8 万行预先哈希的开销。
  const knownByKey = new Map();
  let eraIdx = null;
  try {
    const ds = await loadDataset();
    for (const x of ds) {
      const key = _qeDedupKey(x);
      if (!key) continue;
      let arr = knownByKey.get(key);
      if (!arr) { arr = []; knownByKey.set(key, arr); }
      arr.push(x.text);
    }
    // 2026-11-10：无限服复刻 60 年代内容时，同一句台词会换个 flavor 再交一遍
    // （《格瑞林·白须的日记》整本 vs 分页、「食人妖」vs「巨魔」）。
    // 上面的分组 + 全文哈希拦不住这两类，显式按 era-dedupe.js 的归一化全文
    // 与句子覆盖跨 flavor 再查一次 60 年代已配音库；口径与安装器完全一致。
    if (window.QEEraDedupe) eraIdx = window.QEEraDedupe.buildEraIndex(ds);
  } catch (e) {}
  const fresh = rows.filter((r) => {
    const key = _qeDedupKey(r);
    if (key) {
      const peers = knownByKey.get(key);
      if (peers) {
        for (let i = 0; i < peers.length; i++) {
          if (hashText(peers[i]) === r.text_hash) return false;
        }
      }
    }
    if (eraIdx && window.QEEraDedupe.isEraDup(r, eraIdx).dup) return false;
    return true;
  });
  const duplicates = rows.length - fresh.length;

  let added = 0;
  let duplicates2 = 0;
  const addedByFlavor = {};
  const rejected = [];
  const bump = (r) => { addedByFlavor[r.flavor] = (addedByFlavor[r.flavor] || 0) + 1; };
  const base = qeApiBase();
  const headers = { "Content-Type": "application/json" };
  // 逐条 POST 到 Cloudflare 后端；200/201 = 收录成功，409 = 后端唯一索引判重（算重复），
  // 其他 = 真正失败（收集起来告诉玩家，而不是整批打回）。
  for (const row of fresh) {
    try {
      const res = await fetch(base + "/submissions", {
        method: "POST",
        headers: headers,
        body: JSON.stringify(row),
      });
      if (res.ok || res.status === 409) {
        if (res.ok) {
          added++;
          bump(row);
          const s = await res.json().catch(() => null);
          if (_qeDataset && s && s.id != null) _qeDataset.push(_mapSubmission(s));
        } else {
          duplicates2++;
        }
      } else {
        const msg = await res.text().catch(() => "");
        rejected.push({ text: row.text.slice(0, 40), msg: (msg || ("HTTP " + res.status)).slice(0, 120) });
      }
    } catch (e) {
      rejected.push({ text: row.text.slice(0, 40), msg: "网络错误：" + ((e && e.message) || e) });
    }
  }
  addUsed(added, "qe_submit_");
  if (added > 0) {
    // 计数快照作废：台词库侧栏计数与首页统计都按 BUILD 缓存，
    // 不清掉的话玩家提交完数字不变，会以为没收录（历史困惑点）。
    try {
      const b = window.QE_DATA_BUILD || "0";
      localStorage.removeItem("qe_counts_v4_" + b);
      localStorage.removeItem("qe_stats_v2_" + b);
    } catch (e) {}
  }
  return { added: added, skipped: 0, duplicates: duplicates + duplicates2,
           junk: junk, noFlavor: noFlavor, rejected: rejected, nameFix: nameFix,
           phFix: phFix, byFlavor: addedByFlavor };
}

// ---- 统计 ------------------------------------------------------------------
// 统计数字变化不快，但要把它们算出来得打十几次数据库。全串行时首屏要等好几秒，
// 所以这里做两件事：① 所有计数一次性并发发出去；② 结果在浏览器里缓存几分钟，
// 命中缓存时首屏零请求。缓存到期后先用旧值秒开，同时在后台静默刷新给下次用。
// TTL 从 3 分钟放宽到 30 分钟：一次刷新要拉 149KB 音频索引 + 124KB 投稿列表，
// 而首页那五个数字半小时内不会变到值得每 3 分钟重拉一次（后台仍会静默更新）。
var QE_STATS_TTL = 30 * 60 * 1000;

function qeCacheRead(key, ttl) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return null;
    var o = JSON.parse(raw);
    if (!o || typeof o.t !== "number" || Date.now() - o.t > ttl) return null;
    return o.v;
  } catch (e) { return null; }
}
function qeCacheWrite(key, val) {
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: val })); } catch (e) {}
}

function _mapStats(cnt) {
  const total = cnt.totals.all;
  const era60 = window.QE_FLAVORS.filter(function (f) { return f.era60; })
    .reduce(function (a, f) { return a + (cnt.flavor[f.id] || 0); }, 0);
  const byFlavor = window.QE_FLAVORS.map(function (f) { return { id: f.id, name: f.name, n: cnt.flavor[f.id] || 0 }; });
  const byKind = window.QE_KINDS.map(function (k) { return { id: k.id, name: k.name, n: cnt.kind[k.id] || 0 }; });
  const dialects = window.QE_DIALECTS.map(function (d) {
    return { id: d.id, name: d.name, n: cnt.dialect[d.id] || 0, eraOnly: d.eraOnly };
  });
  // 首页「语音版本」进度条要按 端 × 语音 的交叉覆盖率填充，口径与台词库一致：
  // 直接把 stats.json 的 dialectByFlavor 带出去（普通话 19169/era、方言只 60 年代…）。
  return { total: total, era60: era60, byFlavor: byFlavor, byKind: byKind, dialects: dialects,
           byFlavorDialect: cnt.dialectByFlavor || null, scope: qeVoiceScope(cnt) };
}

// 配音覆盖率的分母：只算还在配音计划里的端（config.js 的 voiceScope = 60 年代 + 无限服）。
// TBC / WLK 台词不再转语音，留在分母里会把比例抬高一截（它们存量快配完了），
// 「待补」也永远挂着几十条不会动的残项。首页覆盖率与台词库「待配音」共用这一个口径；
// dialect 省略时按普通话，台词库切换语音版本时传入对应方言。
function qeVoiceScope(cnt, dialect) {
  const d = dialect || "mandarin";
  const out = { total: 0, done: 0, exact: !!cnt.dialectByFlavor, todoByFlavor: {} };
  window.QE_FLAVORS.forEach(function (f) {
    if (!f.voiceScope) return;
    const n = cnt.flavor[f.id] || 0;
    const bf = cnt.dialectByFlavor && cnt.dialectByFlavor[f.id];
    const dn = (bf && bf[d]) || 0;
    out.total += n;
    out.done += dn;
    // 待补按端拆开：首页要说明「余下这些里有多少是 60 年代玩家投稿台词」——
    // 那批按 2026-11-09 的既定计划不转语音，混在总数里会让覆盖率永远卡在 96%。
    out.todoByFlavor[f.id] = Math.max(0, n - dn);
  });
  // 旧版缓存/旧 stats.json 没有交叉表：回退成全库口径，宁可数字旧也不要把分母算成 0。
  // cnt.totals 缺失时不能再抛异常（台词库首屏会整体报「载入失败」）。
  if (!out.exact) {
    const t = cnt.totals || { all: 0, done: 0 };
    out.total = t.all;
    out.done = d === "mandarin" ? t.done : (cnt.dialect[d] || 0);
  }
  return out;
}

// 首页统计直接读 data/stats.json：投稿快照、音频索引与方言索引在生成阶段已经算进
// 这份快照（见 questecho-tools/_gen_site_data.js 的 mergeSubmissions）。以前为了把
// 投稿增量算准，首访还要拉 640KB 投稿列表 + 1.3MB 音频/绑定/方言索引，首屏白耗流量。
async function qeCountsLight() {
  const res = await qeFetchT("data/stats.json?v=" + QE_STATS_BUILD, 15000);
  if (!res.ok) throw new Error("统计文件加载失败 HTTP " + res.status);
  const j = await res.json();
  const cnt = j && j.counts ? j.counts : j;
  if (!cnt || !cnt.totals) throw new Error("统计文件格式不对");
  return cnt;
}

async function fetchStats() {
  var key = "qe_stats_v2_" + (window.QE_DATA_BUILD || "0");   // 随数据版本失效（同 browse 的 CNT_KEY）
  var hit = qeCacheRead(key, QE_STATS_TTL);
  // 旧缓存是加 byFlavorDialect 之前写的，缺字段会让语音版本进度条整块空白。
  // 命中但缺字段时当作未命中重算一次（只发生一次，之后写回的新缓存就带字段了）。
  if (hit && hit.byFlavorDialect) {
    // 缓存还新：立刻返回，后台顺手刷新一次，下次进来就是最新数字。
    qeCountsLight()
      .then(function (fresh) { qeCacheWrite(key, _mapStats(fresh)); })
      .catch(function () { /* 后台刷新失败无所谓，下次再试 */ });
    return hit;
  }
  const cnt = await qeCountsLight();
  const s = _mapStats(cnt);
  qeCacheWrite(key, s);
  return s;
}

// 语音评价（赞/踩）。走独立后端 /api/vote：传"上一票/这一票"两个状态，
// 由服务端算加减（支持投票 / 改投 / 撤票，且计数不会被刷成负数）。
// entryId 带 @<语音版本> 后缀，因此普通话/粤语/四川话各自独立计票。
// 返回最新计数后同步到内存数据集，页面上的赞/踩数立即刷新。
// 投票离线队列：D1 免费层账号每日 500 万行读，超限后 /api/vote 也写不进去
// （code 7500，UTC 0 点重置）。这时先在本地记票并入队，额度恢复后自动补投，
// 按钮既不锁死也不回滚。队列上限 200 条，避免隐私模式下无限堆积。
var QE_VOTE_QUEUE_KEY = "qe_vote_queue_v1";
function qeVoteQueueRead() {
  try {
    var a = JSON.parse(localStorage.getItem(QE_VOTE_QUEUE_KEY) || "[]");
    return Object.prototype.toString.call(a) === "[object Array]" ? a : [];
  } catch (e) { return []; }
}
function qeVoteQueueWrite(a) {
  try { localStorage.setItem(QE_VOTE_QUEUE_KEY, JSON.stringify(a.slice(-200))); } catch (e) {}
}
async function qeFlushVoteQueue() {
  var a = qeVoteQueueRead();
  if (!a.length) return;
  for (var i = 0; i < a.length; i++) {
    try {
      var res = await qeFetchT(qeApiBase() + "/vote", 12000, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entry_id: a[i].id, p_prev: a[i].prev, p_next: a[i].next }),
      });
      if (!res.ok) break;               // 后端还没恢复，留到下次进页面再试
      a.splice(i, 1); i--;
      qeVoteQueueWrite(a);
    } catch (e) { break; }
  }
}
// 空闲后再补投，不占首屏；不轮询、不轰炸后端。
setTimeout(qeFlushVoteQueue, 3000);

async function qeVote(entryId, prev, next) {
  const id = String(entryId);
  const pv = prev === "up" || prev === "down" ? prev : "none";
  const nx = next === "up" || next === "down" ? next : "none";
  let ok = false, j = null;
  try {
    const res = await qeFetchT(qeApiBase() + "/vote", 12000, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry_id: id, p_prev: pv, p_next: nx }),
    });
    if (res.ok) { ok = true; j = await res.json().catch(() => null); }
  } catch (e) { /* 断网 / 超时 / 5xx：走本地记票 */ }

  if (!ok) {
    var q = qeVoteQueueRead();
    q.push({ id: id, prev: pv, next: nx, ts: Date.now() });
    qeVoteQueueWrite(q);
    var cur = (_qeVoteMap && _qeVoteMap[id]) || [0, 0];
    var up = cur[0] || 0, down = cur[1] || 0;
    if (pv === "up") up = Math.max(0, up - 1);
    if (pv === "down") down = Math.max(0, down - 1);
    if (nx === "up") up += 1;
    if (nx === "down") down += 1;
    j = { votes_up: up, votes_down: down };
    console.warn("投票后端暂不可用，已本地记录并排队补投：", id);
  }

  if (j && typeof j.votes_up === "number") {
    const p = _splitEntryId(id);        // [基础 id, 语音版本]
    const rec = _qeFind(p[0]);
    if (rec) {
      if (!rec.votesByDialect) rec.votesByDialect = {};
      if (j.votes_up || j.votes_down) rec.votesByDialect[p[1]] = [j.votes_up, j.votes_down];
      else delete rec.votesByDialect[p[1]];
      let up = 0, down = 0;
      for (const d in rec.votesByDialect) {
        up += rec.votesByDialect[d][0] || 0;
        down += rec.votesByDialect[d][1] || 0;
      }
      rec.votes_up = up;
      rec.votes_down = down;
    }
    // 同步票数快照，保证后续（不重新加载数据集时）读取的一致性
    if (_qeVoteMap) {
      if (j.votes_up || j.votes_down) _qeVoteMap[id] = [j.votes_up, j.votes_down];
      else delete _qeVoteMap[id];
    }
  }
  return { offline: !ok };
}

// ---- 界面片段 --------------------------------------------------------------
// renderHeader / renderFooter 已抽到 header.js（head 同步加载，配合 document.write）；
// 本文件只保留与数据集/提交/统计相关的逻辑，并整体 defer，不再阻塞首屏渲染。
function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

// ---- 版本自检 --------------------------------------------------------------
// 静态托管没法给 HTML 设 Cache-Control，浏览器会按 Last-Modified 自行判断缓存，
// 于是出现「线上已经更新、玩家还在跑旧页面」的静默故障（提交不生效、端名显示错）。
// 办法：每个页面把 build 号写在 <body data-qe-build>，脚本这边对同一串。
// 对不上 = 页面主体是旧缓存 —— 先自动强刷一次，刷完还不对就明说让玩家手动刷。
// 只试一次，靠 sessionStorage 记，避免刷新死循环。
var QE_BUILD = "20261203a";
// 数据版本：只在 data/*.json 内容变化时 bump。以前数据 URL 也用 QE_BUILD，
// 改一行 JS 就把所有 ?v= 换掉，全站访客要把 5MB 语料重下一遍。
// 2026-11-08 17:40 重新导出 D1 全库（投稿 3838→5480 条），两份快照都换了，
// 所以数据版号也要换，否则浏览器拿 7 天缓存里的旧快照。
var QE_DATA_BUILD = window.QE_DATA_BUILD || "20261129m";
// 音频缓存版本：只在**音频文件内容**变化时才改（数据/脚本改动不动它）。
var QE_AUDIO_BUILD = "20261123a";

function qeBuildCheck() {
  var body = document.body;
  if (!body) return;
  var pageBuild = body.getAttribute("data-qe-build") || "";
  if (pageBuild === QE_BUILD) return;
  var key = "qe_build_reload";
  try {
    if (sessionStorage.getItem(key) !== QE_BUILD) {
      sessionStorage.setItem(key, QE_BUILD);
      // 用带随机参数的新地址「替换」当前页：浏览器对没见过的 URL 必须回源，
      // 这样就绕开了它对 HTML 的启发式缓存（直接 reload 有可能还吃缓存）。
      var u = new URL(location.href);
      u.searchParams.set("_r", String(Date.now()));
      location.replace(u.toString());
      return;
    }
  } catch (e) { /* 隐私模式下 sessionStorage 会抛，照旧往下走 */ }
  // 兜底：自动强刷一次仍对不上，说明是 CDN/缓存异常。不再弹"请按 Ctrl+F5"横幅
  // （用户要求去掉该提示）；静默自动刷新已覆盖绝大多数版本切换场景，此处直接交给页面继续。
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", qeBuildCheck);
} else {
  qeBuildCheck();
}

// ---- 加速：注册 Service Worker ----------------------------------------------
// 静态资源在托管端没有缓存头，每次进站都要重下一遍。交给 SW 缓存到本地后，
// 二次进入的样式/脚本/图片直接走本地磁盘，首屏不再等网络。
// 数据接口不进 SW（见 sw.js），看到的仍然是最新的。
if ("serviceWorker" in navigator && location.protocol.indexOf("https") === 0) {
  window.addEventListener("load", function () {
    navigator.serviceWorker
      .register("sw.js?v=" + QE_BUILD, { scope: "./" })
      .catch(function () { /* 不支持或被禁用时照常在线访问 */ });
  });
}

// ---- 艾泽拉斯宝典（首页 codex 区块）----------------------------------------
// 与插件 ZoneBrowser.lua 同构：一个窗口、一棵树，四个页签（任务/副本/地区/读物）只换「树里挂什么」。
//   任务页 quest：大陆 → 地区 → 任务链 → 任务（另有主城 / 副本两块）；地区之外的
//                 任务按 职业 / 专业 / 节日与活动 / 战场 / 其它 分组（插件 SectionOf）。
//   地区页 zone ：大陆 → 地区 → 次级地区；点地区名看总览（插图 + 正文）。
//   读物页 book ：大陆 → 地区 → 主城 → 类型小项（书籍/信件/便条…）。
// 一次只展开一个大陆 / 一个地区 / 一条链（和插件一样的交互）。
// 数据按需拉：目录 codex_zones.json.gz（3KB）→ 展开地区才取 codex_zone_<id>.json.gz；
// 分组 codex_sections.json.gz 与搜索索引 codex_search.json.gz 都是首次用到才拉。
(function () {
  var root = document.getElementById("codex");
  if (!root) return;

  var build = window.QE_DATA_BUILD || "";
  var LANGS = [
    { id: "mandarin", name: "普通话", en: "Mandarin", group: "base" },
    { id: "cantonese", name: "粤语", en: "Cantonese", group: "dialect" },
    { id: "sichuan", name: "四川话", en: "Sichuanese", group: "dialect" },
    { id: "dongbei", name: "东北话", en: "Northeastern", group: "dialect" },
    { id: "henan", name: "河南话", en: "Henan", group: "dialect" }
  ];
  var TABS = [
    { id: "quest", name: "任务", en: "Quests" },
    { id: "dungeon", name: "副本", en: "Dungeons" },
    { id: "zone", name: "地区", en: "Zones" },
    { id: "book", name: "读物", en: "Books" }
  ];
  var KIND_NAME = { accept: "任务描述", progress: "任务进行中", complete: "任务完成" };
  var KIND_NAME_EN = { accept: "Description", progress: "In progress", complete: "Completion" };
  var KIND_ORDER = ["accept", "progress", "complete"];
  var BOOK_TYPES = {
    book: "书籍", letter: "信件", note: "便条", plaque: "铭文", journal: "日志",
    tablet: "石板", scroll: "卷轴", exhibit: "展品", grave: "墓碑", picture: "图画", other: "其它"
  };
  var BOOK_TYPES_EN = {
    book: "Book", letter: "Letter", note: "Note", plaque: "Plaque", journal: "Journal",
    tablet: "Tablet", scroll: "Scroll", exhibit: "Exhibit", grave: "Grave", picture: "Picture", other: "Other"
  };

  var elLangs = document.getElementById("cxLangs");
  var elTabs = document.getElementById("cxTabs");
  var elTree = document.getElementById("cxTree");
  var elRight = document.getElementById("cxRight");
  var elSearch = document.getElementById("cxSearch");

  var S = {
    lang: "mandarin", tab: "quest", zones: null, data: {}, secs: null,
    open: {}, openCont: null, openZone: null, secBody: {},
    chain: null, city: null, dungeon: null, bosses: null, subsec: null,
    sel: null, idx: null, idxLoading: null, q: "", results: null
  };

  // esc 已由文件顶部统一定义（两处实现等价，这里不再重复声明）。
  function audioUrl(u) {
    if (!u) return u;
    // 音频用单独的版本号：数据/脚本小改（比如补一个方言字段）不该让玩家
    // 把听过的 .ogg 全部重下一遍。**换音频时必须单独 bump QE_AUDIO_BUILD。**
    var ab = window.QE_AUDIO_BUILD || window.QE_BUILD || "";
    return ab ? u + (u.indexOf("?") >= 0 ? "&" : "?") + "v=" + ab : u;
  }
  async function getJSON(name, ver, prefix) {
    var qv = ver || build;
    var dir = prefix || "data/";
    if (typeof DecompressionStream === "function") {
      try {
        var res = await qeFetchT(dir + name + ".json.gz?v=" + qv, 25000);
        if (res.ok) return await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
      } catch (e) { /* 回落明文 */ }
    }
    var r2 = await qeFetchT(dir + name + ".json?v=" + qv, 30000);
    if (!r2.ok) throw new Error("宝典数据加载失败 HTTP " + r2.status);
    return r2.json();
  }
  function langName() {
    for (var i = 0; i < LANGS.length; i++) if (LANGS[i].id === S.lang) return isEnUI() ? (LANGS[i].en || LANGS[i].name) : LANGS[i].name;
    return "";
  }
  function langDef() {
    for (var i = 0; i < LANGS.length; i++) if (LANGS[i].id === S.lang) return LANGS[i];
    return null;
  }
  function langBase() {
    var l = langDef();
    if (l && l.base) return l.base;
    return "audio/dialect/" + S.lang;
  }
  // 任务→发布者表按任务 ID 取模分成 16 片；默认任务 419 已内置，首屏不再预拉全表。
  var _questNpcShards = {};
  function questNpcBucket(id) {
    var n = parseInt(String(id), 10);
    return isNaN(n) ? 0 : Math.abs(n) % 16;
  }
  function ensureQuestNPC(id) {
    if (id == null) return Promise.resolve(null);
    var b = questNpcBucket(id);
    if (_questNpcShards[b]) return _questNpcShards[b];
    _questNpcShards[b] = getJSON("quest_npcs_" + b, "20261121e", "data/npcs/").then(function (j) {
      if (j) for (var k in j) if (!QUEST_NPC[k]) QUEST_NPC[k] = j[k];
      return j;
    }).catch(function () { return null; });
    return _questNpcShards[b];
  }
  var _questNpcEnPromise = null, QUEST_NPC_EN = {};
  function ensureQuestNPCEn() {
    if (_questNpcEnPromise) return _questNpcEnPromise;
    _questNpcEnPromise = getJSON("quest_npcs", "20261121e", "en/data/").then(function (j) {
      if (j) for (var k in j) QUEST_NPC_EN[k] = j[k];
      return j;
    }).catch(function () { return null; });
    return _questNpcEnPromise;
  }

  // ---- 播放（一次只放一条） ------------------------------------------------
  var curAudio = null, curBtn = null;
  function stopAudio() {
    if (curAudio) { try { curAudio.pause(); } catch (e) {} curAudio = null; }
    if (curBtn) { curBtn.classList.remove("on"); curBtn = null; }
  }
  function bindPlay(box) {
    box.querySelectorAll("button.cx-play[data-src]").forEach(function (b) {
      b.addEventListener("click", function () {
        var src = b.getAttribute("data-src");
        if (!src) return;
        if (curBtn === b && curAudio) { stopAudio(); return; }
        stopAudio();
        curAudio = new Audio(src);
        curBtn = b;
        b.classList.add("on");
        curAudio.addEventListener("ended", stopAudio);
        curAudio.addEventListener("error", stopAudio);
        curAudio.play().catch(stopAudio);
      });
    });
  }
  function hasAudio(o) {
    if (!o) return false;
    // v:false = 这条本来就没有录音（无限服新地区的地区解说只有文字）
    if (o.v === false) return false;
    if (S.lang === "english") return !!o.ea;
    // 普通话也要看 a：副本首领里有一批还没录中文（无限服新本、世界首领），
    // 生成器给它们 a="" —— 不判的话会拼出 audio/.ogg 这种必然 404 的地址。
    if (S.lang === "mandarin") return !!o.a;
    if (o.au && o.au[S.lang]) return true;
    if (S.lang === "dongbei") return !!o.ad;
    if (S.lang === "henan") return !!o.ah;
    if (S.lang === "korean") return !!o.ak;
    return S.lang === "cantonese" ? !!o.ay : !!o.as;
  }
  function srcOf(o) {
    if (!o || !hasAudio(o)) return null;
    if (S.lang === "english") return o.ea;   // Tigris 绝对地址
    // 副本首领只有普通话配音（方言包不含 dungeon/ 音频）。非普通话时直接返回 null，
    // 让按钮走「没有该语言语音」的置灰态，而不是拼一个必然 404 的 dialect 地址。
    if (S.lang !== "mandarin" && String(o.a || "").indexOf("dungeon/") === 0) return null;
    return S.lang === "mandarin" ? "audio/" + o.a + ".ogg?src=gh" : langBase() + "/" + o.a + ".ogg";
  }
  function textOf(o) {
    if (S.lang === "english") return o.em || o.m || "";
    if (isZhLang()) {
      if (S.lang === "mandarin") return o.m || "";
      if (S.lang === "dongbei") return o.d || o.m || "";
      if (S.lang === "henan") return o.h || o.m || "";   // 河南话字幕：h 是合成时念的那句，缺了回落普通话
      return (S.lang === "cantonese" ? o.y : o.s) || o.m || "";
    }
    var l = langDef();
    return (l && l.tx && o.tx && o.tx[l.tx]) || o.em || o.m || "";
  }
  function playHTML(o) {
    if (o && o.v === false) return "";
    var src = srcOf(o);
    var playLabel = src ? (isEnUI() ? "Play" : "播放")
      : (isEnUI() ? "No " + langName() + " audio for this line" : "这条还没有" + langName() + "语音");
    return '<button class="cx-play' + (src ? "" : " off") + '" data-src="' + (src ? esc(audioUrl(src)) : "") + '"' +
      (src ? "" : " disabled") + ' title="' + playLabel +
      '" aria-label="' + (isEnUI() ? "Play" : "播放") + '"><i></i></button>';
  }

  // ---- 数据 -----------------------------------------------------------------
  async function loadZone(id) {
    if (S.data[id]) return S.data[id];
    var d = await getJSON("codex_zone_" + id, null, "data/zh/");
    S.data[id] = d;
    return d;
  }
  async function loadSecs() {
    if (S.secs) return S.secs;
    var j = await getJSON("codex_sections");
    S.secs = j.sections || [];
    return S.secs;
  }
  // 分组正文（职业/专业/节日/战场/其它）单独成片，展开某个分组才拉（classes 那一片 366KB）
  async function loadSecBody(k) {
    if (S.secBody[k]) return S.secBody[k];
    var j = await getJSON("codex_sec_" + k);
    S.secBody[k] = j.subs || [];
    return S.secBody[k];
  }
  function zoneNums(z) {
    var t = S.tab === "quest" ? "nq" : S.tab === "dungeon" ? "nd" : S.tab === "zone" ? "nr" : "nb";
    var tot = z[t] || 0;
    if (S.lang === "english" || (S.lang !== "mandarin" && !isZhLang())) {
      if (S.lang === "english") {
        var ne = S.tab === "quest" ? (z.neq || 0) : S.tab === "zone" ? (z.ner || 0) : tot;
        return { total: tot, voiced: ne };
      }
    }
    if (S.lang === "mandarin") return { total: tot, voiced: tot };
    if (S.lang === "dongbei") {
      var vd = S.tab === "quest" ? z.ndq : S.tab === "zone" ? z.ndr : z.ndb;
      return { total: tot, voiced: vd || 0 };
    }
    if (S.lang === "henan") {
      var vh = S.tab === "quest" ? z.nhq : S.tab === "zone" ? z.nhr : z.nhb;
      return { total: tot, voiced: vh || 0 };
    }
    if (z.lc && z.lc[S.lang]) {
      var lc = z.lc[S.lang];
      var vc = S.tab === "quest" ? lc.q : S.tab === "zone" ? lc.r : lc.b;
      return { total: tot, voiced: vc || 0 };
    }
    if (S.lang === "korean") {
      var vk = S.tab === "quest" ? z.nkq : S.tab === "zone" ? z.nkr : z.nkb;
      return { total: tot, voiced: vk || 0 };
    }
    var v = S.lang === "cantonese"
      ? (S.tab === "quest" ? z.ny : S.tab === "zone" ? z.nry : z.nby)
      : (S.tab === "quest" ? z.ns : S.tab === "zone" ? z.nrs : z.nbs);
    return { total: tot, voiced: v || 0 };
  }
  // 这个地区在当前页签下有没有东西可展开。
  // 六座主城在目录里也是"地区"，但任务/书籍都算在上一个地区的「主城」名下，
  // 自己这边是 0 —— 不筛掉的话，点开就是一串空白（2026-11-01 用户反馈）。
  function zoneHasContent(z) {
    if (S.lang === "english") {
      if (S.tab === "quest") return (z.neq || 0) > 0;
      if (S.tab === "zone") return (z.ner || 0) > 0;
      if (S.tab === "dungeon") return (z.nd || 0) > 0;
      if (S.tab === "book") return (z.nb || 0) > 0;
      return false;
    }
    if (S.tab === "quest") return (z.nq || 0) > 0;
    if (S.tab === "dungeon") return (z.nd || 0) > 0;
    if (S.tab === "book") return (z.nb || 0) > 0;
    return (z.nr || 0) > 0;
  }
  function questVoiced(q) {
    // 这一条**任务**在当前语言下有没有语音（0/1）。调用方全是累加计数器，
    // 要和 total（任务条数）同口径。以前数的是 lines 里配了音的**行数**，
    // 一条任务两三段，累出来比任务数还多（2026-11-01 修）。
    if (S.lang === "english") {
      for (var j = 0; j < q.lines.length; j++) if (q.lines[j].em || q.lines[j].ea) return 1;
      return 0;
    }
    if (S.lang === "mandarin") return 1;
    var k = S.lang === "dongbei" ? "ad" : S.lang === "henan" ? "ah" : S.lang === "korean" ? "ak" : S.lang === "cantonese" ? "ay" : "as";
    for (var j2 = 0; j2 < q.lines.length; j2++) if (q.lines[j2].au && q.lines[j2].au[S.lang]) return 1;
    for (var i = 0; i < q.lines.length; i++) if (q.lines[i][k]) return 1;
    return 0;
  }
  function numsHTML(n) {
    if (!n || !n.total) return '<span class="cnt"></span>';
    // 方言页签只列"配了这种方言"的条目，所以数字就报这个语言下有几条，
    // 和普通话一样是单数字。以前写成「6 93」（已配 6 条 / 共 93 条，6 还描成蓝色），
    // 切一次方言满屏蓝字，玩家看不出那是"还差多少"（2026-11-01 反馈）。
    if (S.tab === "book") return '<span class="cnt">' + n.total + "</span>";
    if (S.lang !== "mandarin") return '<span class="cnt">' + (n.voiced || 0) + "</span>";
    if (n.voiced === n.total) return '<span class="cnt">' + n.total + "</span>";
    return '<span class="cnt"><b>' + n.voiced + "</b> " + n.total + "</span>";
  }

  // ---- 左栏树 ---------------------------------------------------------------
  function rowHTML(kind, key, name, indent, nums, extra) {
    var open = extra && extra.open;
    var isSel = extra && extra.sel;
    var arrow = (extra && extra.noArrow) ? '<span class="cx-arw"></span>'
      : '<span class="cx-arw">' + (open ? "▾" : "▸") + "</span>";
    // extra.lv：地区行的推荐等级小字（如「1-10 级」），跟在名字后面、比名字淡一档
    var lv = extra && extra.lv ? '<span class="cx-lv">' + esc(extra.lv) + "</span>" : "";
    return '<div class="cx-row cx-' + kind + (isSel ? " sel" : "") + '" data-key="' + esc(key) + '"' +
      (extra && extra.attrs ? " " + extra.attrs : "") + ' role="button" tabindex="0" style="padding-left:' +
      (6 + indent * 14) + 'px">' + arrow + '<span class="cx-name">' + esc(name) + lv + "</span>" +
      numsHTML(nums) + "</div>";
  }

  function isZhLang() {
    return S.lang === "mandarin" || S.lang === "cantonese" || S.lang === "sichuan" ||
      S.lang === "dongbei" || S.lang === "henan";
  }
  function isEnUI() { return S.lang === "english"; }
  function metaPick(zh, en) { return isZhLang() ? (zh || en || "") : (en || zh || ""); }
  function qTitle(q) { return metaPick(q.t, q.et); }
  function tabName(t) { return isEnUI() ? (t.en || t.name) : t.name; }
  function kindName(k) { return isEnUI() ? (KIND_NAME_EN[k] || k) : (KIND_NAME[k] || k); }
  function bookType(t) { return isEnUI() ? (BOOK_TYPES_EN[t] || BOOK_TYPES[t] || t) : (BOOK_TYPES[t] || t); }
  function zoneNameOf(d) {
    if (!d) return "";
    return metaPick(d.name, d.en || zoneEn(d.id));
  }
  function zoneEn(id) {
    if (!S.zones || !S.zones.continents) return "";
    for (var i = 0; i < S.zones.continents.length; i++) {
      var zs = S.zones.continents[i].zones || [];
      for (var j = 0; j < zs.length; j++) if (String(zs[j].id) === String(id)) return zs[j].en || "";
    }
    return "";
  }
  function contName(c) { return metaPick(c.name, c.en); }
  function cityTitle(ct) { return metaPick(ct.name, ct.en || zoneEn(ct.mid)); }
  function regionTitle(r) { return metaPick(r.n, r.en); }
  function dgTitle(dg) { return metaPick(dg.name, dg.en); }
  function bossTitle(b) { return metaPick(b.n, b.en); }
  function bookTitle(b) { return metaPick(b.t, b.et); }
  function pushQuestList(rows, list, indent, prefix, mid) {
    if (S.lang === "english") list = (list || []).filter(questVoiced);
    var curChain = null, curLabel = "", buf = [];
    function flush() {
      if (!curChain) return;
      var tot = buf.length;
      var open = S.chain === String(curChain);
      rows.push({ html: rowHTML("chain", "ch:" + prefix + ":" + curChain, curLabel, indent,
        { total: tot, voiced: tot }, { open: open, attrs: 'data-chain="' + esc(String(curChain)) + '"' }) });
      if (open) {
        buf.forEach(function (q) {
          rows.push({ html: rowHTML("quest", "q:" + q.q, qTitle(q), indent + 1, null,
            { noArrow: true, sel: isSelQ(q), attrs: 'data-qid="' + esc(q.q) + '" data-mid="' + mid + '"' }) });
        });
      }
      buf = [];
    }
    list.forEach(function (q) {
      // q.c 是链 id（同一 id 归一组），q.cn 是中文链名（旧数据没有就退回 id）
      if (q.c && q.c !== curChain) { flush(); curChain = q.c; curLabel = isZhLang() ? (q.cn || String(q.c)) : (q.et || q.cn || String(q.c)); }
      if (!q.c) {
        rows.push({ html: rowHTML("quest", "q:" + q.q, qTitle(q), indent, null,
          { noArrow: true, sel: isSelQ(q), attrs: 'data-qid="' + esc(q.q) + '" data-mid="' + mid + '"' }) });
        return;
      }
      buf.push(q);
    });
    flush();
  }
  function isSelQ(q) {
    return !!(S.sel && S.sel.k === "quest" && String(S.sel.q) === String(q.q));
  }

  // ---- 副本页（2026-11-02）--------------------------------------------------
  // 和插件一致：一层就是副本本身（按推荐等级升序），点开先看到「首领」子目录，
  // 再是副本任务。任务页不再出现副本行，副本任务全搬到这边。
  // 副本专有插图（assets/dungeons/<did>.webp）；没转到的（外域/诺森德）返回 null，
  // 调用方回落成地区插图 —— 以前所有副本都只有地区图，点十座长得一样。
  function dungeonPicOf(d, did) {
    var dg = findDungeon(d, did);
    return (dg && dg.pic) || null;
  }
  function findDungeon(d, did) {
    if (!d) return null;
    var pool = d.alldungeons || (d.dungeons || []).concat.apply(d.dungeons || [],
      (d.cities || []).map(function (c) { return c.dungeons || []; }));
    for (var i = 0; i < pool.length; i++) if (String(pool[i].did) === String(did)) return pool[i];
    return null;
  }
  function isSelBoss(did, bi) {
    return !!(S.sel && S.sel.k === "boss" && String(S.sel.did) === String(did) &&
      String(S.sel.bi) === String(bi));
  }
  function buildDungeonRows() {
    var rows = [];
    // 按推荐等级升序（和插件 BuildDungeonRows 同口径）：同等级按名字，没等级的排最后。
    // 数据生成时已经排过一遍，这里再排是防旧缓存 / 旧数据 —— 2026-11-02 反馈副本页乱序。
    var list = (S.zones.dungeons || []).slice().sort(function (a, b) {
      var la = a.lv || 999, lb = b.lv || 999;
      if (la !== lb) return la - lb;
      var na = dgTitle(a), nb = dgTitle(b);
      return na < nb ? -1 : na > nb ? 1 : 0;
    });
    list.forEach(function (dg) {
      var open = String(S.dungeon) === String(dg.did);
      var lvTxt = dg.lv ? (isEnUI() ? "  lvl " + dg.lv : "  " + dg.lv + "级") : "";
      rows.push({ html: rowHTML("dungeon", "dg:" + dg.did, dgTitle(dg) + lvTxt, 0,
        { total: dg.nq, voiced: dg.nq },
        { open: open, lv: dg.pend ? (isEnUI() ? "· data pending" : "· 资料待补") : "",
          attrs: 'data-dg="' + dg.did + '" data-mid="' + dg.mid + '"' }) });
      if (!open) return;
      var d = S.data[dg.mid];
      if (!d) {
        rows.push({ html: '<div class="cx-row cx-loading" style="padding-left:20px">' + (isEnUI() ? "Loading…" : "载入中…") + '</div>', load: dg.mid });
        return;
      }
      var dd = findDungeon(d, dg.did);
      if (!dd) return;
      // 官方已公布、客户端还没有数据的副本（沉没之城 / 克罗多克要塞 …）：
      // 没有首领也没有任务，直接说清楚，别让人以为加载失败。
      if (dg.pend) {
        rows.push({ html: '<div class="cx-row cx-loading" style="padding-left:34px">' + (isEnUI() ? "Announced · boss and quest data pending" : "官方已公布 · 首领与任务资料待补充") + '</div>' });
        return;
      }
      var bs = dd.bosses || [];
      if (bs.length) {
        var bopen = String(S.bosses) === String(dg.did);
        rows.push({ html: rowHTML("bosssub", "bd:" + dg.did, isEnUI() ? "Bosses" : "首领", 1,
          { total: bs.length, voiced: bs.filter(function (b) { return b.a; }).length },
          { open: bopen, attrs: 'data-bosses="' + dg.did + '"' }) });
        if (bopen) {
          bs.forEach(function (b, i) {
            rows.push({ html: rowHTML("boss", "bo:" + dg.did + ":" + i, bossTitle(b), 2, null,
              { noArrow: true, sel: isSelBoss(dg.did, i),
                attrs: 'data-dg="' + dg.did + '" data-bi="' + i + '" data-mid="' + dg.mid + '"' }) });
          });
        }
      }
      pushQuestList(rows, dd.quests || [], 1, "gd" + dg.did, dg.mid);
    });
    return { rows: rows, hidden: 0 };
  }

  function buildRows() {
    if (S.tab === "dungeon") return buildDungeonRows();
    var rows = [];
    var hideEmpty = S.lang !== "mandarin" && S.lang !== "english";
    var hidden = 0;
    (S.zones.continents || []).forEach(function (c) {
      // 方言按「这片大陆有没有配音」决定去留：外域也有方言音（粤/川/东北各 ~270 条），
      // 早先按大陆白名单硬砍会把它们误伤；诺森德没有方言音，靠下面的 vis 过滤自然整片消失。
      // 地区页只列有解说的地区（泽风岛这类只有任务、没配地区解说的不占位）；
      // 这一层过滤不计入「已隐藏」——那句提示只针对方言缺音。
      // ⚠️ 六座主城（暴风城/奥格瑞玛…）在目录里也是"地区"，但它们的任务/书籍都归到
      //    上一个地区的「主城」下面，自己这边 nq/nb 都是 0 —— 展开就是一个空壳。
      //    所以按当前页签有没有内容来筛，别让空壳占位（地区页例外：它还有次级地区）。
      var list = c.zones.filter(zoneHasContent);
      // 地区按推荐等级从低到高（数据已排过，这里再排一次防旧缓存）；没等级的排最后。
      list = list.slice().sort(function (a, b) {
        var la = a.lv ? a.lv[0] : 999, lb = b.lv ? b.lv[0] : 999;
        if (la !== lb) return la - lb;
        var ha = a.lv ? a.lv[1] : 999, hb = b.lv ? b.lv[1] : 999;
        if (ha !== hb) return ha - hb;
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });
      var vis = list.filter(function (z) {
        var n = zoneNums(z);
        return !(hideEmpty && n.voiced === 0);
      });
      if (!vis.length) return;
      hidden += list.length - vis.length;
      var ck = "c:" + c.key, openC = S.openCont === ck;
      // 任务页大陆行要报任务条数，不能报展开后的地区数（2026-11-21 反馈：
      // 无限服显示 4、卡利姆多 18，那是地区数，不是任务数）。
      var cNums = { total: vis.length, voiced: vis.length };
      if (S.tab === "quest") {
        cNums = { total: 0, voiced: 0 };
        vis.forEach(function (z) {
          var n = zoneNums(z);
          cNums.total += n.total;
          cNums.voiced += n.voiced;
        });
      }
      rows.push({ html: rowHTML("cont", ck, contName(c), 0, cNums, { open: openC }) });
      if (!openC) return;
      vis.forEach(function (z) {
        var n = zoneNums(z);
        var zk = "z:" + z.id, openZ = S.openZone === z.id;
        var lvTxt = z.lv ? (isEnUI()
          ? "  lvl " + (z.lv[0] === z.lv[1] ? z.lv[0] : z.lv[0] + "-" + z.lv[1])
          : (z.lv[0] === z.lv[1] ? z.lv[0] + " 级" : z.lv[0] + "-" + z.lv[1] + " 级")) : "";

        rows.push({ html: rowHTML("zone", zk, metaPick(z.name, z.en), 1, n,
          { open: openZ, lv: lvTxt, sel: S.sel && S.sel.k === "zone" && S.sel.z === z.id, attrs: 'data-mid="' + z.id + '"' }) });
        if (!openZ) return;
        var d = S.data[z.id];
        if (!d) { rows.push({ html: '<div class="cx-row cx-loading" style="padding-left:34px">' + (isEnUI() ? "Loading…" : "载入中…") + '</div>', load: z.id }); return; }
        if (S.tab === "zone") {
          d.regions.forEach(function (r) {
            if (r.a && r.a.indexOf("/zone") >= 0) return;   // 地区总览由地区行本身承载
            if (S.lang === "english" && !r.em) return;      // 英文模式只列有英文正文的地区
            rows.push({ html: rowHTML("region", "r:" + z.id + ":" + r.n, regionTitle(r), 2, null,
              { noArrow: true, sel: S.sel && S.sel.k === "region" && S.sel.z === z.id && S.sel.n === r.n,
                attrs: 'data-mid="' + z.id + '" data-name="' + esc(r.n) + '"' }) });
          });
        } else if (S.tab === "book") {
          pushBookRows(rows, z.id, d.books, 2, "z" + z.id);
          d.cities.forEach(function (ct) {
            if (!ct.books.length) return;
            var open = S.city === ct.mid;
            rows.push({ html: rowHTML("city", "ct:" + ct.mid, cityTitle(ct), 2,
              { total: ct.books.length, voiced: countVoicedBooks(ct.books) }, { open: open, attrs: 'data-city="' + ct.mid + '"' }) });
            if (open) pushBookRows(rows, z.id, ct.books, 3, "c" + ct.mid);
          });
        } else {
          pushQuestList(rows, d.quests, 2, "z" + z.id, z.id);
          d.cities.forEach(function (ct) {
            // 副本任务已经搬到「副本」页，任务页的主城只留普通任务；
            // 只有副本任务的主城（暴风城/奥格瑞玛在部分地区）不再占位。
            if (!ct.quests.length) return;
            var open = S.city === ct.mid, v = 0;
            ct.quests.forEach(function (q) { v += questVoiced(q); });
            rows.push({ html: rowHTML("city", "ct:" + ct.mid, cityTitle(ct), 2,
              { total: ct.quests.length, voiced: v },
              { open: open, attrs: 'data-city="' + ct.mid + '"' }) });
            if (open) pushQuestList(rows, ct.quests, 3, "c" + ct.mid, z.id);
          });
        }
      });
    });
    if (S.tab === "quest" && S.secs) pushSectionRows(rows);
    return { rows: rows, hidden: hidden };
  }
  function countVoicedBooks(list) {
    var n = 0;
    list.forEach(function (b) { if (hasAudio(b)) n++; });
    return n;
  }
  function pushBookRows(rows, mid, list, indent, prefix) {
    var groups = {}, order = [];
    list.forEach(function (b) {
      var t = b.rt || "book";
      if (!groups[t]) { groups[t] = []; order.push(t); }
      groups[t].push(b);
    });
    if (order.length === 1) {
      list.forEach(function (b) {
        rows.push({ html: rowHTML("item", "b:" + b.b, bookTitle(b), indent, null,
          { noArrow: true, sel: S.sel && S.sel.k === "book" && String(S.sel.b) === String(b.b),
            attrs: 'data-mid="' + mid + '" data-bid="' + esc(b.b) + '"' }) });
      });
      return;
    }
    order.forEach(function (t) {
      var g = groups[t], open = S.subsec === prefix + ":" + t;
      rows.push({ html: rowHTML("subsec", "bs:" + prefix + ":" + t, bookType(t), indent,
        { total: g.length, voiced: countVoicedBooks(g) }, { open: open, attrs: 'data-sub="' + esc(prefix + ":" + t) + '"' }) });
      if (!open) return;
      g.forEach(function (b) {
        rows.push({ html: rowHTML("item", "b:" + b.b, bookTitle(b), indent + 1, null,
          { noArrow: true, sel: S.sel && S.sel.k === "book" && String(S.sel.b) === String(b.b),
            attrs: 'data-mid="' + mid + '" data-bid="' + esc(b.b) + '"' }) });
      });
    });
  }
  function pushSectionRows(rows) {
    (S.secs || []).forEach(function (sec) {
      var n = sec.n || 0;
      if (!n) return;
      var open = !!S.open["s:" + sec.k];
      // 与插件一致：职业/专业/节日/战场/其它挂在最外层，但**行样式按地区行走**
      // （以前单独一套金色+底色+间距，看着像诺森德后面的另一块表）
      rows.push({ html: rowHTML("zone", "s:" + sec.k, sec.label, 0, { total: n, voiced: n },
        { open: open, attrs: 'data-sec="' + sec.k + '"' }) });
      if (!open) return;
      var body = S.secBody[sec.k];
      if (!body) { rows.push({ html: '<div class="cx-row cx-loading" style="padding-left:20px">' + (isEnUI() ? "Loading…" : "载入中…") + '</div>', sec: sec.k }); return; }
      if (body.length === 1) {
        pushQuestList(rows, body[0].qs, 1, "s" + sec.k + "0", 0);
      } else {
        body.forEach(function (sub, i) {
          var sk = sec.k + ":" + sub.k, open2 = S.subsec === sk;
          rows.push({ html: rowHTML("subsec", "ss:" + sk, sub.label, 1,
            { total: sub.qs.length, voiced: (function () { var m = 0; sub.qs.forEach(function (q) { m += questVoiced(q); }); return m; })() },
            { open: open2, attrs: 'data-sub="' + esc(sk) + '"' }) });
          if (open2) pushQuestList(rows, sub.qs, 2, "s" + sec.k + i, 0);
        });
      }
    });
  }

  function renderTree() {
    if (S.q) return renderResults();
    var out = buildRows();
    var html = "";
    if (out.hidden > 0) {
      html += '<div class="cx-rhint">' + langName() + "只配了 60 年代内容，外域、诺森德、无限服暂不显示（" +
        out.hidden + " 个地区已隐藏）</div>";
    }
    out.rows.forEach(function (r) { html += r.html; });
    var visible = out.rows.length;
    if (!visible) {
      html += '<div class="cx-rhint">' + (isEnUI()
        ? "No English content is available in this tab yet."
        : langName() + "在这个页签下还没有可听的内容，切回普通话收听。") + '</div>';
    }
    elTree.innerHTML = html;
    out.rows.forEach(function (r) { if (r.load) loadZone(r.load).then(function () { renderTree(); }); });
    bindTree();
  }

  // 收起所有"地区内部"的展开状态（主城 / 副本 / 任务链）。换地区、换大陆时都要喊一次。
  function collapseInner() {
    S.city = null;
    S.dungeon = null;
    S.bosses = null;
    S.chain = null;
  }

  function bindTree() {
    elTree.querySelectorAll(".cx-row[data-key]").forEach(function (el) {
      var key = el.getAttribute("data-key");
      function act() {
        var p = key.split(":"), kind = p[0];
        if (kind === "c") { S.openCont = (S.openCont === key) ? null : key; S.openZone = null; collapseInner(); renderTree(); return; }
        if (kind === "z") {
          var zm = parseInt(el.getAttribute("data-mid"), 10);
          var wasOpen = (S.openZone === zm);
          S.openZone = wasOpen ? null : zm;
          // 换地区一定要清掉展开状态：S.city / S.dungeon 只记 id，不清的话
          // 下一个地区的同一行会「第一下点下去反而收起来」，看着就是打不开。
          collapseInner();
          renderTree();
          // 只有「地区总览」、没有次级地区的（无限服泽风岛/河林/辛德拉/海加尔山），
          // 展开后左边一行都没有，右侧也停在"从左边选一条"。这里直接把总览
          // 摊到右边 —— 那几个地区的内容就是一段简介 + 插图。
          if (!wasOpen && S.tab === "zone") {
            loadZone(zm).then(function () {
              var zd = S.data[zm];
              var subs = ((zd && zd.regions) || []).filter(function (r) {
                return !(r.a && r.a.indexOf("/zone") >= 0);
              });
              if (!subs.length) select({ k: "zone", z: zm });
            }).catch(function () {});
          }
          return;
        }
        if (kind === "s") {
          var sk2 = el.getAttribute("data-sec");
          if (S.open[key]) { delete S.open[key]; renderTree(); return; }
          S.open[key] = true;
          renderTree();
          if (!S.secBody[sk2]) {
            loadSecBody(sk2).then(function () { renderTree(); }).catch(function () {});
          }
          return;
        }
        if (kind === "ch") { S.chain = (S.chain === el.getAttribute("data-chain")) ? null : el.getAttribute("data-chain"); renderTree(); return; }
        if (kind === "ct") { S.city = (S.city === parseInt(el.getAttribute("data-city"), 10)) ? null : parseInt(el.getAttribute("data-city"), 10); renderTree(); return; }
        if (kind === "dg") {
          var dgId = parseInt(el.getAttribute("data-dg"), 10);
          var dgOpen = (S.dungeon !== dgId);
          S.dungeon = dgOpen ? dgId : null;
          renderTree();
          // 展开时把副本详情（专有插图 + 收录数）摊到右栏；收起不动右栏
          if (dgOpen) select({ k: "dungeon", z: curZoneOf(el), did: dgId });
          return;
        }
        if (kind === "bs" || kind === "ss") { var sk = el.getAttribute("data-sub"); S.subsec = (S.subsec === sk) ? null : sk; renderTree(); return; }
        if (kind === "bd") {
          var bd = el.getAttribute("data-bosses");
          S.bosses = (String(S.bosses) === String(bd)) ? null : bd;
          renderTree();
          return;
        }
        if (kind === "q") select({ k: "quest", q: el.getAttribute("data-qid"), z: curZoneOf(el) });
        else if (kind === "r") select({ k: "region", z: parseInt(el.getAttribute("data-mid"), 10), n: el.getAttribute("data-name") });
        else if (kind === "b") select({ k: "book", z: parseInt(el.getAttribute("data-mid"), 10), b: el.getAttribute("data-bid") });
        else if (kind === "bo") select({ k: "boss", z: curZoneOf(el), did: el.getAttribute("data-dg"), bi: el.getAttribute("data-bi") });
        else if (kind === "zone" && S.tab === "zone") select({ k: "zone", z: parseInt(el.getAttribute("data-mid"), 10) });
      }
      el.addEventListener("click", act);
      el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
    });
  }
  // 任务行自带 data-mid（0 = 分组里的任务，不走地区文件）
  function curZoneOf(el) {
    var mid = el.getAttribute("data-mid");
    return mid ? parseInt(mid, 10) : 0;
  }

  // ---- 右栏 ----------------------------------------------------------------
  function findQuest(mid, qid) {
    var d = S.data[mid];
    if (!d) return null;
    // 返回 { q, owner }：owner 是右栏副标题要显示的位置（区域 / 区域·主城 / 区域·副本）。
    // 主城里的副本任务（监狱、怒焰裂谷）原先压根不在任何列表里 —— 2026-11-01 补上。
    var found = null, owner = "", ownerDid = 0;
    // did：这条任务属于哪座副本（0 = 野外/主城）。右栏拿它换副本专有插图。
    function scan(list, who, did) {
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].q) === String(qid)) { found = list[i]; owner = who; ownerDid = did || 0; return true; }
      }
      return false;
    }
    if (scan(d.quests, zoneNameOf(d))) return { q: found, owner: owner, did: ownerDid };
    for (var ci = 0; ci < d.cities.length; ci++) {
      var c = d.cities[ci];
      if (scan(c.quests, zoneNameOf(d) + " · " + cityTitle(c))) return { q: found, owner: owner, did: ownerDid };
      var cds = c.dungeons || [];
      for (var di = 0; di < cds.length; di++) {
        if (scan(cds[di].quests, zoneNameOf(d) + " · " + dgTitle(cds[di]), cds[di].did)) return { q: found, owner: owner, did: ownerDid };
      }
    }
    for (var gi = 0; gi < d.dungeons.length; gi++) {
      if (scan(d.dungeons[gi].quests, zoneNameOf(d) + " · " + dgTitle(d.dungeons[gi]), d.dungeons[gi].did)) return { q: found, owner: owner, did: ownerDid };
    }
    return null;
  }
  function findInSecs(qid) {
    if (!S.secs) return null;
    for (var i = 0; i < S.secs.length; i++) {
      var sec = S.secs[i], ss = S.secBody[sec.k] || [];
      for (var j = 0; j < ss.length; j++) {
        var qs = ss[j].qs || [];
        for (var k = 0; k < qs.length; k++) if (String(qs[k].q) === String(qid)) return { q: qs[k], sec: sec, sub: ss[j] };
      }
    }
    return null;
  }

  async function select(sel) {
    S.sel = sel;
    stopAudio();
    var d = null;
    if (sel.z) {
      try { d = await loadZone(sel.z); } catch (e) {
        elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Data failed to load: " : "数据加载失败：") + esc(e.message || e) + "</p>";
        return;
      }
    }
    renderTree();
    var html = "", sub = "", pic = null;
    if (sel.k === "quest") {
      var hit = (sel.z ? findQuest(sel.z, sel.q) : null);
      var q = hit ? hit.q : null;
      var owner = "";
      if (!q && !sel.z) {
        var fs = findInSecs(sel.q);
        if (fs) { q = fs.q; owner = fs.sec.label + " · " + fs.sub.label; }
      } else if (sel.z && d) {
        var ownerCity = sel.city;
        if (ownerCity && !isZhLang()) {
          for (var ci = 0; ci < (d.cities || []).length; ci++) {
            if (d.cities[ci].name === ownerCity) { ownerCity = cityTitle(d.cities[ci]); break; }
          }
        }
        owner = (hit && hit.owner) || (zoneNameOf(d) + (ownerCity ? " · " + ownerCity : ""));
      }
      if (!q) { elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Quest not found." : "没找到这条任务。") + '</p>'; return; }
      // 任务详情按游戏宝典的「说话人块」排：每段一张头像 + NPC 名 + 小标题 + 播放键。
      var qnpcZh = QUEST_NPC[String(sel.q)];
      if (!qnpcZh) { await ensureQuestNPC(sel.q); qnpcZh = QUEST_NPC[String(sel.q)]; }
      var qnpc = qnpcZh;
      if (!isZhLang()) {
        await ensureQuestNPCEn();
        qnpc = QUEST_NPC_EN[String(sel.q)] || qnpcZh;
      }
      html += '<div class="cx-rtitle">' + esc(qTitle(q) || (isEnUI() ? "(Unnamed quest)" : "（未命名任务）")) + "</div>" +
        '<div class="cx-rsub">' + (isEnUI() ? "Quest" : "任务") + ' · ' + esc(owner || (isEnUI() ? "Other" : "其它")) + "</div>";
      var byKind = {};
      KIND_ORDER.forEach(function (k) {
        byKind[k] = q.lines.filter(function (l) { return l.k === k; });
      });
      // 无限服有一批任务只有英文交任务/进行中原文（数据里是 q.ec / q.ep），
      // 没有对应的中文 done/back 行。以前这些段落整块消失，玩家以为文本丢了；
      // 这里补成只读行（v:false 不生成播放按钮），并明确标注是英文原文。
      var hasEnFallback = false;
      if (!byKind.complete.length && q.ec) {
        byKind.complete = [{ k: "complete", m: q.ec, em: q.ec, v: false, enFallback: true }];
      }
      if (!byKind.progress.length && q.ep) {
        byKind.progress = [{ k: "progress", m: q.ep, em: q.ep, v: false, enFallback: true }];
      }
      KIND_ORDER.forEach(function (k) {
        var lines = byKind[k];
        if (!lines.length) return;
        var who = qnpc && (k === "complete" ? qnpc.c : qnpc.a);
        html += '<div class="cx-sec">';
        lines.forEach(function (l) {
          if (l.enFallback) hasEnFallback = true;
          html += '<div class="cx-linehead">';
          if (who && (who[1] || who[2])) {
            html += '<img class="cx-npcimg" src="' +
              (who[1] ? 'assets/npcs/' + esc(who[1]) + '.jpg?v=20261121e' : 'assets/npcs/unknown.svg?v=20261121e') +
              '" alt="' + esc(who[0] || "任务 NPC") + '"' +
              (who[1] ? '' : ' title="客户端没有这个 NPC 的模型，显示占位图"') + ' loading="lazy">';
          }
          html += '<div class="cx-linewho">';
          if (who && who[0]) html += '<div class="cx-npcline">' + esc(who[0]) + "</div>";
          html += '<div class="cx-linekind">' + kindName(k) + "</div></div>" + playHTML(l) + "</div>";
          html += '<div class="cx-ptext">' + esc(textOf(l)) + "</div>";
        });
        html += "</div>";
      });
      if (hasEnFallback) {
        html += '<p class="cx-note">' + (isZhLang()
          ? "这条任务的中文台词暂缺，交任务/进行中显示英文原文，且没有语音。"
          : "Only the original English text is available for the turn-in / in-progress lines.") + '</p>';
      }
      if (S.lang !== "mandarin" && q.lines.some(function (l) { return !hasAudio(l); })) {
        html += '<p class="cx-note">' + (isZhLang()
          ? "这个 " + langName() + "语音还没配齐，缺的行按钮是灰的、正文回落普通话。"
          : "This " + langName() + " voice set is incomplete; missing lines have disabled play buttons.") + '</p>';
      }
    } else if (sel.k === "dungeon") {
      var ddg = d ? findDungeon(d, sel.did) : null;
      if (!ddg) { elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Dungeon not found." : "没找到这座副本。") + '</p>'; return; }
      pic = ddg.pic || (d && d.pic);
      var nbs = (ddg.bosses || []).length, nqs = (ddg.quests || []).length;
      html += '<div class="cx-rtitle">' + esc(dgTitle(ddg)) + "</div>" +
        '<div class="cx-rsub">' + (isEnUI() ? "Dungeon" : "副本") + ' · ' + esc(zoneNameOf(d)) +
        (ddg.lv ? (isEnUI() ? " · lvl " + ddg.lv : " · " + ddg.lv + " 级") : "") + "</div>";
      if (ddg.pending) {
        html += '<p class="cx-note">' + (isEnUI() ? "Announced · boss and quest data pending." : "官方已公布 · 首领与任务资料待补充。") + '</p>';
      } else {
        // 外域/诺森德那批只有任务、没有首领数据（数据包只收了经典与无限服的），
        // 别硬写「首领 0 位」；两样都没有就直说没语音内容。
        var line = [];
        if (nbs) line.push(isEnUI() ? nbs + (nbs === 1 ? " boss" : " bosses") : "首领 " + nbs + " 位");
        if (nqs) line.push(isEnUI() ? nqs + (nqs === 1 ? " quest" : " quests") : "任务 " + nqs + " 条");
        html += '<div class="cx-sec"><div class="cx-sech">' + (isEnUI() ? "Contents" : "收录") + '</div><p class="cx-ptext">' +
          (line.length ? line.join(" · ") + (isEnUI() ? ". Expand on the left to browse each entry." : "。左侧点开可以逐条看。") :
            (isEnUI() ? "This dungeon has no voiced content yet." : "这座副本暂时没有可朗读的语音内容。")) +
          "</p></div>";
        if (nbs && S.lang !== "mandarin") {
          html += '<p class="cx-note">' + (isEnUI() ? "Boss audio is Mandarin only. Switch to Mandarin to listen." : "副本首领语音目前只有普通话，切回普通话可收听。") + '</p>';
        }
      }
    } else if (sel.k === "region" || sel.k === "zone") {
      var r = null;
      if (d) {
        for (var i = 0; i < d.regions.length; i++) {
          var x = d.regions[i];
          if (sel.k === "zone" ? (x.a && x.a.indexOf("/zone") >= 0) : x.n === sel.n) { r = x; break; }
        }
      }
      if (!r) { elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Zone entry not found." : "没找到这条地区解说。") + '</p>'; return; }
      pic = r.img || (d && d.pic);
      html += '<div class="cx-rtitle">' + esc(regionTitle(r) || zoneNameOf(d)) + "</div>" +
        '<div class="cx-rsub">' + (isEnUI() ? "Zone" : "地区") + ' · ' + esc(zoneNameOf(d)) + "</div>" +
        '<div class="cx-sec"><div class="cx-sech">' + (isEnUI() ? "Lore" : "解说") + '</div><div class="cx-para">' + playHTML(r) +
        '<div class="cx-ptext">' + esc(textOf(r)) + "</div></div></div>";
    } else if (sel.k === "boss") {
      var dd = d ? findDungeon(d, sel.did) : null;
      var boss = dd && dd.bosses ? dd.bosses[parseInt(sel.bi, 10)] : null;
      if (!boss) { elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Boss not found." : "没找到这位首领。") + '</p>'; return; }
      // 首领跟着副本走：点洛丹伦废墟的首领就该是洛丹伦废墟的图，不是提瑞斯法林地的
      pic = (dd && dd.pic) || (d && d.pic);
      html += '<div class="cx-rtitle">' + esc(bossTitle(boss) || (isEnUI() ? "Boss" : "首领")) + "</div>" +
        '<div class="cx-rsub">' + (isEnUI() ? "Boss" : "首领") + ' · ' + esc(dgTitle(dd)) + " · " + esc(zoneNameOf(d)) + "</div>" +
        '<div class="cx-sec"><div class="cx-sech">' + (isEnUI() ? "Lore" : "来历") + '</div><div class="cx-para">' + playHTML(boss) +
        '<div class="cx-ptext">' + esc(metaPick(boss.t, boss.em) || "") + "</div></div></div>";
      if (S.lang !== "mandarin") {
        html += '<p class="cx-note">' + (isEnUI() ? "Boss audio is Mandarin only. Switch to Mandarin to listen." : "首领语音目前只有普通话，切回普通话可收听。") + '</p>';
      }
    } else {
      var b = null;
      if (d) {
        var pool = d.books.concat.apply(d.books, d.cities.map(function (c) { return c.books; }));
        for (var j = 0; j < pool.length; j++) if (String(pool[j].b) === String(sel.b)) { b = pool[j]; break; }
      }
      if (!b) { elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Book entry not found." : "没找到这条读物。") + '</p>'; return; }
      pic = d && d.pic;
      var btext = isZhLang() ? (b.bm || b.m || "") : (b.em || "");
      html += '<div class="cx-rtitle">' + esc(bookTitle(b)) + "</div>" +
        '<div class="cx-rsub">' + (isEnUI() ? "Book" : "读物") + ' · ' + esc(bookType(b.rt) + " · " + zoneNameOf(d)) + "</div>" +
        '<div class="cx-sec"><div class="cx-para">' + playHTML(b) +
        (btext ? '<div class="cx-ptext">' + esc(btext) + "</div>" :
          '<div class="cx-ptext muted">' + (isEnUI() ? "No page text is available for this entry." : "这条读物只有整本语音，没有可显示的正文。") + "</div>") +
        "</div></div>";
    }
    // pic 两种口径：地区图只有文件名（zone-1420.webp），副本图带目录（dungeons/189.webp）。
    // 带斜杠的走 assets/，不带的仍走 assets/zones/ —— 旧缓存里的老数据也能照常显示。
    if (pic) html = '<img class="cx-rimg" src="assets/' +
      (pic.indexOf("/") >= 0 ? "" : "zones/") + esc(pic) + '" alt="" loading="lazy">' + html;
    elRight.innerHTML = html;
    elRight.scrollTop = 0;
    bindPlay(elRight);
  }

  // ---- 搜索 ----------------------------------------------------------------
  async function ensureIndex() {
    if (S.idx) return S.idx;
    if (!S.idxLoading) {
      S.idxLoading = getJSON("codex_search").then(function (j) { S.idx = j; return j; })
        .catch(function () { S.idx = null; S.idxLoading = null; return null; });
    }
    return S.idxLoading;
  }
  function searchTitle(it) {
    var en = !isZhLang();
    return (en ? (it[3] || it[2]) : it[2]) || "";
  }
  function renderResults() {
    var rows = S.results || [];
    var html = '<div class="cx-rhint">' + (S.idx
      ? (isEnUI() ? rows.length + (rows.length === 1 ? " result" : " results") : "找到 " + rows.length + " 条")
      : (isEnUI() ? "Loading index…" : "载入索引…")) + "</div>";
    rows.forEach(function (it) {
      if (S.tab === "dungeon") {
        // 首领：it[1] = "did:序号"
        var kv = String(it[1]).split(":");
        html += rowHTML("boss", "bo:" + it[1], searchTitle(it), 0, null,
          { noArrow: true, attrs: 'data-mid="' + it[0] + '" data-dg="' + kv[0] + '" data-bi="' + kv[1] + '"' });
        return;
      }
      var kind = S.tab === "quest" ? "quest" : S.tab === "zone" ? "region" : "item";
      html += rowHTML(kind, (S.tab === "quest" ? "q:" : S.tab === "zone" ? "r:" : "b:") + it[1], searchTitle(it), 0, null,
        { noArrow: true, attrs: 'data-mid="' + it[0] + '" ' + (S.tab === "quest" ? 'data-qid="' + esc(it[1]) + '"'
          : S.tab === "zone" ? 'data-name="' + esc(it[2]) + '"' : 'data-bid="' + esc(it[1]) + '"') });
    });
    elTree.innerHTML = html;
    bindTree();
  }
  var typeTimer = null;
  elSearch.addEventListener("input", function () {
    var v = elSearch.value.trim();
    S.q = v;
    if (!v) { S.results = null; renderTree(); return; }
    renderResults();
    clearTimeout(typeTimer);
    typeTimer = setTimeout(async function () {
      await ensureIndex();
      if (!S.idx) { renderResults(); return; }
      var t = S.tab === "quest" ? "q" : S.tab === "dungeon" ? "o" : S.tab === "zone" ? "r" : "i";
      var out = [];
      (S.idx[t] || []).forEach(function (row) {
        var hay = (String((!isZhLang() ? row[3] : "") || row[2] || "")).toLowerCase();
        if (hay.indexOf(v.toLowerCase()) >= 0 || String(row[1]) === v) out.push(row);
      });
      S.results = out.slice(0, 200);
      renderResults();
    }, 180);
  });

  // ---- 页签 / 语言 ---------------------------------------------------------
  function renderBars() {
    if (elSearch) elSearch.placeholder = isEnUI() ? "Search quests / bosses / zones / books" : "搜索任务 / 副本首领 / 地区 / 读物";
    var groups = [
      { key: "base", label: "" },
      { key: "dialect", label: isEnUI() ? "Dialects" : "方言" },
      { key: "foreign", label: isEnUI() ? "Other languages" : "外语" }
    ];
    function groupHtml(g) {
      var items = LANGS.filter(function (l) { return (l.group || "base") === g.key; });
      if (!items.length) return "";
      var head = g.label ? '<span class="cx-lang-g">' + g.label + '</span>' : "";
      return head + items.map(function (l) {
        return '<button class="cx-pill' + (S.lang === l.id ? " on" : "") + '" data-lang="' + l.id + '" role="tab" aria-selected="' + (S.lang === l.id) + '">' + (isEnUI() ? (l.en || l.name) : l.name) + "</button>";
      }).join("");
    }
    elLangs.innerHTML =
      '<div class="cx-lang-row">' + groupHtml(groups[0]) + groupHtml(groups[1]) + '</div>' +
      '<div class="cx-lang-row">' + groupHtml(groups[2]) + '</div>';
    elTabs.innerHTML = TABS.map(function (t) {
      return '<button class="cx-tab' + (S.tab === t.id ? " on" : "") + '" data-tab="' + t.id + '" role="tab" aria-selected="' + (S.tab === t.id) + '">' + tabName(t) + "</button>";
    }).join("");
    elLangs.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", async function () {
        S.lang = b.getAttribute("data-lang");
        S.chain = S.city = S.dungeon = S.bosses = S.subsec = null;
        stopAudio();
        renderBars(); renderTree();
        if (S.sel) select(S.sel);
      });
    });
    elTabs.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", async function () {
        S.tab = b.getAttribute("data-tab");
        S.sel = null; S.chain = S.city = S.dungeon = S.bosses = S.subsec = null;
        elRight.innerHTML = '<p class="muted">' + (isEnUI() ? "Pick an entry on the left to read its text here." : "从左边选一条，这里显示它的正文。") + '</p>';
        stopAudio();
        if (S.tab === "quest" && !S.secs) {
          try { await loadSecs(); } catch (e) {}
        }
        renderBars(); renderTree();
      });
    });
  }

  // ---- 启动 ----------------------------------------------------------------
  // 宝典整块在首屏之外。以前 app.js 一执行就拉 codex_zones + 首个地区 + 配图 +
  // 首条正文（3 个请求、约 50KB），和首屏的统计数字抢带宽。改成接近视口再启动，
  // rootMargin 提前 600px 预热，滚到时基本已经就绪，不会看到空白。
  var started = false;
  function start() {
    if (started) return;
    started = true;
  (async function boot() {
    try { S.zones = await getJSON("codex_zones"); } catch (e) {
      elTree.innerHTML = '<p class="muted">' + (isEnUI() ? "Failed to load the codex index." : "宝典目录加载失败。") + '</p>';
      return;
    }
    if (S.tab === "quest") { try { await loadSecs(); } catch (e) {} }
    renderBars();
    // 首页宝典默认展示：东部王国 · 丹莫罗 ·「失踪的驾驶员」（任务 419）。
    // 先按地区 ID 找到它所在的 continent，再落到具体任务；数据里找不到时退回原来的首块大陆/首个任务。
    var SHOWCASE_ZONE = 1426;
    var SHOWCASE_QUEST = "419";
    var cs = S.zones.continents || [];
    var c0 = null, z0 = null;
    for (var ci = 0; ci < cs.length && !c0; ci++) {
      var zs = cs[ci].zones || [];
      for (var zi = 0; zi < zs.length; zi++) {
        if (zs[zi].id === SHOWCASE_ZONE) { c0 = cs[ci]; z0 = zs[zi]; break; }
      }
    }
    if (!c0) {
      c0 = cs.filter(function (c) { return c.key !== "forever"; })[0] || cs[0];
      if (c0) z0 = (c0.zones || [])[0];
    }
    if (!c0) return;
    S.openCont = "c:" + c0.key;
    if (z0) {
      S.openZone = z0.id;
      try {
        var d = await loadZone(z0.id);
        renderTree();
        var qs = d.quests || [];
        var q0 = qs.filter(function (q) { return String(q.q) === SHOWCASE_QUEST; })[0] || qs[0];
        if (S.tab === "quest" && q0) select({ k: "quest", z: z0.id, q: q0.q });
        else if (S.tab === "zone") select({ k: "zone", z: z0.id });
        else renderTree();
      } catch (e) { renderTree(); }
    } else renderTree();
  })();
  }
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (ents) {
      for (var i = 0; i < ents.length; i++) {
        if (ents[i].isIntersecting) { io.disconnect(); start(); return; }
      }
    // 2026-11-08 实测首页首访会预拉 codex_zone_1411（120KB / 805ms），
    // 原因是 600px 预加载距离把首屏之下的宝典也算进来了。缩到 150px：
    // 滚到跟前才开始，首屏带宽留给 CSS / 背景图 / logo。
    }, { rootMargin: "150px 0px" });
    io.observe(root);
  } else {
    start();
  }
})();










