// 镜像站标记：由镜像构建注入，用于页头提示与音频降级。
window.QE_MIRROR = true;
// 投稿后端基址（Cloudflare Workers + D1 + R2）。
// 留空时由 app.js 自动推导：在 dpdns 自有域名下走同域 /api（经反向代理转给后端），
// 其他来源（含 app.workbuddy.host 直连、本地预览）显式指向 dpdns 的 /api 并靠 CORS 放行。
// 云数据库被隔离期间，官方台词改由本地静态 JSON 提供，投稿/投票/报错走这个独立后端。
window.QE_API_BASE = "";
window.QE_DATA_BUILD = "20261203b";
// 音频单独版本号：修复过的同名 ogg 也要绕过浏览器/边缘旧缓存。
window.QE_AUDIO_BUILD = "20261126c";

// 客户端（端）：按游戏内容年代分四档。
// 界线取自有据可查的事实：英文语音包 sounds/ 目录止于任务 ID 9999，
// sounds_TBCWLK/ 始于 10000；TBC 客户端数据库的最大任务 ID 是 12515。
// voiceScope：还在配音计划里的端。2026-11 起只维护 60 年代与无限服，
// TBC / WLK 台词不再转语音，也不计入首页「普通话覆盖率」的分母。
window.QE_FLAVORS = [
  { id: "era", name: "香草 60 年代", era60: true, voiceScope: true, note: "经典旧世 60 级：怀旧服 / 乌龟水豚服 / 3.3.5a 等" },
  { id: "tbc", name: "燃烧的远征 TBC", era60: false, note: "任务 ID 10000–12515" },
  { id: "wlk", name: "巫妖王之怒 WLK", era60: false, note: "任务 ID 12516 起" },
  { id: "forever", name: "无限 Forever", era60: true, voiceScope: true, note: "《魔兽世界：无限》新增任务，中文文本按官方渠道持续补录中" },
];

// 语音版本。普通话已做完；外语统一走 GitHub 单卷 zip；方言仍走 R2。
window.QE_DIALECTS = [
  { id: "mandarin", name: "普通话", eraOnly: false, group: "base" },
  { id: "english", name: "英文", eraOnly: false, group: "base" },
  { id: "german", name: "德语", eraOnly: false, audioBase: "audio/de", group: "foreign" },
  { id: "spanish", name: "西班牙语", eraOnly: false, audioBase: "audio/es", group: "foreign" },
  { id: "spanish-latam", name: "西班牙语（拉美）", eraOnly: false, audioBase: "audio/esmx", group: "foreign" },
  { id: "french", name: "法语", eraOnly: false, audioBase: "audio/fr", group: "foreign" },
  { id: "italian", name: "意大利语", eraOnly: false, audioBase: "audio/it", group: "foreign" },
  { id: "japanese", name: "日语", eraOnly: false, audioBase: "audio/ja", group: "foreign" },
  { id: "korean", name: "韩语", eraOnly: false, audioBase: "audio/ko", group: "foreign" },
  { id: "portuguese", name: "葡萄牙语", eraOnly: false, audioBase: "audio/pt", group: "foreign" },
  { id: "russian", name: "俄语", eraOnly: false, audioBase: "audio/ru", group: "foreign" },
  { id: "sichuan", name: "四川话", eraOnly: true, group: "dialect" },
  { id: "cantonese", name: "粤语", eraOnly: true, group: "dialect" },
  { id: "dongbei", name: "东北话", eraOnly: true, group: "dialect" },
  { id: "henan", name: "河南话", eraOnly: true, group: "dialect" },
  { id: "shanghai", name: "上海话", eraOnly: true, group: "dialect", planned: true },
  { id: "shandong", name: "山东话", eraOnly: true, group: "dialect", planned: true },
];

