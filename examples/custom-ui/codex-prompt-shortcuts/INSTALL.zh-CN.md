# 在 OpenDesk 中使用提示词快捷栏

在 macOS 打开「应用程序」里的 OpenDesk。从菜单栏的 OpenDesk 图标选「菜单配置 → 添加本地入口…」，填入快捷栏 ZIP 的完整路径或 HTTPS 链接。核对应用名、版本和来源，再点「安装应用」。安装时不会运行快捷栏。

将 Codex、Claude 桌面 Code 工作区或 OpenCode 的窗口置于前台，再点 **OpenDesk 图标 → 提示词快捷栏**。获得辅助功能授权后，竖栏随当前目标窗口定位。先聚焦输入框，再点提示词按钮，正文会留在草稿中。点栏顶的 OpenDesk 图标可打开「提示词管理」，查看自动化授权或显式复制。每个应用的拖动偏移独立保存。首次建库会显示「总结」「润色」「下一步」三条可编辑的示例。

重复点选或关闭竖栏后再点选可唤回原栏。重开 OpenDesk 后，小应用会等到点选才启动。菜单运行已安装的本地副本。

维护入口在「菜单配置 → 管理本地应用 → 提示词快捷栏」。检查更新后需要确认，发现坏包会保留现有版本，有上一版时可以回退。移除菜单入口会移除该入口及其安装记录，保留提示词和草稿。当前包的数据目录为 `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/`，不会自动导入旧版的库。

提示词快捷栏的应用主体是一个外置目录：`opendesk.app.json` 声明应用身份、版本和入口 `app-mode.js`，其他 JavaScript 和 `assets/` 提供业务逻辑和界面。用已有的 OpenDesk Runtime 加载这个目录即可，无需源码仓库、Go 工具链或原生 `.app`。第三方可以按[通用 Script App 指南](../../../docs/api/script-app-packaging.md)编写同类应用。

## 开发和试用新设置：直接运行脚本包

把脚本包目录放到工作目录，从其上一级运行以下命令。这里假设 `opendesk` 已在 `PATH` 上，且 Runtime 提供本包需要的能力。

```bash
opendesk -app ./codex-prompt-shortcuts -console-mode script
```

从竖栏进入管理器后可以新建并保存提示词，或用「复制所选正文」手动粘贴。默认没有独立菜单栏图标。直接运行脚本包时，重复执行同一启动命令可以唤回竖栏。打包者也可以[启用独立菜单栏图标](README.zh-CN.md)。更新前可在管理窗口中点「退出提示词快捷栏」。

包格式可以与平台外壳分开。当前快捷栏入口仍使用 macOS 的数据目录和辅助功能设置，并依赖可信 UI 窗口及退出草稿保护（`guardQuit`）。它在 Windows、Linux 上还没有运行验证；清单里有 Windows 图标不代表功能已可用。

本机试用时，在可访问此工作区的隔离 macOS 帐号中，从仓库根目录运行：

```bash
cd /Users/shopme/Documents/workspace/opendesk
./.runtime/tests/prompt-shortcuts-release/20261128-dev-candidate/dist/opendesk -app ./examples/custom-ui/codex-prompt-shortcuts -console-mode script
```

这条命令复用本机已构建的 arm64 Runtime 和配套 UI host；候选目录中的 `dist/opendesk` 链接到 Finder 验证包内的 Runtime，但运行的是工作区脚本。脚本或资源变更后，退出再重跑即可。现有 `./dist/opendesk` 和已安装的 `/Applications/OpenDesk.app` 之前查明缺少 `guardQuit`；不能仅凭版本号替换候选 Runtime。当前已通过包结构校验，尚未在隔离桌面实测启动。

## 手动解压的开发副本：更新、回退与卸载

本节仅适用于直接用 `-app` 启动、未注册到 OpenDesk 菜单的开发副本。

- **更新：**保存并退出。备份整个数据目录，再换成应用标识相同的新版本脚本包，打开后核对提示词和草稿。macOS 开发版数据在 `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/`。界面里的「检查更新」是开发联调的展示配置检查，不会升级脚本包。
- **回退：**保留升级前的包和数据备份。如果旧版与新版数据的兼容性尚未确认，用升级前的副本试旧版，并另存新版本新增的条目和草稿。
- **卸载：**退出后删除单独复制或解压的脚本包目录。保留数据目录可供重装使用，OpenDesk Runtime 与旧版快捷栏均不受影响。开发版不会自动导入旧菜单版或旧 ZIP 的库。

## 可选：macOS Finder 验证包

`OpenDesk Prompt Shortcuts Dev.app` 位于 `.runtime/tests/prompt-shortcuts-release/20261128-dev-candidate/dist/`。它是本地签名的 Finder 启动验证产物，封装一个脚本快照及配套 Runtime，和源码入口共用开发身份及数据目录。切换入口前先退出已有实例；若曾复制 `.app` 到「应用程序」，卸载时只需移走这份复制件并保留数据。之前规划的签名、公证 DMG 属于 macOS 桌面交付方案，尚未验收。

## 旧试用 ZIP：管理和显式复制

用 Finder 解压 `OpenDesk-Prompt-Shortcuts.zip`。在终端进入解压出来的 `OpenDesk-Prompt-Shortcuts` 目录，运行：

```bash
OPENDESK_CODEX_SHORTCUTS_MODE=copy /bin/bash ./launch.sh
```

此 ZIP 借用 `/Applications/OpenDesk.app/Contents/MacOS/opendesk`。如果已安装的 Runtime 兼容，不需要编译、重装或重启主 OpenDesk。这一版可试用管理和显式复制：新建一条合成提示词，保存后选中它，点「复制所选正文」，再手动粘贴到未发送的本地文本中。不要开启旧的窗口跟随或测试自动输入。试用完成后从管理器退出。

替换或删除解压目录不影响 `~/Library/Application Support/OpenDesk/codex-prompt-shortcuts/` 下的库和草稿。更换 ZIP 前先退出，备份整个数据目录。仅修改 ZIP 内的脚本或资源时，重新打 ZIP 即可。
# PLACEHOLDER
