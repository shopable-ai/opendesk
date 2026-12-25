# 提示词快捷栏的 macOS Finder 独立包

Finder 方案把快捷栏脚本、兼容的 OpenDesk Runtime 和原生 UI host 装进同一个签名的「提示词快捷栏.app」。用户复制一次完整的应用包，即可从 Finder 双击启动。这个入口可作为需要独立桌面图标、固定 Runtime 版本时的备选。日常安装和更新沿用 OpenDesk「小应用」的版本化 ZIP。 [快捷栏安装说明](../INSTALL.zh-CN.md)

## 启动和数据

```text
提示词快捷栏.app/
└── Contents/
    ├── Info.plist                           macOS 应用标识和可执行入口
    ├── MacOS/opendesk                       同包 OpenDesk Runtime
    ├── Helpers/OpenDesk UI.app              原生窗口宿主
    └── Resources/AppMode/                   清单、app-mode.js 和界面资源
```

Finder 通过 Launch Services 运行包内的 `opendesk`。Runtime 在无参数启动时查找 `Contents/Resources/AppMode/opendesk.app.json`，在主进程加载清单指定的 `app-mode.js`，再按需启动同包 UI host 绘制窗口。独立版还校验应用身份、签名和随包脚本摘要。它使用随包 Runtime，启动无需调用主产品的 `OpenDesk.app`。独立包的 Runtime 版本随整包更新。 [启动合同](../../../docs/architecture/app-mode-desktop-launch.md#macos-released-app) · [构建脚本](../../../scripts/build_macos_app.sh) · [独立包身份校验](../../../cmd/opendesk/app_prompt_manager_darwin.go)

开发候选的 macOS Bundle ID 与快捷栏清单 ID 都是 `com.opendesk.prompt-shortcuts.dev`。Finder 版和菜单版共用这个 App Mode 单实例身份，以及当前用户的 `~/Library/Application Support/com.opendesk.prompt-shortcuts.dev/`。切换入口前从管理器正常退出当前实例，否则再次打开可能只是唤回原进程。更新前单独备份整个数据目录，保留词库、草稿和恢复记录。辅助功能授权按实际执行身份检查。 [数据目录与恢复](../INSTALL.zh-CN.md#已有提示词和草稿) · [macOS 签名与权限](../../../docs/development/macos-signing.md)

## Dock 手动显示候选｜1.1.0-dock.1

签名 Finder 包的外层应用作为 Dock 入口，内部 UI host 继续绘制浮栏。只有构建脚本确认的快捷栏独立包启用常规应用身份，其他 OpenDesk 小应用与内部 UI host 的策略沿用原值。原生重开回调通过 `finder-reopen` 路由到已有会话；冷启动默认显示手动栏。此候选的内置 Runtime 为 `2.21.0`。以下行为已通过定向模拟和构建检查，实际 Dock 点击与原生窗口验收仍待完成。 [本轮验证及待验清单](../../../docs/quality/prompt-shortcuts-dock-2026-12-15.md)

| 操作 | 预期行为 |
| --- | --- |
| 启动 Finder 独立包、再次点 Dock 图标 | 显示或保持同一个独立浮栏，使用现有词库和独立停靠位置。目标最小化、普通软件前台或缺少辅助功能权限时也可复制。 |
| 手动栏点词条 | 只复制完整正文。回到所需软件后由用户手动粘贴。 |
| 点「隐藏」 | 整栏隐藏、进程留驻。切换应用不自动显示，下次点 Dock 唤回。 |
| 点栏顶 OpenDesk 图标 | 打开原生管理器，保留未保存草稿。管理器底部的「恢复自动跟随」重新核对实时前台。 |
| 恢复自动跟随 | 仅在合格且可容纳整栏的目标前台显示；目标最小化或切到普通软件时收起。再次点 Dock 切回手动复制。 |

浮栏采用隐藏操作。标准最小化用于常规管理器窗口。Dock 请求若遇到先前的管理器打开或输入操作，会等其结算后执行，不中断在途输入的安全核对。OpenDesk 菜单入口仍按菜单自身的跟随行为运行；只有当前主实例是签名 Finder 独立包，才具备本节的 Dock 行为。跨入口切换仍须按上文正常退出原实例。

独立包将词库绑定到实际登录用户的 Application Support。单独改 `HOME` 或复制 `.app` 到临时目录不能证明词库隔离。原生验收应使用独立 macOS 测试账户或测试机，保留实际入口、PID、加载路径、剪贴板及测试草稿证据。

## 已保存的本机候选

- 2026-12-01 构建为 Apple Silicon `arm64`。快捷栏清单为 `0.2.7-dev`，Finder 的包版本和内置 Runtime 为 `2.3.2`。主程序构建元数据记录基线 `5fb3ec2d911acdaed86900a84359ea4ce572dc0f`，含未提交改动。签名为 `OpenDesk Local Development`。 [本机构建日志](../../../.runtime/build/system-install.2ooCLFNI/prompt-build.log)
- 当天试装时，在菜单版退出、OpenDesk 主程序停止的状态下，从 `/Applications/提示词快捷栏.app` 启动了独立版。核对了独立 Runtime、UI host 进程和实窗。快捷栏显示复制按钮，管理器完成加载。实际复制、窗口跟随和草稿写入未实测。从未安装 OpenDesk 的环境首次启动、升级和回退、公证与离线准入也待验证。
- 已将原签名 `.app` 整包压缩保存，约 35 MB。解压后严格验签通过，主程序、UI host、入口脚本和清单与原包逐字节一致。归档 ZIP 的 SHA-256 为 `e482b64ddb54d4cebb2d390555298c864551e6897401c5d7ea44c71d05419a90`。归档位于可清理的 `.runtime`，长期留存时将 ZIP 和校验文件一起复制到发布归档。 [Finder 整包 ZIP](../../../.runtime/packages/prompt-shortcuts-finder.PyiPdU6q/OpenDesk-Prompt-Shortcuts-Finder-0.2.7-dev-runtime-2.3.2-arm64.zip) · [SHA256SUMS](../../../.runtime/packages/prompt-shortcuts-finder.PyiPdU6q/SHA256SUMS)

## 重建、归档和验证

需要新的 Finder 候选时，使用仓库现有 macOS 签名配置，从仓库根目录执行以下命令。构建输出与主产品分开，签名后再复制或压缩完整 `.app`。 [开发签名配置](../../../docs/development/macos-signing.md)

```sh
DIST_DIR="$PWD/.runtime/build/prompt-shortcuts-finder" APP_MODE_PACKAGE="$PWD/apps/codex-prompt-shortcuts" ./scripts/build_macos_app.sh
```

归档可用 macOS 的 `ditto -c -k --sequesterRsrc --keepParent`，保留应用包及其资源。保存 ZIP 的 SHA-256、源码提交及改动状态、快捷栏与 Runtime 版本、架构和签名身份。恢复时核对 ZIP 摘要，解压后运行 `codesign --verify --deep --strict`。随后把完整的 `.app` 放入「应用程序」，从 Finder 双击启动。菜单导入 ZIP 仍由快捷栏的打包脚本另行生成。 [菜单包与试用包](../MAINTAINERS.zh-CN.md#打包与发行)

1. **基础验证。** 用干净的测试账户或 Mac，在 OpenDesk 主产品未安装时解包、验签、双击。记录实际 Runtime、UI host、加载路径和版本，以合成词库验证管理器和显式复制。重复双击要唤回同一实例，正常退出后要能重开。
2. **桌面集成。** 核对独立版实际使用的辅助功能权限。按现有基线验证前台跟随、窗口切换，以及对 Codex、Claude 桌面 Code、OpenCode 的草稿写入。核对草稿原文和零发送，保留关键实窗证据。 [产品需求](requirements.zh-CN.md)
3. **升级和发行。** 用合成词库与未保存草稿验证同身份整包升级、回退和恢复，记录首次启动及更换版本之后的权限状态。面向其他 Mac 发放前，另行验证 Developer ID 签名、公证、Gatekeeper 和离线准入。 [历史发行门槛](HISTORY.zh-CN.md#外置试用与独立发行方案)

## mac24dev 试装｜2026-12-01

验收目标是在第二台 Apple Silicon Mac 上，从「应用程序」独立启动同一签名候选，用合成提示词验证复制模式的完整操作，再验证具备辅助功能权限时的窗口跟随和草稿写入。远端 macOS 为 26.5.1。候选装在测试账户的 `~/Applications/提示词快捷栏.app`。该账户已有 OpenDesk 主产品，试装期间主产品未运行，快捷栏数据目录在首次启动前不存在。 [安装和验签记录](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/install.log)

| 场景 | 通过条件 | 本轮结果 |
| --- | --- | --- |
| 安装与启动 | 归档摘要和整包严格验签通过，运行的是安装目录下的内置 Runtime 及其 UI host，桌面出现快捷栏 | 通过。通过 Launch Services 从 SSH 发起，WindowServer 确认包内 UI host 有一个 60 × 136 点的可见快捷栏窗口，日志显示 `APP_TOOLBAR_COPY`。 [进程证据](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/bundle-live-receipt.txt) · [窗口记录](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/window-before-duplicate.json) |
| 已运行时再次打开 | 重复打开只有一个实例。隐藏快捷栏后再次打开，要恢复同一实例的界面 | 快捷栏已显示时重复打开，两进程的 PID 和启动时间保持一致。隐藏后重显待测，两次冷启动均记录 AppKit 重开回调注册失败。 [重复打开记录](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/duplicate-and-capture.txt) |
| 管理器和显式复制 | 点击栏顶图标，管理器完整渲染，默认与窄窗口下主要控件可见、文字无裁切。保存一条含中文、换行和 emoji 的合成提示词，回读词库后点击显式复制，剪贴板逐字节匹配，测试草稿未被写入 | 待真实桌面交互。远端测试探针未获辅助功能和屏幕录制权限，指定窗口抓图失败。 [权限结果](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/aqua-probe.txt) |
| 退出后重开 | 从管理器退出，内置 Runtime 与 UI host 均结束。再次打开出现新进程和快捷栏，并读回已保存的合成词 | 进程生命周期通过。向本轮 Runtime 发送 `SIGTERM` 后，两进程均退出，从 Aqua 会话重新打开生成新进程和可见窗口。管理器内退出和词库重读待测。 [退出重开记录](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/lifecycle.txt) |
| 窗口跟随与草稿写入 | 使用具备辅助功能权限的实际执行身份。切换两个隔离测试窗口，快捷栏跟随正确窗口。点击后活动草稿文字完全匹配，另一窗口草稿不变，发送数为零 | 待具备权限的隔离桌面场景。 [产品需求](requirements.zh-CN.md) |

该候选通过 SSH 传输与解包后无下载隔离属性。macOS 预发行检查返回 `Notary Ticket Missing`，当前签名用于本地开发试装。首次 Finder 双击的现场操作、界面截图、从未安装 OpenDesk 的机器，以及有下载隔离属性的 Developer ID 公证包仍待验证。 [分发检查](../../../.runtime/tests/prompt-shortcuts-automation/mac24dev-finder.ASmbj89q/distribution-assessment.txt)

## 和浏览器安装方式的关系

- **Chrome 扩展和原生 App。** Chrome 负责安装和更新扩展。配套 App 可以安装本机程序并注册 Native Messaging host，Chrome 按 host 清单启动独立进程，同扩展通过标准输入和输出通信。macOS 上第三方程序可以引导安装来自 Chrome Web Store 的扩展，用户仍须在 Chrome 确认启用。对 OpenDesk Browser，可借鉴的是「原生 App 管本机组件，Chrome 管扩展」的分工。 [Chrome 扩展安装方式](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions) · [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) · [OpenDesk Browser 安装拓扑](../../../docs/integrations/browser/native-connection-topology-r6.zh-CN.md)
- **Chrome 的网页应用。** Chrome 的「将网页安装为应用」会提供独立的应用入口，由 Chrome 打开网站。看到应用图标和独立窗口时，也可能遇到的是这种形式。 [Chrome 网页应用](https://support.google.com/chrome/answer/9658361)
- **Safari 网页扩展。** macOS 支持由容器 `.app` 携带 Safari 网页扩展，再在 Safari 启用。它在「一个应用包携带扩展」这一点上与 Finder 方案更相近。 [Apple 的 Safari 网页扩展文档](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)