// 首页「语音版本」进度条：每个语音在四个客户端版本上的覆盖状态。
// 数据取 stats.json 的 counts.flavor（分母）+ counts.dialectByFlavor（分子），与台词库同口径；
// 段宽按各版本台词数比例。
// cov 按键取值：era=60经典 / forever=无限服新增 / tbc=燃烧的远征 / wlk=巫妖王的愤怒
//   "on"     已配音，按交叉表真实覆盖率填充
//   "hold"   暂缓（方言无限服：等普通话补完无限服再开始）
//   "off"    不做（方言的 TBC / WLK；方言口径只覆盖 60 年代与无限服）
//   "full"   整段满格（英文四版本全做；官网不提供英文试听，按口径示意）
window.QE_VOICE_COVERAGE = [
  { id: "mandarin", name: "普通话", stat: "mandarin",
    cov: { era: "on", forever: "on", tbc: "on", wlk: "on" } },
  { id: "english", name: "英文", stat: null,
    cov: { era: "full", forever: "full", tbc: "full", wlk: "full" },
    note: "英文语音包四版本全量覆盖，台词库里可逐条试听。" },
  { id: "german", name: "德语", stat: "german",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "spanish", name: "西班牙语", stat: "spanish",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "spanish-latam", name: "西班牙语（拉美）", stat: "spanish-latam",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "french", name: "法语", stat: "french",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "italian", name: "意大利语", stat: "italian",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "japanese", name: "日语", stat: "japanese",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "korean", name: "韩语", stat: "korean",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "portuguese", name: "葡萄牙语", stat: "portuguese",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "russian", name: "俄语", stat: "russian",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" } },
  { id: "sichuan", name: "四川话", stat: "sichuan",
    cov: { era: "on", forever: "hold", tbc: "off", wlk: "off" },
    note: "60 年代任务与 NPC 闲聊已上线。" },
  { id: "cantonese", name: "粤语", stat: "cantonese",
    cov: { era: "on", forever: "hold", tbc: "off", wlk: "off" } },
  { id: "dongbei", name: "东北话", stat: "dongbei",
    cov: { era: "on", forever: "hold", tbc: "off", wlk: "off" },
    note: "60 年代任务、闲聊与物品语音已上线。" },
  { id: "henan", name: "河南话", stat: "henan",
    cov: { era: "on", forever: "on", tbc: "off", wlk: "off" },
    note: "60 年代与无限服任务、闲聊与物品语音已上线，地区旁白暂缺。" },
];

// 筹备中的语音：还没有覆盖率数据，不画进度条，只列状态。
// status "转换中" = 语音已在合成；"计划中" = 尚未开工。
window.QE_VOICE_PLANNED = [
  { id: "shanghai", name: "上海话", status: "计划中" },
  { id: "shandong", name: "山东话", status: "计划中" },
];

// 台词类型：与 localistas面板 /browse 的分类一致。
// accept=接任务时 NPC 说的话，progress=任务进行中问进度，complete=交任务时说的话。
window.QE_KINDS = [
  { id: "quest_accept", name: "任务接取" },
  { id: "quest_complete", name: "任务完成" },
  { id: "quest_progress", name: "任务进度" },
  { id: "gossip", name: "NPC 闲聊" },
  { id: "region", name: "地区" },
  { id: "boss", name: "首领" },
  { id: "item", name: "物品" },
  { id: "gameobject", name: "游戏对象" },
];

// 对外链接。联系邮箱按要求不公开，故不在此列出。
// CurseForge 已停止维护（页面对外返回 403），下载统一走官网与 GitCode Release。
window.QE_LINKS = {
  gitcode: "https://gitcode.com/leysure/QuestEcho-Forever/releases",
  bilibili: "https://space.bilibili.com/85433416",
  qqGroup: "782957402",
  qqGroupKey: "questecho",
};

// 单个浏览器每天可提交的台词条数上限（前端限流；灌水由数据库唯一索引兜底）
window.QE_DAILY_LIMIT = 300;


