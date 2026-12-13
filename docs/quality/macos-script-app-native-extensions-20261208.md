# macOS 小应用私有 Native Extensions 交接

## 2.18.1 授权后的原生结果窗

2026-12-08，Mac96，macOS 26.5.1 arm64。系统 2.18.0 的原菜单 3.0.0 允许后确有两个扩展回包，但脚本随即退出，用户看不到结果。本次基线执行为 `app-20261208-150630-173000`。2.18.1 安装后，Native Probe 用 AppKit 窗口显示实时状态、实际扩展返回的 `Hello NativeProbe`、应用版本和扩展身份。点击「再次运行」会发起新的扩展调用，在同一窗口更新计数和结果。关闭窗口会结束该次执行。系统菜单授权取消后会提示如何重新打开。

证据目录为 `.runtime/tests/macos-native-probe-visible/`。表内 `R` 代表 `/Users/shopme/Documents/workspace/opendesk`，`L` 代表 `/Users/shopme/.opendesk/apps/com.opendesk.desktop/linked-apps`。正式产品和安装构建的 Runtime SHA-256 一致，arm64，Bundle ID 为 `com.opendesk.cli`，系统主程序 PID 7854、UI host 7881。开发与 Finder 的 AppMode 使用它们各自的 UI host，Finder 不借用系统 bundle。OpenDesk、UI host 和独立 bundle 使用 OpenDesk Local Development，随包 Go 扩展保留 ad-hoc 签名。系统和两个 Finder bundle 均通过严格深度签名验证。安装版 SDK 实跑 `app build` 生成了未签名的 staging 包。[版本、SDK、签名](../../.runtime/tests/macos-native-probe-visible/system/final-bundles-and-sdk.txt) · [安装回执](../../.runtime/tests/macos-native-probe-visible/system/final-install.log) · [SDK 构建回执](../../.runtime/tests/macos-native-probe-visible/system/installed-sdk-builder.json)

| 入口 | 实际包根 | App 版本 · 执行 ID | 实窗与回执 |
| --- | --- | --- | --- |
| 开发直跑，Runtime PID 18595 | `R/.runtime/examples/macos-native-probe/darwin-arm64-visible-r2/v1` | 4.0.0 · `app-20261208-153046-084000` | [第二次成功](../../.runtime/tests/macos-native-probe-visible/development-final/result-2.png) · [回包](../../.runtime/tests/macos-native-probe-visible/development-final/native-probe-result-2.json) · [扩展进程](../../.runtime/tests/macos-native-probe-visible/development-final/process.ndjson) |
| 日常系统菜单，系统 bundle 的 linked-app helper | `L/app-RQVY3Q3VXLWRVYYQQGYTWUOZTJ` | 4.2.0 · `app-20261208-152724-505000` | [第二次成功](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-result-2.png) · [回包](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-artifacts/native-probe-result-2.json) · [Runtime 事件](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-artifacts/events.ndjson) |
| 搬移后 Finder 双击，Runtime PID 16871 | `/private/tmp/opendesk-native-finder.FSeppK/Native Probe.app/Contents/Resources/AppMode` | 4.0.0 · `app-20261208-153032-489000` | [第二次成功](../../.runtime/tests/macos-native-probe-visible/finder-final/result-2.png) · [回包](../../.runtime/tests/macos-native-probe-visible/finder-final/artifacts/native-probe-result-2.json) · [扩展进程](../../.runtime/tests/macos-native-probe-visible/finder-final/process.ndjson) |
| 无 witness 的发行版 Finder 双击，Runtime PID 25079 | `/private/tmp/opendesk-native-finder.6jr0vN/Native Probe.app/Contents/Resources/AppMode` | 4.2.0 · `app-20261208-153715-499000` | [第二次成功](../../.runtime/tests/macos-native-probe-visible/finder-release/result-2.png) · [回包](../../.runtime/tests/macos-native-probe-visible/finder-release/artifacts/native-probe-result-2.json) · [运行路径](../../.runtime/tests/macos-native-probe-visible/finder-release/owners.txt) |

### 菜单授权、升级与关闭

首次安装和两类升级使用同一个专用验收 ID `com.opendesk.example.macos-native-probe-qa-final`，均由系统「小应用 → 安装小应用」操作。三次授权窗均保存了版本、声明范围和指纹。取消后启动记录和扩展进程记录各新增零条。允许后同窗两轮，4.2.0 每轮有两个回包。关闭后 helper 与 UI host 退出。4.2.0 从菜单重新允许时得到独立执行 `app-20261208-152622-751000`，窗口计数从 1 开始。

