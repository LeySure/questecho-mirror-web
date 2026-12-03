# QuestEcho 官网应急镜像

QuestEcho 官网（questecho.pages.dev）的静态镜像，全部文件与 Cloudflare 无关，用于主站不可用时继续查看页面、下载安装包。

- 渲染入口（GitHub Pages）：https://leysure.github.io/questecho-mirror-web/
- 内容存档（GitCode）：https://gitcode.com/leysure/questecho-mirror

## 包含 / 不包含

包含：首页、台词库、插件下载页、全部静态资源、台词数据（data/）、索引 JSON。
不包含：音频（audio/、media/）与 Pages Functions 音频代理。镜像里的播放按钮指向主站链路，主站不可用时语音不可播，但安装包与文字内容不受影响。

## 更新方式

主站有改动后重新生成镜像并推送；GitHub 仓库由 GitCode 导入，更新时两边都要推。
