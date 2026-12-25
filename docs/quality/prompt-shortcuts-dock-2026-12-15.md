# macOS 提示词快捷栏 Dock 候选验证｜2026-12-15

目标是让签名 Finder 独立包通过 Dock 唤出同一实例的手动复制浮栏，并支持隐藏及恢复自动跟随。快捷栏版本为 `1.1.0-dock.1`，内置 Runtime 为 `2.21.0`。源码基线为 `48045545` 加工作区改动。本轮没有安装、替换已安装应用或修改现有用户词库，也未停止原有 OpenDesk、快捷栏和其他任务的进程。

## 改动与入口

- `scripts/build_macos_app.sh` 仅为标准快捷栏独立包设置外层 `LSUIElement=false`；内层 UI host 保持 `true`。普通主产品、其他小应用及自定义包身份保持原有策略。
- `pkg/appshell/native_darwin.m` 按外层已核对身份选择激活策略，检查实际策略，冷启动就绪及重开消息每一代只登记一次。
- `cmd/opendesk/app_mode.go` 已有的受信独立包识别、原生重开注册与 App Mode 单实例路由继续复用，无需改写。`app-mode.js` 将动作来源交给会话，只有受信 Finder 包启用 `dockEntry`。
- `tool.js` 区分自动、手动、隐藏三种显示状态。手动栏只复制，显式隐藏撤下整栏；恢复自动时作废旧目标并核对当前前台。Dock 请求在管理器打开或输入操作结算后执行。`app-settings.js` 的权限轮询不覆盖手动选择。
- 原生管理器底部增加「恢复自动跟随」，沿用缓冲控件桥接、草稿和退出保护。最多 80 个词条加设置与隐藏按钮共 82 项。没有新增依赖。

## 证据层级

| 层级 | 结果与证据 |
| --- | --- |
| 源码与离线行为 | 定向测试覆盖完整多行和 emoji 复制、无权限复制、跨前台保持显示、隐藏及旧回调无效、重复唤回同一窗口、保留未保存草稿、自动恢复与最小化、80 词条容量、权限轮询、管理器打开和输入进行时的 Dock 竞态。[JS 回归日志](../../.runtime/tests/prompt-shortcuts-dock/javascript-tests.log) · [竞态修复前](../../.runtime/tests/prompt-shortcuts-dock/races-before.log) · [修复后](../../.runtime/tests/prompt-shortcuts-dock/races-after.log) |
| 原生宿主合同 | 包身份和 plist 测试实际执行构建脚本片段；Objective-C 测试以 AppKit 替身调用生产实现，覆盖策略、重复登记、冷启动、重开及失效生命周期。这些是离线合同测试，没有 WindowServer 和实际 Dock。Go App Shell 与版本一致性检查见 [Go 日志](../../.runtime/tests/prompt-shortcuts-dock/go-tests.log)。 |
| 浏览器兼容 | 只读加载相邻 Browser 仓库的生产词库模型，8 项通过。VM 测试补齐 `TextDecoder`，未修改 Browser 仓库。[模型回归日志](../../.runtime/tests/prompt-shortcuts-dock/browser-model-tests.log) |
| 管理器预览 | ego-browser 在同一个任务空间检查实际管理器 HTML 与合成桥接数据，820 × 660 和 620 × 500 均可见恢复按钮，无横向溢出。点击发出 `toolbarAuto` 动作且草稿全文不变。此项仅证明浏览器渲染与页面消息，不证明原生实窗。[默认尺寸](../../.runtime/tests/prompt-shortcuts-dock/manager-manual-preview.png) · [窄尺寸](../../.runtime/tests/prompt-shortcuts-dock/manager-manual-narrow-preview.png) |
| 构建及签名 | 候选位于 [提示词快捷栏.app](../../.runtime/build/prompt-shortcuts-finder-dock/提示词快捷栏.app)。核对清单版本、Runtime 版本、外层/内层 plist、源码载荷摘要及严格深度验签。[构建日志](../../.runtime/tests/prompt-shortcuts-dock/build.log) · [构建回执](../../.runtime/tests/prompt-shortcuts-dock/build-receipt.json) · [验签](../../.runtime/tests/prompt-shortcuts-dock/signature-verification.log) |
| Runtime 包合同 | 新编译的当前 Runtime 运行通用包 fixture，4 项通过。[日志](../../.runtime/tests/prompt-shortcuts-dock/runtime-contract-current.log)。受信 Finder 二进制拒绝任意 fixture 属于既有身份边界，不能用通用 fixture 冒充该包的真实启动。 |
| 实际加载与 Dock 实点 | 未启动 Finder GUI 候选。已有主产品及菜单快捷栏实例在运行；Finder 身份与菜单版共用库和单实例 ID，且受信宿主按实际登录用户计算库路径，改 HOME 不会隔离词库。候选 CLI 权限探针只证明该 CLI 进程路径与授权查询，不证明 Finder 启动、UI host 加载或 Dock 行为。[CLI 探针](../../.runtime/tests/prompt-shortcuts-dock/permissions-cli.json) |