| 菜单步骤 | 当时的安装包根 | 执行 ID | 证据 |
| --- | --- | --- | --- |
| 首装 4.0.0，移走源 ZIP 和暂存目录后打开 | `L/app-FOKXZSKAXZEK3YJREHKNXNL72E` | `app-20261208-152537-907000` | [安装](../../.runtime/tests/macos-native-probe-visible/qa-v1/installed.png) · [授权](../../.runtime/tests/macos-native-probe-visible/qa-v1/allow-consent.png) · [取消零启动](../../.runtime/tests/macos-native-probe-visible/qa-v1/cancel-result.txt) · [两次扩展进程](../../.runtime/tests/macos-native-probe-visible/qa-v1/allow-process.ndjson) |
| 替换为 4.1.0，同一扩展 ID 的版本和指纹变化 | `L/app-QMGMTTHHYXWFDKN24P45EFY72W` | `app-20261208-152605-595000` | [替换](../../.runtime/tests/macos-native-probe-visible/qa-v2/review.png) · [授权](../../.runtime/tests/macos-native-probe-visible/qa-v2/allow-consent.png) · [取消零启动](../../.runtime/tests/macos-native-probe-visible/qa-v2/cancel-result.txt) · [两次扩展进程](../../.runtime/tests/macos-native-probe-visible/qa-v2/allow-process.ndjson) |
| 替换为 4.2.0，保留首项指纹并新增第二项扩展 | `L/app-5GWXKHOGRQUC5MM5BCUJHWYB4A` | `app-20261208-152616-725000` | [替换](../../.runtime/tests/macos-native-probe-visible/qa-v3/review.png) · [完整授权范围下半屏](../../.runtime/tests/macos-native-probe-visible/qa-v3/allow-consent-bottom.png) · [取消提示](../../.runtime/tests/macos-native-probe-visible/qa-v3/cancel-notice.png) · [取消零启动](../../.runtime/tests/macos-native-probe-visible/qa-v3/cancel-result.txt) · [四次扩展进程](../../.runtime/tests/macos-native-probe-visible/qa-v3/allow-process.ndjson) |

日常条目随后通过「替换小应用」安装无 witness 的 4.2.0。移走原 ZIP 和暂存目录后，菜单仍从上述受管安装路径运行。[可安装 ZIP](../../.runtime/tests/macos-native-probe-visible/release-menu/removed-origins/v3.zip) · [迁移原包记录](../../.runtime/tests/macos-native-probe-visible/release-menu/origin-after-move.txt)

### 包内来源、回归与复跑

- 三入口的成功回执均为 `app_private`，清单钉住的 SHA-256 与包内文件一致。开发与 Finder 4.0.0 的运行副本 SHA-256 为 `81ba34c5ec05f3e3847066d1eb55c340123dff70167eaffaeced23bae381f160`，允许与再次运行各有独立 PID。菜单 4.2.0 验收副本记录了同样的双轮临时进程路径与 SHA-256。日常 4.2.0 与无 witness Finder 4.2.0 的入口、清单和扩展字节全部一致，日常运行保存了实际绑定和调用事件。[开发包哈希](../../.runtime/tests/macos-native-probe-visible/development-final/verified-package-sha256.txt) · [日常菜单包哈希](../../.runtime/tests/macos-native-probe-visible/release-menu/verified-package-sha256.txt) · [Finder 包哈希](../../.runtime/tests/macos-native-probe-visible/finder-final/verified-package-sha256.txt)
- 以三秒延迟夹具拍到运行中及按钮禁用，再用同一窗口核对成功结果。另一个独立夹具在第三次调用退出异常，UI 显示原因和重试入口，第四次恢复并获得真实回包，关闭后进程退出。[运行中](../../.runtime/tests/macos-native-probe-visible/development-delay/loading.png) · [失败](../../.runtime/tests/macos-native-probe-visible/development-r2/failure-3.png) · [恢复](../../.runtime/tests/macos-native-probe-visible/development-r2/result-4.png)
- 最终构建通过 25 项当前 Runtime 回归和旧 2.16.0 的 4 项兼容检查。覆盖同 ID 不同指纹的隔离、普通脚本和无声明旧 App、同名 Runtime 对照可调用、拒绝和坏包零进程。产品、打包、管理入口与扩展 Go 测试通过。在仓库根实跑 staging 校验、开发两条 Runtime 命令、构建与安装，Finder 使用文档中的 `ditto` 和 `open -R` 后双击。[CLI 汇总](../../.runtime/tests/macos-native-probe-visible/final-cli-matrix.log) · [29 项逐条结果](../../.runtime/tests/macos-app-private/matrix-2lgeiang/results.json) · [Demo README](../../examples/app-mode/macos-native-probe/README.md)
- API 文档契约、JavaScript 语法和 Git 空白检查通过。仓库级测试目录审计仍报告基线已有的目录和分类问题。归一化路径和总数后，91 条诊断与基线一致。[基线审计](../../.runtime/tests/macos-native-probe/baseline-test-architecture.log) · [本轮审计](../../.runtime/tests/macos-native-probe-visible/final-test-architecture.log)

