// QuestEcho 官网 — 离线/加速用的 Service Worker
//
// 站点托管在云上。2026-10-31 起 Pages 侧已有 _headers（/assets/* 与 app.js 等
// 走长缓存、HTML 每次验鲜），SW 只缓存同源 immutable 资源（assets / 脚本 / 样式）。
// /api/、页面导航、/data/* 与根下三份清单一律不碰，交回浏览器原生 HTTP 缓存。
//
// ⚠️ 2026-11-05：页面导航原本也由 SW 接管，导致 iPhone Safari 整页打不开，
//    报「FetchEvent.respondWith received an error: Returned response is null.」
//    详见下方 fetch 处理器前的说明。修复后导航已完全交回浏览器原生网络栈。
//
// 更新办法：改 BUILD 号。号码一变，旧缓存会被清掉，下次访问拉新版本。
// （前端数据 URL 仍用 ?v=BUILD 拼，换数据仍要 bump；但缓存期限由 _headers 的
//  7 天窗口说了算，SW 不再把它们锁死在 Cache Storage 里。）

var BUILD = "20261129m";
var CACHE = "qe-static-" + BUILD;

// 曾经在 install 阶段预缓存 style/app/logo/bg（7 个文件）。删掉的原因：
//   · SW 在页面加载完之后才 install，这些请求与页面自己的请求**并行重复**，
//     首访等于把 CSS/JS/logo/背景各下载两遍（`cache:"reload"` 还强制绕过 HTTP 缓存）；
//   · 预缓存对"第二次访问秒开"没有额外贡献 —— 下面的 fetch 处理器本来就会把
//     所有同源静态资源写进同一个 CACHE。
// 现在只做激活，不再抢首屏带宽。
self.addEventListener("install", function (e) {
  e.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE && k.indexOf("qe-static-") === 0) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isStaticAsset(url) {
  // 数据文件（json / 预压缩的 .gz）也在其列：缓存优先走本地，
  // 配合地址上的 ?v=BUILD 换版本，旧副本随旧 CACHE 一起清理。
  return /\.(css|js|webp|png|jpg|jpeg|svg|ico|woff2?|json|gz)([?#].*)?$/i.test(url.pathname);
}

// ---- 2026-11-05 iOS Safari 修复：页面导航一律不交给 SW 接管 ----------------
//
// 现象：iPhone Safari 报「Safari can't open the page / FetchEvent.respondWith
//       received an error: Returned response is null.」，桌面浏览器一切正常。
// 原因：旧实现对页面导航也调用 respondWith，而两条分支会把 Promise resolve 成
//       非 Response 值：
//   · 404 分支 `hit || caches.match("./index.html") || res`：caches.match() 返回
//     的是 Promise（永远 truthy），`|| res` 根本不会执行；缓存里没首页时
//     resolve 成 undefined。
//   · 断网分支 `hit || caches.match("./index.html")`：iOS 会在一段时间不用后
//     清空 Cache Storage，两处都没命中同样 resolve 成 undefined。
//   respondWith 收到空值，WebKit 会让**整个导航**失败并弹上面那句错误；
//   Chrome 多数情况下回退到网络，所以只在 Safari / iOS 上暴露。
// 处理：导航请求直接 return（不调用 respondWith），交回浏览器原生网络栈。
//       官网是静态站，Pages 的 _headers 已给静态资源长缓存，为「发布空窗期
//       显示旧首页」这点离线能力牺牲 iOS 可访问性不划算。
//       静态资源仍走缓存，但每条失败路径都必须返回合法 Response。
self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 数据接口：一律走网络，绝不缓存（旧云接口 + 现在 dpdns 同域下的 /api 投票与投稿）
  if (url.pathname.indexOf("/.cloud/") === 0) return;
  if (url.pathname.indexOf("/api/") === 0) return;

  // 2026-11-08：Cache Storage 的「命中即返回」会盖掉 _headers 的缓存语义。
  // /data/* 设计为 7 天热修窗口，根下三份清单是 no-cache / 1 小时；一旦被存进
  // qe-static-<BUILD>，BUILD 不变就永不回源 —— 不换版号的热修数据和安装器清单
  // 会一直停在旧副本。交回浏览器原生 HTTP 缓存：同样命中本地、不损失回访速度。
  if (url.pathname.indexOf("/data/") === 0 ||
      url.pathname === "/installer.json" ||
      url.pathname === "/qe_installer.json" ||
      url.pathname === "/manifest.json") return;

  // 页面导航（含 308 / 404 等 HTML 响应）：不接管。
  // destination 是较新的字段，老 Safari 没有；mode === "navigate" 足够兜住。
  if (req.mode === "navigate" || req.destination === "document") return;

  // 其余非静态请求也不接管（/audio/*.ogg 等）。
  if (!isStaticAsset(url)) return;

  // 静态资源：缓存优先，没命中再下载并顺手存起来。
  // 缓存 API 抛错、网络断开、响应异常，一律落到 networkError()，
  // 保证 respondWith 拿到的永远是 Response，绝不 resolve 成 undefined。
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.status === 200 && res.type === "basic") {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { return c.put(req, copy); }).catch(function () {});
        }
        return res || networkError();
      }).catch(function () { return networkError(); });
    }).catch(function () { return networkError(); })
  );
});

// 缓存与网络双失败时的合法兜底：空 503、不写缓存。
// 让缺失的图标/数据文件退化成一次普通资源加载失败，而不是拖垮整个页面。
function networkError() {
  return new Response("", { status: 503, statusText: "Service Unavailable" });
}








