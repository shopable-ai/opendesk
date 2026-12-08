# Windows 可信窗口与随包原生扩展资格记录

日期为 2026 年 12 月 7 日。目标与独立评分记录见 [W01–W08 验收台账](../plans/2026-12-07-windows-script-app-native-capabilities.md)。候选版本为 OpenDesk 2.17.0，基于 `master` 的 `e95a42addaebca7d95b405655fedd870c443caa0` 和本聊天相关未提交修改。工作区还含并行聊天的改动。此候选未提交、未推送、未发布。

最新独立自动化设计复评维持 **90/100**，目标为 **95/100**。复评确认缺失 App 清单的启动回归、Builder 包摘要复算和快照清理槽位限制。收尾复核后补上 Windows preflight 对重解析点的拒绝，并以当前候选重做静态搬移验证。目标机测试与停滞注入仍待运行。四个硬门槛的 Windows 证据尚未齐备。

## 2026 年 12 月 8 日 · 随包能力专项复验

证据目录为 [app-native-extension-20261208](../../.runtime/tests/app-native-extension-20261208/)。框架仍使用当前工作区的 **2.17.0** 候选。本轮修改 Demo 入口、生成逻辑和验收说明。`master` 的 HEAD 仍是 `e95a42addaebca7d95b405655fedd870c443caa0`，相关改动留在工作区。

- **旧框架的实跑对照。** 从原 HEAD 在 macOS 构建 Runtime，用同一个无窗口 `-app` 和已编译的 macOS go-basic 做对照。仅放在 `app-mode/native-extensions/com.example.go-basic/` 时，查询为 `unknown_plugin`。把同一 bundle 移到 `runtime/native-extensions/com.example.go-basic/` 后，实际调用事件来源为 `portable`，返回 `Hello baseline OpenDesk`。这验证原 App Mode 可以调用 Runtime 级扩展，也验证包内目录本身没有赋予原 App 私有绑定。[App 目录结果](../../.runtime/tests/app-native-extension-20261208/baseline-app-only-final/stdout.log) · [Runtime 目录结果](../../.runtime/tests/app-native-extension-20261208/baseline-program-root-final/stdout.log) · [调用事件](../../.runtime/tests/app-native-extension-20261208/baseline-program-root-final/events.ndjson)
- **当前 Windows 布局。** 从当前工作区交叉构建 x64 CLI、桌面入口、UI host 和 A/B 的扩展 PE。在 macOS 直接执行 Windows Builder 底层和维护者共用的 staging。便携包扩展位于 `ProbePortable/app-mode/native-extensions/com.example.go-basic/`，SDK 根、搬移及复制后的 portable 根均无 Runtime 级扩展。搬移后的布局重新校验。完整副本 521 个文件的 SHA-256 一致，两种 staging 的四个 App 文件也一致。A/B 扩展 ID、版本相同，PE 摘要不同。 [真实目录](../../.runtime/tests/app-native-extension-20261208/relocated/ProbePortable/app-mode/) · [摘要和路径](../../.runtime/tests/app-native-extension-20261208/relocation-hashes.json) · [Builder 核心记录](../../.runtime/tests/app-native-extension-20261208/builder.json)
- **拒绝条件。** 本机 staging 复查覆盖缺件、篡改、错版本、错目标、错摘要、A/B 替换以及同名 Runtime 对照。Native Extension 的隔离、冲突、重新校验回归和 App Mode CLI 的启动语义测试在 macOS 运行。Native Extension 完整回归中，旧的 `setgid_executable_parent` 子测试在本机失败，原 HEAD 可复现。单独复跑其余测试通过。Windows/Linux x64 扩展测试二进制已交叉编译。 [静态拒绝](../../.runtime/tests/app-native-extension-20261208/static-negative.log) · [通过的 Native Extension 回归](../../.runtime/tests/app-native-extension-20261208/nativeextension-regression-scoped.log) · [基线失败](../../.runtime/tests/app-native-extension-20261208/baseline-setgid-test.log)
- **目标环境。** Windows 无窗口正例的期望是 `APP_NATIVE_PROBE_OK`，同次调用来源 `app_private`、所选 PE 摘要与本 App 一致，并返回预期的 `hello`。开发态与搬移后要分别取得该结果。坏包和未授权的期望是非零退出、零探针入口和零扩展子进程。本轮 macOS 无合格 Windows 桌面会话，Windows 原样命令及两路 Windows 构建入口、实际方法调用、隔离、Explorer 授权、可信窗口视觉以及签名均待验。Linux 实机 Runtime 也未运行。 [复跑命令](../../examples/app-mode/windows-native-calculator/README.md)

