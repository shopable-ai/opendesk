# 提示词快捷栏 HTTP Demo 恢复基线

保存 2026-11-27 的两份 HTTP Demo 在桌面版设计调整前的源码和合成数据。2026-11-29 的复跑用独立进程读盘确认了最小页保存与刷新。完整页通过增删改、启停、排序、导入导出、双标签冲突、草稿恢复、展示更新和中英切换。那轮额外使用 390 CSS px 视口时，页脚的版本号将页面撑宽到 510 CSS px。此记录供定位原设计来源，桌面版后续验收以桌面视口为准。

- `minimal/serve.mjs`、`manager.html` 和 `fixture.json` 来自原始最小保存 Demo。启动后编辑的是当前运行副本中的合成文件。
- `management/serve.mjs` 和 `management/v13/` 来自完整管理 Demo。后端是 Node 合成库适配器，使用 v13 页面和库逻辑的快照，每次启动生成一份全新合成库。它的标签 ID 只用于区分草稿槽，OpenDesk 原生授权、应用签名和竖栏联动属于另行封存的集成候选。

## 从当前检出版本恢复并启动

从 OpenDesk 仓库根目录执行。使用 Node.js 24，复制到独立的运行目录后启动。下例启动完整管理页，把最后的 `management` 换成 `minimal` 即可运行最小页。

```sh
umask 077
mkdir -p .runtime/tests/prompt-manager-browser
run=$(mktemp -d "$PWD/.runtime/tests/prompt-manager-browser/restored.XXXXXXXX")
cp -R .archive/legacy/prompt-shortcuts-browser-demo-20261127/. "$run/"
node "$run/management/serve.mjs"
```

终端打印本次的 `http://127.0.0.1:<port>/manager`。两个 Demo 只使用合成数据，均绑定本机 IPv4 回环，退出按 Ctrl+C。

## 从历史提交恢复

后续版本的归档目录若有改动，在仓库根目录用承载本快照的 Git 提交导出到新的运行目录。导出操作独立于当前源码和 Git 暂存区。

```sh
umask 077
mkdir -p .runtime/tests/prompt-manager-browser
run=$(mktemp -d "$PWD/.runtime/tests/prompt-manager-browser/restored.XXXXXXXX")
archive=.archive/legacy/prompt-shortcuts-browser-demo-20261127
demo_commit=$(git log --diff-filter=A -1 --format=%H -- "$archive/README.md")
git archive "$demo_commit" "$archive" | tar -xf - -C "$run"
node "$run/.archive/legacy/prompt-shortcuts-browser-demo-20261127/management/serve.mjs"
```
