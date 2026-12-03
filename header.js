// QuestEcho 官网 — 页头/页脚（独立成小文件，head 里同步加载）
//
// 为什么单独拆出来：renderHeader / renderFooter 用 document.write 在页面解析期间
// 把页头页脚写进文档流（保证零闪烁）。它们必须在 <body> 里的内联调用
// <script>renderHeader("x")</script> 执行前就定义好 —— 所以本文件在 <head> 里
// 同步加载（体积很小，几乎不阻塞）。真正"重"的 app.js 则改用 defer，
// 不再阻塞首屏渲染（见 A1 优化说明）。
//
// 注意：本文件依赖 config.js 里的 window.QE_LINKS（页脚链接），所以 <head> 里
// 的加载顺序必须是 config.js → header.js → app.js(defer)。

function renderHeader(active) {
  const pages = [
    { href: "index.html", key: "index", label: "首页" },
    { href: "browse.html", key: "browse", label: "台词库" },
    { href: "addons.html", key: "addons", label: "插件下载" },
  ];
  const nav = pages
    .map((p) => '<a href="' + p.href + '"' + (p.key === active ? ' class="on"' : "") + ">" + p.label + "</a>")
    .join("");
  // 页头图标跟随构建号：以前是裸地址，换了 logo 老访客也看不到新的。
  // 本文件在 <head> 里同步加载、早于 app.js，此时还拿不到 window.QE_BUILD，
  // 所以从 <body data-qe-build> 取（内联调用发生在 body 内部，body 一定已存在）。
  const v = (document.body && document.body.getAttribute("data-qe-build")) || "";
  document.write(
    '<header class="site"><div class="wrap">' +
      '<a class="brand" href="index.html">' +
      '<img src="assets/logo-64.png?v=' + v + '" alt="QuestEcho 徽记" width="36" height="36">' +
      '<span class="bt"><span class="b1">QuestEcho</span><span class="b2">任务语音计划</span></span>' +
      "</a>" +
      '<nav class="main">' + nav +
      "</nav>" +
      "</div></header>"
  );
  if (window.QE_MIRROR) {
    document.write(
      '<div style="background:#2a1f0d;border-bottom:1px solid #6b5320;color:#e8d9b5;' +
        'font:13px/1.7 system-ui,-apple-system,\'Microsoft YaHei\',sans-serif;padding:8px 16px;text-align:center">' +
        "这是 QuestEcho 的应急镜像站：页面与文字可读、安装包可下载；语音播放仍指向主站，" +
        "主站不可用时请直接在「插件下载」页取安装包。" +
      "</div>"
    );
  }
}

function renderFooter() {
  const L = window.QE_LINKS || {};
  // 页脚只留「加群 / 充电」两个入口，原先的插件 / 参与 / 说明三列已按需求删除。
  // 两张卡与正文 .card 同源（同渐变底 + 1px 描边 + 14px 圆角），默认低调，
  // 悬停才点亮金色 —— 免得页脚比正文还抢眼。
  const icoChat =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M20.6 11.5a8 8 0 0 1-8.7 8 8.8 8.8 0 0 1-3-.5l-5.3 1.5 1.6-4.2a7.8 7.8 0 0 1-1.5-4.8 8 8 0 0 1 8.7-8 8 8 0 0 1 8.2 8Z"/>' +
    '<circle cx="8.7" cy="11.5" r=".95" fill="currentColor" stroke="none"/>' +
    '<circle cx="12" cy="11.5" r=".95" fill="currentColor" stroke="none"/>' +
    '<circle cx="15.3" cy="11.5" r=".95" fill="currentColor" stroke="none"/>' +
    "</svg>";
  const icoTv =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="2.8" y="6.6" width="18.4" height="12.8" rx="3.2"/>' +
    '<path d="M7.6 6.6 5.8 3.4M16.4 6.6l1.8-3.2"/>' +
    '<path d="M10.5 10.7v4.6l4-2.3z" fill="currentColor" stroke="none"/>' +
    "</svg>";
  document.write(
    '<footer class="site"><div class="wrap">' +
      '<div class="fans">' +
        '<a class="fan" href="https://qm.qq.com/cgi-bin/qm/qr?group_code=' + L.qqGroup + '" target="_blank" rel="noopener">' +
          '<span class="fi">' + icoChat + "</span>" +
          '<span class="ft">' +
            '<span class="fk">玩家交流群</span>' +
            '<span class="fv">QQ 群 ' + L.qqGroup + "</span>" +
          "</span>" +
          '<span class="fa">加群 ›</span>' +
          '<span class="fn">入群验证 ' + L.qqGroupKey + "</span>" +
        "</a>" +
        '<a class="fan" href="' + L.bilibili + '" target="_blank" rel="noopener">' +
          '<span class="fi">' + icoTv + "</span>" +
          '<span class="ft">' +
            '<span class="fk">赞助支持</span>' +
            '<span class="fv">B 站充电</span>' +
          "</span>" +
          '<span class="fa">前往 ›</span>' +
          '<span class="fn">所有赞助将用于UP主本人吃喝玩乐与快活</span>' +
        "</a>" +
      "</div>" +
      '<div class="tail">QuestEcho 是玩家自制的魔兽世界任务语音插件，与暴雪娱乐无隶属关系。' +
      "站内台词取自游戏客户端文本，版权归原权利人所有。</div>" +
      "</div></footer>"
  );
}