原系统 2.18.0 的回退副本在 `.runtime/install/macos/upgrade.nmutO5/`，最近一次安装所保留的 2.18.1 在 `.runtime/install/macos/upgrade.IbF1V4/`。原提示词快捷栏 1.0.12 从新系统菜单恢复运行。共享 `master` 的 HEAD 和本地 `origin/master` 均为 `4246c2baa7074293a1377e177891e579e4f5080c`，本轮交付保留在工作区。未新建分支、提交或推送。

验收结束后，用真实「管理小应用」移除本轮两个专用验收条目，已先备份当时仍存在的安装包。日常 Native Probe 4.2.0 和提示词快捷栏 1.0.12 的登记核对一致，原快捷栏进程仍在运行。[清理前登记](../../.runtime/tests/macos-native-probe-visible/cleanup/entries-before.json) · [清理后登记](../../.runtime/tests/macos-native-probe-visible/cleanup/entries-after.json) · [清理后进程](../../.runtime/tests/macos-native-probe-visible/cleanup/product-processes-after.txt)

### 独立反方验收

独立复核得分 **96/100**。复核者核对了原生实窗、AX 控件、各轮回执、签名、实际进程和包内文件哈希。无 witness 的 4.2.0 Finder 补证加入后维持原分。[独立评分原文](../../.runtime/tests/macos-native-probe-visible/independent-score.md)

| 评分项 | 得分 | 核对证据与扣分 |
| --- | --- | --- |
| 可见运行与交互 | 39/40 | 原生实窗显示运行中、成功、失败和恢复。授权结束瞬间的前台层序及遮挡情况缺少完整记录。 |
| 真实系统菜单安装、授权、升级 | 25/25 | 首装、指纹变更和新增扩展各有真实菜单复核、授权窗和同次运行证据。 |
| 包内来源及三入口复跑 | 18/20 | 三条入口的回执与包内指纹一致，专用菜单副本保存了进程记录。日常 4.2.0 的扩展子进程 PID 和临时启动路径未直接采集。 |
| 失败与隔离 | 10/10 | 错误可见且可重试，当前和旧版回归共 29 项通过。 |
| 文档可复跑 | 4/5 | 缺少按最终文档逐条复跑的完整命令记录。质量文档在评分后补入三入口证据，保留原分。 |

所有硬门槛通过。

- 允许系统菜单授权后出现可交互结果窗，窗口显示真实回包和「再次运行」。[日常菜单实窗](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-result-1.png)
- 再次运行使用同一窗口，收到独立请求和新的回执。[再次运行回执](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-artifacts/native-probe-result-2.json) · [调用事件](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-artifacts/events.ndjson)
- 取消启动的 entry 与扩展进程计数均为零。[首装取消](../../.runtime/tests/macos-native-probe-visible/qa-v1/cancel-result.txt)
- 变更指纹及新增扩展两类升级均经真实系统安装和授权，分别复核取消与允许。[4.1.0 授权](../../.runtime/tests/macos-native-probe-visible/qa-v2/allow-consent.png) · [4.2.0 授权](../../.runtime/tests/macos-native-probe-visible/qa-v3/allow-consent-bottom.png)
- 开发、日常系统菜单和搬移后的 Finder 均在真实窗口显示本次回包。[开发](../../.runtime/tests/macos-native-probe-visible/development-final/result-1.png) · [系统菜单](../../.runtime/tests/macos-native-probe-visible/release-menu/plain-result-1.png) · [Finder](../../.runtime/tests/macos-native-probe-visible/finder-release/result-1.png)

发布资格保留四项待验。Developer ID Application 签名，Apple 公证与 stapling，从实际发布渠道下载后的 Gatekeeper，以及无预装 OpenDesk 的同架构 Mac。