完整定向 JS 回归为 894 项：890 通过、4 跳过、0 失败；其中可选 Browser 模型测试另行启用后 8 项通过。Go App Shell 和版本检查通过。并行菜单入口改动也保留在工作区，`linkedForeground` 与 `dockEntry` 互斥；其主窗策略测试和相邻退出、辅助窗归属测试见 [定向 Go 日志](../../.runtime/tests/prompt-shortcuts-dock/automation-targeted-tests.log)。合并时修正了标准库 `runtime` 与函数参数同名造成的编译错误。

扩大运行原生窗口归属测试时，既有 `TestCustomUIInternalAppWindowHiddenDispatchesPublicHide` 因公开事件不接受 `hide` 而失败。该测试与相关实现不属于本轮 Dock 改动，保留原状并记录，不宣称整个 automation 包通过。 [扩大检查日志](../../.runtime/tests/prompt-shortcuts-dock/automation-ownership-tests.log)

按维护指南追加窗口层级静态检查后，总计 897 项中 892 通过、4 跳过、1 失败。失败来自 `opendesk-window-layering.test.js` 对既有 macOS UI host 构窗源码的正则断言；当前原生实现已使用 `panelClass`，断言仍要求特定的旧代码排列。本轮没有修改该 UI host 或测试，不将此静态失败算作原生交互结论。 [层级扩展检查](../../.runtime/tests/prompt-shortcuts-dock/layering-expanded-tests.log)

`.runtime` 证据和候选可清理，不作为长期发布归档。架构审计仍报告既有的未分类 Go 测试数量与缺少 `window-app-watch.js` 等问题，未据此宣称全仓审计通过。[审计输出](../../.runtime/tests/prompt-shortcuts-dock/architecture-audit.log)

## 原生待执行清单

在独立 macOS 测试账户或测试机准备合成词库和编辑器草稿，从实际 Dock 图标执行以下用例，记录签名候选路径、实际 Runtime/UI host PID、版本和加载路径。菜单版与 Finder 版分开退出后切换入口；不要终止其他任务的实例。

1. 普通编辑器前台时，通过实际 Dock 图标冷启动。只出现一个独立栏，点击多行及 emoji 词条后，剪贴板与词条全文完全一致，编辑器原草稿保持原样；手动粘贴才改变草稿。
2. 重复点 Dock、目标刚最小化后点 Dock、手动栏显示时切换应用，均保持同一实例与一个浮栏。
3. 点「隐藏」，确认浮栏持续隐藏，原位置下方安全控件可点击；再次点 Dock 恢复同一栏和独立停靠位置。
4. 管理器保留未保存合成草稿时点 Dock，栏显示、管理器隐藏，重新打开后草稿仍在。管理器打开和词条输入进行时点 Dock，结算后正确显示手动栏。
5. 点栏顶图标，在管理器点「恢复自动跟随」，核对实时前台。受支持窗口中检查吸附及现有草稿填写、零发送；最小化后撤栏，恢复后重新绑定。
6. 缺少辅助功能权限时，手动栏仍复制全文。单独验证菜单版及 Browser 管理器入口兼容、关闭与退出保护。

以上实窗项目尚未通过。本轮候选用于审阅与隔离验收，尚未据此安装或发布。
