# 安装、试用与数据恢复

## 从 OpenDesk 菜单安装

### macOS

使用支持小应用安装和快捷栏 App Mode 的 macOS OpenDesk。即使版本号相同，也要核对安装入口和实际启动身份。兼容性及历史加载记录可在源码目录的 VERSIONS.zh-CN.md 查阅。

1. 打开 Finder「应用程序」里的 OpenDesk。从菜单栏的 OpenDesk 图标选择「小应用 → 安装小应用…」，输入版本化的 `OpenDesk-Prompt-Shortcuts-<版本>.zip` 本地绝对路径或 ZIP 的 HTTPS 链接。若收到回环 HTTP 下载地址，先在同一台 Mac 下载，再提交本地文件路径。
2. 核对预览中的名称、版本和来源，再选择「安装应用」。安装会登记入口。需要运行时，从「录制自动化」下方的「提示词快捷栏」打开。菜单读取安装副本，源 ZIP 可另存。若一级菜单未显示，从「管理小应用…」打开或固定到菜单。重复打开会唤回同一实例。OpenDesk 2.14.1 起，从菜单退出 OpenDesk 会关闭它启动的快捷栏。再次使用时，从菜单显式打开快捷栏。
3. macOS 允许辅助功能访问后，快捷栏会自动跟随受支持的前台窗口。在 Codex、Claude 桌面 Code 工作区或 OpenCode 聚焦草稿输入框，结束输入法组合，再点快捷词。若系统要求授权，点栏顶的 OpenDesk 图标，在「提示词管理 → 设置」查看授权步骤。填写和复制的实际行为随已装版本而定，可核对版本记录和当前产品要求。 [版本记录](VERSIONS.zh-CN.md) · [当前产品要求](docs/requirements.zh-CN.md#本期核心功能)
4. 在 macOS WorkBuddy 的「助理 BETA」或「新建任务」中，单击草稿输入框，将光标放在要插入的位置或选中文字，再点浮栏词条。满足填写条件时，快捷栏粘贴一次并核对草稿。草稿失焦或暂时无法识别时，仍可点词条。看到「已复制，可手动粘贴」后，可在所需输入框按 ⌘V。拖动浮栏顶部可为 WorkBuddy 单独保存相对位置。 [版本记录](VERSIONS.zh-CN.md#108--2026-12-07)
5. 保存工作，再从管理器正常退出原实例。从「小应用 → 安装小应用…」选择新 ZIP，核对后用「替换小应用」安装。重新从平时的菜单入口打开，核对实际加载身份，并操作一次新版变化。包校验失败会保留已安装版本。可从管理列表取消固定或移除小应用，数据目录会保留。需要恢复以前的版本时，先保存并退出实例，备份数据，再使用之前留存的兼容 ZIP 走替换流程。 [升级生效核对](docs/continuous-write-release.zh-CN.md#先证明实际加载了哪个版本)

### Windows

Windows 纳入快捷栏的产品验收范围。可信窗口及其他兼容性工作见[平台实现及缺口](docs/continuous-write-design.zh-CN.md#平台实现及缺口)。兼容候选可用后按真实桌面流程验证。 [Windows 验收](docs/continuous-write-release.zh-CN.md#windows-验收)

## 在仓库中开发

使用 2.6.0 或更新版本的 macOS Runtime 及配套 UI host。更早的 Runtime 可继续使用已核验兼容的历史快捷栏 ZIP。以下命令从仓库根目录执行，应用直接加载工作区目录。

~~~sh
./dist/development/opendesk -app ./apps/codex-prompt-shortcuts -console-mode script
~~~

从同一入口和桌面会话检查权限时，可运行 `./dist/development/opendesk permissions status --json --feature ui-automation`。只测管理和复制可使用界面状态。跟随、输入和截图按发布验收步骤预检。修改脚本或资源后，从管理器正常退出本次实例，再重跑启动命令。菜单安装、更新与 Finder 的正式验收各用对应入口，并核对加载路径、版本和 PID。独立 Finder 开发验证包与源码入口共用开发身份和库，切换前先退出已运行副本。 [无输入预检](docs/continuous-write-release.zh-CN.md#平台入口与无输入预检)

在 macOS 上从源码仓库之外开发时，在脚本包的上一级目录运行 `opendesk -app ./codex-prompt-shortcuts -console-mode script`。

## 已有提示词和草稿

| 运行入口 | macOS 默认数据目录 |
| --- | --- |
| 开发版菜单安装、仓库 App Mode、同开发身份的 Finder 副本 | `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/` |
| 旧 `main.js` CLI 与解压试用 ZIP | `~/Library/Application Support/OpenDesk/codex-prompt-shortcuts/` |

备份整个目录，包含 `library.json`、`draft-recovery/` 和已有恢复记录。回退到兼容性未经确认的旧版时，先用升级前备份的副本验证。保全新版新增的记录和草稿。移除副本可在退出之后删除已复制的程序或脚本目录，并保留数据目录。

App Mode 有独立库，切换时可在旧管理器导出正式 v2 备份，再到新管理器预览并导入。导入追加已保存的词条，尚未保存的草稿留在原目录或备份中。应用不会自动将旧库并入开发版。

若库只留在旧仓库的 `.runtime/examples/custom-ui/codex-prompt-shortcuts/`，先完整备份数据并退出占用该库的进程。由该仓库的旧 CLI 发现并处理单一来源；持久库已有资料、草稿或多个来源时会停止。两边都要保留。若只取已存词条，可复制旧 `library.json` 到空的隔离目录，在旧 CLI 启动前以绝对路径设置 `OPENDESK_SHORTCUTS_LIBRARY_DIR`，导出备份后用目标库预览并导入。库核对提示出现时，先核对磁盘版本。

## 旧试用 ZIP

不带版本号的 `OpenDesk-Prompt-Shortcuts.zip` 是共享 macOS Runtime 的独立脚本试用包。用 Finder 解压，在解压后的 `OpenDesk-Prompt-Shortcuts` 目录运行以下命令体验管理与显式复制。

~~~sh
OPENDESK_CODEX_SHORTCUTS_MODE=copy /bin/bash ./launch.sh
~~~

默认使用 `/Applications/OpenDesk.app/Contents/MacOS/opendesk`。维护者可通过绝对路径指定兼容的 `OPENDESK_PROMPT_SHORTCUTS_RUNTIME` 与隔离的 `OPENDESK_SHORTCUTS_LIBRARY_DIR`。并行测试分别使用自己的解压目录、库及合成数据。试用完成后从管理器退出。要换 ZIP，先退出并备份旧库，再更换解压目录。