## 上一轮系统安装与实窗复核（2.18.0）

2026-12-08，Mac96，macOS 26.5.1 arm64。OpenDesk 从系统安装的 2.16.0 升级到 2.18.0。本轮源码、生成清单、离线夹具和复跑命令见 [Demo README](../../examples/app-mode/macos-native-probe/README.md)。旧隔离产品的证据保存在文末。

### 系统产品与回退

- 使用仓库 `scripts/build_macos_app.sh`、Go 1.26.4、Xcode 26.6 和 macOS SDK 26.5 构建完整 arm64 产品。Bundle ID 为 `com.opendesk.cli`，内置 App Mode ID 为 `com.opendesk.desktop`。Bundle、Runtime 和内置 App Mode 版本均为 2.18.0。Runtime、链接应用 helper、UI host 和 App Builder 模板均已核对，见 `product-provenance.txt` 和 `installed-go-provenance.txt`。
- 从旧版菜单正常退出。旧主程序、两个 UI host 和托管快捷栏退出后，仓库安装器安装到 `/Applications/OpenDesk.app` 并更新了该用户的受管 CLI。旧 App 和原 CLI 可从 `.runtime/install/macos/upgrade.WdfzZS/` 恢复。菜单配置、既有小应用登记和快捷栏库已对比。新增 Demo 后再次核对原快捷栏登记和库，随后从新系统菜单重开既有 1.0.12，PID 37191，仍使用原安装目录。应用列表现有 Native Probe 3.0.0。
- 从 `open /Applications/OpenDesk.app` 重开后，系统主程序 PID 34791，实际路径为 `/Applications/OpenDesk.app/Contents/MacOS/opendesk`。UI host PID 34797，实际路径为 `/Applications/OpenDesk.app/Contents/Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host`。安装版 Runtime SHA-256 为 `b091c3253559f0a8bbbdab953f71e89d6d654555c9d6e603a9e729465af4ccf8`，与构建产物一致。
- 系统产品及源码树外 Finder bundle 均通过开发签名和 `codesign --verify --deep --strict`。Finder bundle ID 为 `com.opendesk.example.macos-native-probe.standalone`，包内 Go 宿主使用 Go 生成的 ad-hoc 签名，外层和 Runtime 使用 OpenDesk Local Development。用新安装版的 SDK 实际执行 `app build`，生成含一致私有扩展内容的未签名 staging 包，回执在 `installed-sdk-builder.json`。Finder 验收用源码构建脚本生成的开发签名 bundle。

本段提到的日志和截图均在 `.runtime/tests/macos-native-probe-system/`。Git 的 `master`、`origin/master` 和远端 `refs/heads/master` 均核对为 `4246c2baa7074293a1377e177891e579e4f5080c`。工作区交付，未提交或推送。未提交范围包括 Demo、回归、文档，以及接手时已有的 Runtime 私有扩展、链接应用、打包签名和 2.18.0 版本变更。提示词快捷栏源码及其测试已有改动，属于并行工作。

### 三条入口及包内证据

下表中的 `R` 是 `/Users/shopme/Documents/workspace/opendesk`，`L` 是 `/Users/shopme/.opendesk/apps/com.opendesk.desktop/linked-apps`。菜单版本由系统 Bundle 下的 `Contents/Helpers/opendesk-linked-app` 启动。开发 Runtime 位于 `R/.runtime/tests/macos-native-probe-system/product/OpenDesk.app/Contents/MacOS/opendesk`。Finder 的实际 Runtime 是 `/private/tmp/opendesk-native-finder.Oa6k6w/Native Probe.app/Contents/MacOS/opendesk`。

| 入口 | 实际包根 | Runtime PID · 执行 ID | 结果 |
| --- | --- | --- | --- |
| 开发 1.0.0 | `R/.runtime/examples/macos-native-probe/darwin-arm64-demo/v1` | 13191 · `app-20261208-134647-781000` | 1 次回包 |
| 菜单 1.0.0 | `L/app-XLWJZLO257MBGVXRBW7CIBMY5C` | 36065 · `app-20261208-135632-420000` | 取消 0 次启动，允许后 1 次回包 |
| 菜单 2.0.0 | `L/app-6HH76KMZMDPI7L5XPSK4SLCDTK` | 36446 · `app-20261208-135742-695000` | 取消 0 次启动，允许后 1 次回包 |
| 菜单 3.0.0 | `L/app-TIEHHKHZZE37R44DBNQ4JEG3FQ` | 36767 · `app-20261208-135827-691000` | 取消 0 次启动，允许后 2 次回包 |
| Finder 1.0.0 | `/private/tmp/opendesk-native-finder.Oa6k6w/Native Probe.app/Contents/Resources/AppMode` | 14736 · `app-20261208-134820-063000` | Finder 双击并允许后 1 次回包 |

