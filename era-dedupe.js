/* QuestEcho — 60 年代(era)台词库跨端判重
 *
 * 为什么要这一层（2026-11-10）：
 *   无限服(forever)是在 60 经典基础上新增任务的，客户端里仍保留全部 60 年代内容。
 *   玩家在无限服采集时，会把 60 年代已有的台词再交一遍并标成 forever —— 这些
 *   属于重复提交：60 年代早已配好音，不该再占待补分母、不该再生成一遍语音。
 *
 *   现有判重是 md5(空白归一化全文)，且后端唯一索引含 flavor，两种漏法：
 *     ① 无限服用新译名「巨魔」，60 年代是「食人妖」→ 全文哈希不同
 *     ② 60 年代把整本书合成 1 条（如《格瑞林·白须的日记》513 字），无限服
 *        按「第一天/第三天…」拆成 8 条 → 既不同文、又没有 quest_id/npc_id
 *   所以必须按「归一化全文 + 句子级覆盖」比对，并显式跨 flavor 查 era 库。
 *
 * 口径与 outputs/_dedup_era_forever.py 完全一致（L1 高置信规则）：
 *   A 精确：归一化全文相同，且 (长度>=12 或 同 quest_id/npc_id)
 *   C 句子覆盖：长度>=25，且本行 >=80% 的句子能在同一条 era 文本里找到
 *   —— 已验证：这两路即可覆盖全部 149 条历史重复，且不会误伤 69 条待复核项。
 *
 * 保守设计：短句/低覆盖一律放行；includeNear（强制提交更正版）时同样放行，
 *   保留「官方文本有错时玩家能交更正版」的入口。
 *
 * ⚠️ 本文件是 canonical。安装器 src/main/era-dedupe.js 是逐字拷贝，
 *    改这里必须同步那一份，并用 outputs/_test_era_dedupe.py 校验两边一致。
 *    双端兼容：浏览器挂 window.QEEraDedupe，Node 走 module.exports。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QEEraDedupe = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 台服旧译 → 国服/无限服新译。只收「确定是同一物」的，避免误伤。
  // 与 Python 的 ALIAS [("霜鬃食人妖","霜鬃巨魔"),("食人妖","巨魔")] 等价：
  // 把「霜鬃食人妖」逐字替换成「霜鬃巨魔」再替换剩余「食人妖」，
  // 结果就是简单地把所有「食人妖」换成「巨魔」。
  var PUNCT = /[\s，,。.、！!？?；;：:『』「」"'“”‘’（）()\[\]【】<>《》〈〉…—\-~～·•\/\\|*#=_+]+/g;
  var SENT_SPLIT = /[。！？!?；;：:\n]+/;

  var MIN_EXACT = 12;   // A 精确：短于此长度必须同 id 佐证
  var MIN_SUB = 25;     // C 句子覆盖：短句太容易误伤
  var COVER = 0.8;

  function normText(s) {
    s = String(s == null ? '' : s);
    if (s.indexOf('食人妖') >= 0) s = s.split('食人妖').join('巨魔');
    return s.replace(PUNCT, '');
  }

  function sentences(s) {
    var out = [];
    var parts = String(s == null ? '' : s).split(SENT_SPLIT);
    for (var i = 0; i < parts.length; i++) {
      var n = normText(parts[i]);
      if (n.length >= 8) out.push(n);
    }
    return out;
  }

  function rowFlavor(r) { return String(r.flavor || ''); }
  function rowText(r) { return String(r.text || ''); }
  function rowQuest(r) { return String(r.quest_id || '').trim(); }
  function rowNpc(r) { return String(r.npc_id || '').trim(); }

  // era 行「已配音」判定：兼容官方语料(mandarin/audio_url)与官网统一结构(voiced)。
  function eraVoiced(r) {
    if (rowFlavor(r) !== 'era') return false;
    return !!(r.mandarin === true || r.audio_url ||
      (r.voiced && r.voiced.mandarin));
  }

  /**
   * 用全量台词库 rows 建 60 年代判重索引。
   * rows 可以是官方语料原始行、网页统一结构行，或两者混合。
   * 返回 null 表示 era 语料为空（没得比，调用方应放行而不是误杀）。
   */
  function buildEraIndex(rows) {
    var full = new Map();          // 归一化全文 -> [era 行, ...]
    var sentOwner = new Map();     // 归一化句子 -> { eraIdx: 命中次数 }
    var era = [];
    if (!Array.isArray(rows)) return null;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || !eraVoiced(r)) continue;
      var idx = era.length;
      era.push(r);
      var n = normText(rowText(r));
      if (n) {
        var arr = full.get(n);
        if (!arr) { arr = []; full.set(n, arr); }
        arr.push(r);
      }
      var ss = sentences(rowText(r));
      for (var j = 0; j < ss.length; j++) {
        var own = sentOwner.get(ss[j]);
        if (!own) { own = new Map(); sentOwner.set(ss[j], own); }
        own.set(idx, (own.get(idx) || 0) + 1);
      }
    }
    if (!era.length) return null;
    return { era: era, full: full, sentOwner: sentOwner };
  }

  /**
   * 判定一条待提交台词是否在 60 年代已有配音库里。
   * @returns {{dup:boolean, method:string, score:number}}
   */
  function isEraDup(row, index) {
    if (!index || !row) return { dup: false, method: '', score: 0 };
    var n = normText(rowText(row));
    if (!n) return { dup: false, method: '', score: 0 };

    // A 精确（短句要同 quest_id / npc_id 佐证）
    var peers = index.full.get(n);
    if (peers && peers.length) {
      if (n.length >= MIN_EXACT) return { dup: true, method: 'A精确', score: 1 };
      var q = rowQuest(row), nid = rowNpc(row);
      for (var i = 0; i < peers.length; i++) {
        var p = peers[i];
        if ((q && q === rowQuest(p)) || (nid && nid === rowNpc(p))) {
          return { dup: true, method: 'A精确', score: 1 };
        }
      }
    }

    // C 句子覆盖：本行 >=80% 的句子落在同一条 era 文本里
    if (n.length >= MIN_SUB) {
      var ss = sentences(rowText(row));
      if (ss.length) {
        var cnt = new Map();
        for (var j = 0; j < ss.length; j++) {
          var own = index.sentOwner.get(ss[j]);
          if (!own) continue;
          own.forEach(function (v, eraIdx) {
            cnt.set(eraIdx, (cnt.get(eraIdx) || 0) + 1);
          });
        }
        var best = 0;
        cnt.forEach(function (v) { if (v > best) best = v; });
        var ratio = best / ss.length;
        if (ratio >= COVER) {
          return { dup: true, method: 'C句子覆盖', score: Math.round(ratio * 1000) / 1000 };
        }
      }
    }
    return { dup: false, method: '', score: 0 };
  }

  return {
    normText: normText,
    sentences: sentences,
    buildEraIndex: buildEraIndex,
    isEraDup: isEraDup,
    CONST: { MIN_EXACT: MIN_EXACT, MIN_SUB: MIN_SUB, COVER: COVER },
  };
});