首轮本机 Go 回归把临时夹具放在组可写的仓库目录下，Runtime 级发现按既有规则拒绝该祖先路径（`unsafe_root_ancestor`），引发多项 Native Extension fixture 失败。移至私有磁盘临时目录后，只余原 HEAD 也可复现的 `setgid_executable_parent` 失败。用当前 macOS Runtime 另实跑普通脚本和无声明 App，均返回 `unknown_plugin`。Runtime 级的公开 quickstart 起初因临时布局漏了 polyfill 而初始化失败，补齐完整资源后原样命令通过，返回 `Hello OpenDesk` 和 `42`。 [首轮回归](../../.runtime/tests/app-native-extension-20261208/go-regression.log) · [普通脚本与无声明 App](../../.runtime/tests/app-native-extension-20261208/scope-control/) · [公开 quickstart](../../.runtime/tests/app-native-extension-20261208/current-runtime-global-quickstart.log) · [源码树外静态验证](../../.runtime/tests/app-native-extension-20261208/outside-checkout.log)

## 候选范围

- Windows x64 可信窗口由独立的 WebView2 surface 加载包内固定 HTML。JS 与页面通过有界 JSON 通信。Windows 能力使用原生宿主 hello 协商，普通窗口继续使用禁脚本的 surface。
- Windows x64 独立 App 可声明随包 Native Extension 的版本与摘要，由显式开发授权或 Explorer 启动确认启用。调用经文件句柄复查与 Job 进程监督。两个 Windows 构建入口共用目标 staging。
- [Demo 与复跑步骤](../../examples/app-mode/windows-native-calculator/README.md) 复用 `go-basic`。无窗口入口覆盖开发态调用和 portable 搬移，原离线加法窗口覆盖可信桥、键盘和集成场景。

## 验收状态

| 项 | 现有证据 | Windows 资格 |
| --- | --- | --- |
| W01 | Windows x64 CLI、桌面入口、UI host 和扩展 PE 交叉构建成功。Chromium 使用候选 CSP、模拟页面桥和 macOS 同源扩展，通过真实鼠标 2 + 3 与键盘小数运算。 | Windows 公开启动命令、WebView2 实际握手、点击和回显待验，旧宿主和缺 Runtime 诊断待验。 |
| W02 | Go 协议层用例、Node preload 测试及 Windows JS 夹具覆盖来源、消息隔离及超限。 | WebView2 真机的页面资源、导航、关闭、文件选择器与丢弃计数待验。 |
| W03 | macOS 上执行共享 staging 与 App Builder 核心，生成 Windows 交叉构建 portable，搬移和源码树外复制通过静态校验。 | Windows 原样 `-app` 命令、分发脚本、Windows 已安装 Builder CLI、移动后的调用和 Explorer 启动均待验。 |
| W04 | Go registry 测试覆盖错误目标、版本、摘要、额外 bundle、冲突和文件替换。CLI 验收程序核对权限开关与实例快照。 | 真实 Windows 上的 A/B/旧 App、普通脚本、授权和零子进程证据待验。 |
| W05 | Job 及进程/句柄/超时用例已交叉编译，接入 Windows CI。macOS 通过 Go 生命周期与 Custom UI race 测试。 | Windows 生命周期、唤醒、异常退出进程清理和磁盘记录待验。 |
| W06 | macOS 当前源码 Runtime 与同协议宿主的真实可信窗回归通过。本机隔离的 Runtime 根跑通原有 go-basic quickstart。核心 Go 测试与版本校验通过，Native Extension Windows/Linux x64 测试二进制交叉编译。 | Windows 普通窗口、旧 App、Runtime 级扩展现场回归待验。Windows/Linux 扩展目标运行另记。 |
| W07 | unsigned portable 布局及 PE 架构检查通过，菜单 ZIP 在共用校验处拒绝私有声明，preflight 记录扩展 Authenticode。 | 视觉、键盘、移动后 Explorer、菜单实际拒绝、签名及归档认证待验。MSI/MSIX 维持现有产品范围。 |
| W08 | Demo 自包含 staging、API 文档、导航合同和脚本语法检查通过，候选摘要已写证据目录。 | Windows 原样命令和 Windows CI 尚未运行。 |

## 可清理证据

- `.runtime/tests/windows-script-app/CalculatorPortable/` 为 macOS 上组装的 Windows x64 静态候选，包含自包含 win-x64 UI host 和 demo App package。`final-builder.json`、`final-payload.json`、`final-moved-payload.json` 和 `final-sha256.txt` 分别记录构建、静态验证、搬移后验证和组件摘要。
- 同目录的 `final-go.log`、`go-custom-ui-race.log`、`final-docs.log`、`final-uihost.log`、`final-macos-ui.log` 和 `final-global-extension.log` 保存本机回归。`.runtime/build/windows-script-app/` 保存交叉构建二进制。`.runtime/examples/windows-native-calculator/local-checks/` 保存浏览器对照。
- 全仓测试架构审计报告已有的未登记或迁移旧路径资产，当前新增测试已逐项登记。此次保留那些工作区资产。目标机验证必须另采集进程、消息与窗口证据。