三条入口的所有扩展调用均来自 `app_private`，`message` 均为 `Hello NativeProbe`。每次运行以同一 execution 的回包 JSON、事件和进程 witness 核对包根、入口、PID、扩展 ID 及 SHA-256。下表的可执行文件 SHA-256 同时匹配包内原件和运行中的已校验副本。调用结束后临时副本被清理。

| 扩展 | `extension.json` SHA-256 | 可执行文件 SHA-256 |
| --- | --- | --- |
| 1.0.0 的 go-basic 0.1.0 | `3e2a8ea0efb1ddcaa914f2127b8094bd92a5b6bad5d1944b59daf7f46270d7d7` | `62e4e70d2ba84df7b35ffc94b89b0bdb369ee62432ff042cea07aa42fbd4e31b` |
| 2.0.0 和 3.0.0 的 go-basic 0.2.0 | `c84534514b5a7cc9dbb0382a5a568319ce3e1c29a8891062ad7efcfb02ac633d` | `0f5ee40a9fc396dead6f34aa8d9239670bc4ad94632aae17622adb3937e5ca4b` |
| 3.0.0 新增的 go-basic-extra 0.1.0 | `8abafd8377d2dcf143abdd5fc0cf35f05859981a5b5ccd82b064e2158e406fdb` | `179ed0d7c3157249a1b76349a819ac193a4c890031573636377a4e19059c8904` |

`live-results.json` 记录各次实际启动路径和包文件哈希。分目录 `development/`、`menu-v1/`、`menu-v2/`、`menu-v3/` 和 `finder/` 内保留 `package-sha256.txt`、`process.ndjson`、`native-probe-result.json` 与 `events.ndjson`。

系统版通过真实「小应用 → 安装小应用」用本地绝对路径导入 v1，核对版本并安装。移动 v1 开发目录和原 ZIP 后，从菜单显示为 `OpenDesk N…` 的入口打开。v2、v3 通过「替换小应用」升级，各用新目录重新执行取消和允许。三次取消前后的 entry 和 Go 初始化 witness 快照一致，授权子 Runtime 已退出。每一版随后的允许运行写入了对应 witness。v1 和 v2 曾在升级后被清理，升级前已归档。v1 源目录和 ZIP 在整个菜单验收后归位。

真实 UI 证据为 `apps-v0-menu.json`、`v1-launch-menu.json`、`v*-review.png`、`v*-installed.png`、`v*-cancel-consent.png`、`v*-allow-consent.png`、`v3-consent-fingerprints.png`、`finder-selection.png` 和 `finder-consent.png`。实窗确认安装与替换按钮、版本和授权对话框。长指纹可滚动，截图保存了 v3 两项摘要。中文菜单下的原生代码授权界面显示英文，取消后产品显示通用启动失败提示，关闭即可再打开。

### 回归与尚待验证

- 新增正式的 [CLI 回归入口](../../tests/extensions/macos-app-private/README.md)。2.18.0 通过 25 项，安装器保留的 2.16.0 通过 4 项。覆盖同 ID 不同指纹的两个小应用、普通脚本及无声明旧应用、同名 Runtime 级对照、坏包拒绝、拒绝时零扩展启动及调用。四项旧版测试包括 `nativeExtensions` 未知字段拒绝。证据在 `.runtime/tests/macos-app-private/matrix-ke5yszj_/results.json`。相关 Go 8 包、App Package Runtime contract、API 文档及 staging 校验通过。Go 回归使用规范路径的 `TMPDIR` 复跑通过。
- 待验无预装 OpenDesk 的同架构 Mac，从 Finder 双击完整 bundle，复核独立 Runtime 和回包。
- 待验 Developer ID 正式签名。本机验证使用开发身份，未发现可用的正式 Developer ID Application 签名身份。
- 待验 Apple 公证及 stapling。当前验收包未公证。
- 待验通过实际发布渠道下载后的 Gatekeeper 决策。当前验证为本机复制并双击开发签名 bundle。

## 上一轮隔离验收记录

2026-12-08，Mac96，Apple Silicon arm64，macOS 26.5.1。OpenDesk Runtime 版本 2.18.0。离线 Demo 不依赖 HTML、账号或外网。

### 接手位置

- 工作目录 `/Users/shopme/Documents/workspace/opendesk`。分支 `master`。开始时本地 HEAD、`origin/master` 和远端一致，完整已推送基线为 `4246c2baa7074293a1377e177891e579e4f5080c`。本次修改按要求留在当前工作区，无新提交或推送。另一台机器需从当前 Mac96 工作区取得本次改动，Git 远端只有基线。Windows 对照基线是 `e95a42addaebca7d95b405655fedd870c443caa0`。
- 路径排除项 `ai-chat` 在当前 checkout 和 Git 跟踪路径中未找到。`apps/ai-wechat/` 属于其他工作。既有 `apps/codex-prompt-shortcuts/` 修改和 `tests/custom-ui/codex-prompt-shortcuts.test.cjs` 保留在工作区，交接本次改动时排除。
- 菜单、安装、打包与文档由主任务负责，文件位于 `cmd/opendesk/`、`internal/{linkapp,appbuilder,appmodepayload}/`、`pkg/appshell/`、`scripts/{build_macos_app,macos_signing}.sh`、版本源及 API 文档。Euclid 负责 `pkg/nativeextension/` 的 Mach-O、快照、进程管理和对应 Go 测试。Nash 负责 `examples/app-mode/macos-native-probe/`、`tests/extensions/macos-app-private/` 及 CLI 矩阵。三个范围均尚未提交。

### 复跑

命令从 OpenDesk 仓库根目录运行。Go 在非默认路径时，设置 `GO` 和 `GO_BIN` 为本机编译器。下面用 Apple Silicon 版举例。验收使用独立的产品 bundle ID、短路径 HOME 和空的 `OPENDESK_APP_DATA_DIR`。已安装的 `/Applications/OpenDesk.app` 继续运行。

```sh
node examples/app-mode/macos-native-probe/stage.mjs --target darwin-arm64 --evidence --run acceptance
node tests/extensions/macos-app-private/check-stage.mjs .runtime/examples/macos-native-probe/darwin-arm64-acceptance/fixtures.json
GOARCH=arm64 CGO_ENABLED=1 DIST_DIR="$PWD/.runtime/tests/macos-native-probe/repro-product" BUNDLE_ID=com.opendesk.qa.native-probe-menu bash scripts/build_macos_app.sh
"$PWD/.runtime/tests/macos-native-probe/repro-product/OpenDesk.app/Contents/MacOS/opendesk" -app .runtime/examples/macos-native-probe/darwin-arm64-acceptance/v1 -allow-app-native-extensions -console-mode script
```

用隔离产品的 **小应用 → 安装小应用** 导入 `v1.zip`。核对 1.0.0 后安装，点「完成」。移开 ZIP 与 v1 开发目录，再点产品菜单中的 **OpenDesk Native Probe**（菜单显示 `OpenDesk N…`）。先取消并检查新增进程数为 0，再重开并允许。随后用同一安装菜单分别替换为 `v2.zip`、`v3.zip` 并各自验证取消和允许。v2 改变两个 SHA-256 和扩展版本，v3 保留原扩展并增加第二个。升级前保存前一版运行目录的证据，安装器会回收旧版本。

Finder 验收把 `--marker-dir` 指到事先准备好的、仓库外的临时目录。将完整 `.app` 复制到源码树外，用 Finder 双击。签名应用的 Runtime 与 native 子进程分别写入验收标记。正式发布先签扩展，再按最终字节生成 pins，然后签外层并公证。 [Demo 与单行命令](../../examples/app-mode/macos-native-probe/README.md) · [打包指南](../api/script-app-packaging.md)

```sh
probe_tmp=$(mktemp -d /private/tmp/opendesk-native-finder.XXXXXX)
node examples/app-mode/macos-native-probe/stage.mjs --target darwin-arm64 --run finder-acceptance --evidence --marker-dir "$probe_tmp/markers"
GOARCH=arm64 CGO_ENABLED=1 DIST_DIR="$PWD/.runtime/tests/macos-native-probe/repro-finder" APP_MODE_PACKAGE="$PWD/.runtime/examples/macos-native-probe/darwin-arm64-finder-acceptance/v1" BUNDLE_ID=com.opendesk.example.macos-native-probe.standalone bash scripts/build_macos_app.sh
ditto "$PWD/.runtime/tests/macos-native-probe/repro-finder/OpenDesk.app" "$probe_tmp/Native Probe.app"
open -R "$probe_tmp/Native Probe.app"
```

### 实跑路径与文件树

以下 `R` 为 `/Users/shopme/Documents/workspace/opendesk`。每个列出的包根都使用这棵树。v3 额外含 `native-extensions/com.example.go-basic-extra/`，内有同名的两个文件。

```text
<应用包根>/
├── opendesk.app.json
├── main.js
└── native-extensions/
    └── com.example.go-basic/
        ├── extension.json
        └── native-ext-go-basic
```

| 入口 | 实际包根 | Runtime |
| --- | --- | --- |
| 开发 1.0.0 | `R/.runtime/examples/macos-native-probe/darwin-arm64-live/v1` | `R/.runtime/tests/macos-native-probe/product/OpenDesk.app/Contents/MacOS/opendesk` |
| 菜单 1.0.0 | `R/.runtime/tests/macos-native-probe/product-data/linked-apps/app-2KJBKMSPBP3UH3AD3Y5ZNDV52K` | `R/.runtime/tests/macos-native-probe/product-final/OpenDesk.app/Contents/Helpers/opendesk-linked-app` |
| 菜单 2.0.0 | `R/.runtime/tests/macos-native-probe/product-data/linked-apps/app-GURUMAJ6SMQ3TENZPTNLPBYGC2` | 同上 |
| 菜单 3.0.0 | `R/.runtime/tests/macos-native-probe/product-data/linked-apps/app-4XI4SOWLSIN4HC3KQLW7T5H2FD` | 同上 |
| Finder 1.0.0 | `/private/tmp/opendesk-native-finder.uqHFEp/Native Probe.app/Contents/Resources/AppMode` | `/private/tmp/opendesk-native-finder.uqHFEp/Native Probe.app/Contents/MacOS/opendesk` |

| Demo / 扩展 | `main.js` SHA-256 | `extension.json` SHA-256 | 可执行文件 SHA-256 |
| --- | --- | --- | --- |
| 1.0.0 / go-basic 0.1.0 | `97385121bdd47c1476638caa5d5839a3f674c6a07544da72cc1cfb9e263e9619` | `3e2a8ea0efb1ddcaa914f2127b8094bd92a5b6bad5d1944b59daf7f46270d7d7` | `40fec8b2bc88e3420060b19533fb4d9e34397c792c412687fb41db41380c9272` |
| 2.0.0 / go-basic 0.2.0 | `e08f38ecbb1571db08aaa649e44480acec4fe5cf6aaf15e5a2bf4e2bd2a1fe4e` | `c84534514b5a7cc9dbb0382a5a568319ce3e1c29a8891062ad7efcfb02ac633d` | `c5eb4202ec1c1d3d528aafd5abb57a1481d177dc861e18e96978b818ae2a004a` |
| 3.0.0 / go-basic 0.2.0 | `3f2a0a6d9808d1f200194798f271e7dcb2a42c5d423de2e41e60a65ee4c20cae` | 同 2.0.0 | 同 2.0.0 |
| 3.0.0 / go-basic-extra 0.1.0 | 同一入口 | `8abafd8377d2dcf143abdd5fc0cf35f05859981a5b5ccd82b064e2158e406fdb` | `b86ae2cf7ced464f92e4fb8b0a1b0a662f442436b9f0ac515f24cbe88bb723a5` |
| Finder 1.0.0 / go-basic 0.1.0 | `e0e95cc901d36ea456e238f27054fe0ef397a6a7d890e0692a6a04cbe2a5d577` | `3e2a8ea0efb1ddcaa914f2127b8094bd92a5b6bad5d1944b59daf7f46270d7d7` | `f6c001cb51d19d1dd9a45fb9f25f11ce1263fd74210822e15dfdccb691a702c7` |

Darwin 启动来自包内原件的校验快照。表中可执行文件 SHA-256 对应每份 `app_private` 绑定及调用证据。临时启动目录在调用结束后被清理。

| 运行 | 执行 ID | 扩展实启路径（位于 `/private/tmp/`） |
| --- | --- | --- |
| 开发 v1 | `app-20261208-125650-359000` | `OpenDesk.NativeExtension-738306420/extension` |
| 菜单 v1 | `app-20261208-130946-033000` | `OpenDesk.NativeExtension-2681695939/extension` |
| 菜单 v2 | `app-20261208-131109-226000` | `OpenDesk.NativeExtension-1558630924/extension` |
| 菜单 v3 | `app-20261208-131207-232000` | `OpenDesk.NativeExtension-1996896898/extension`、`OpenDesk.NativeExtension-1425939108/extension` |
| Finder v1 | `app-20261208-131713-278000` | `OpenDesk.NativeExtension-755210569/extension` |

桌面证据在 `.runtime/tests/macos-native-probe/`。`menu-v*-review.*`、`menu-v*-installed.*` 对应真实浏览窗口。`menu-v1-consent-final.png` 和 `menu-v3-consent-bottom.png` 显示授权及滚动后的指纹。三次取消的进程计数差均为 0，原始计数见 `v*-before-cancel.txt` 和 `v*-after-cancel.txt`。当前构建在取消后还显示产品的通用启动失败提示，关闭提示后可再次打开。

`archived-evidence/` 保留开发、菜单升级和 Finder 的原始 JSON 回包与事件。每次调用的 `message` 都是 `Hello NativeProbe`，v3 有两份。v1 和 v2 在同一份签名产品的另一隔离数据目录重跑，旧安装目录被回收前保存了回执和包内 SHA-256。

| 重跑 | 安装包根（相对于 `R/.runtime/tests/macos-native-probe/`） | 执行 ID | 扩展实启路径（位于 `/private/tmp/`） |
| --- | --- | --- | --- |
| v1 再安装，移开 ZIP 与开发目录后运行 | `menu-replay/data/linked-apps/app-MZTX4OTXLWXODCFSUXMJPNGJMM` | `app-20261208-131900-185000` | `OpenDesk.NativeExtension-1224776313/extension` |
| v2 菜单替换后运行 | `menu-replay/data/linked-apps/app-C2RSYJLBEMCSMK3FANLWE2FHFV` | `app-20261208-131942-405000` | `OpenDesk.NativeExtension-2802982255/extension` |

Finder 第一次使用仓库内的插桩目录，原生调用超时。第二次仅把测试标记位置移到 `/private/tmp/`，重建、搬移并双击后成功。插桩绝对路径进入入口和扩展文件，因此第二次的入口与可执行文件 SHA-256 有变化。`finder-final-selection.png` 和 `finder-final-consent.png` 保存现场窗口。产品代码已构建，真实菜单和搬移后的 Runtime 路径已通过进程和执行记录核对。安装页及授权弹窗的按钮、滚动和指纹显示已在实窗检查。

### 校验与后续

- CLI 矩阵 25 项通过。正例使用无同名 Runtime 级扩展的开发签名产品。A/B 用同 ID 的不同指纹，在各自的包中绑定。普通脚本和无声明旧应用的私有绑定为空。独立的 Runtime 级同名对照能回包，坏包、未授权和冲突用例的入口与扩展启动数均为 0。报告在 `.runtime/tests/macos-native-probe-cli/matrix-20u7vsax/report.md`，同目录 `results.json` 包含命令、状态和 witness。
- arm64 产品和独立包构建均通过本机开发签名及 `codesign --verify --deep --strict`。`app build` 实际生成含私有扩展的未签名 staging 产物，回执在 `installed-builder-final.json`。Intel 只核验 nativeextension Go 测试及 Demo 扩展在 Rosetta 上运行。Windows amd64、Linux amd64 只交叉编译 nativeextension 测试，目标机未运行。
- 正式 Developer ID 签名、公证和下载后 Gatekeeper 决策待验。目前只有开发签名。无预装 OpenDesk 的同架构 Mac 待验，需用整份签名 `.app` 在该机器从 Finder 打开，核对 Runtime 和扩展子进程的路径、签名、指纹与回包。
- API 文档导航和契约检查、夹具 staging 检查及 `git diff --check` 通过。`pkg/nativeextension`、`pkg/runtimeversion`、`internal/linkapp`、`internal/appmodepayload` 和 `internal/appbuilder` 套件通过。测试架构审计在基线重现，报告为 `test-architecture.log` 与 `baseline-test-architecture.log`。本次两项新白盒测试已登记。完整套件出现的 `TestMarketplaceDevelopmentPrivateLogRejectsPublicAndSymlinkedPaths` 在基线也失败。`TestLocalizedNativeHostConsumesLocaleActionsAndPreservesRuntimeMenuState` 单独连跑四次通过。原始输出见 `core-tests-final.log`、`baseline-tests.log` 与 `appshell-localization-repeat.log`。

`.runtime/` 证据仅在 Mac96 保存。跨机器接手通过当前工作区取得未提交源码、文档和测试，运行产物可按上面的命令重建。

