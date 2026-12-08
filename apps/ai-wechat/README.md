# AI WeChat：Hook 技术研究与会话异常诊断

> **文档类型：** 技术研究基线 / 架构决策依据  
> **维护目录：** `apps/ai-wechat/`  
> **研究日期：** 2026-12-08  
> **状态：** 已整理现有问题与技术路线；尚未对用户取得的 EXE / Hook 文件完成静态审计，也尚未实现或验收任何 Hook。  
> **核心原则：** 先识别故障和 Hook 的真实作用，再决定平台与实现；不把“拦截客户端动作”误认为“恢复服务端登录会话”。

---

## 1. 目标与问题边界

本项目要解决的是：**Codex Computer Use 直接操作 macOS 微信时，微信进程仍然运行，但界面突然要求重新登录、需要重新扫码，导致自动化任务中断。**

目标不是简单地阻止微信进程退出，而是：

1. 查明什么操作、系统事件或客户端行为与重新登录提示存在关联。
2. 判断异常属于客户端状态变化、账号安全校验，还是服务端会话失效。
3. 建立可观测、可诊断、可暂停的自动化保护机制。
4. 研究用户取得的 Windows EXE 中的 Hook 实现，判断其真实技术类型、依赖和可复用范围。
5. 比较 Windows 与 macOS 的实现成本，决定是否 Windows 优先验证，同时保留 macOS 路线。

### 1.1 当前已知情况（用户报告，尚未独立复现）

| 项目 | 已知信息 |
|---|---|
| 自动化工具 | Codex Computer Use |
| 操作对象 | macOS 微信客户端 |
| 操作方式 | 直接操作微信界面 |
| 异常表现 | 微信进程仍在运行，但提示重新登录，需要扫码 |
| 用户此前报告的环境 | macOS 26.5.1、微信 4.2.1 |
| 重要线索 | 曾报告一次“微信在线 → 自动粘贴 → 数秒后出现重新登录提示”的时间序列 |

上述内容是故障线索，不是因果结论。尤其不能仅凭粘贴与提示出现时间接近，就认定剪贴板操作导致了会话失效。

### 1.2 必须区分的四种状态

| 状态 | 含义 | 进程是否可能仍运行 |
|---|---|---|
| 进程退出 | 微信进程已经终止 | 否 |
| 窗口关闭 / 隐藏 | 主窗口不可见，但应用可能仍在后台 | 是 |
| 客户端界面要求重新登录 | 客户端展示登录或扫码界面 | 是 |
| 服务端会话失效 / 要求重新认证 | 当前会话不再被服务端接受 | 是 |

**关键结论：** 进程监控、窗口监控和登录状态诊断是不同能力。进程仍运行不代表登录会话仍然有效。

---

## 2. Hook 技术分类：不能把所有 Hook 混为一谈

“Hook”不是一种单一技术。分析任何 EXE 或源码时，首先要回答它 Hook 的对象、层级、范围和目的。

| 技术类别 | 典型技术 | 实际作用 | 能否直接解决服务端会话失效 |
|---|---|---|---|
| 系统输入 / 消息 Hook | Win32 Hook、键盘鼠标事件 Hook | 观察或处理系统输入与窗口消息 | 不能 |
| 窗口事件 / UI 自动化 | Windows UI Automation、macOS Accessibility | 识别窗口、控件和界面状态 | 不能，但适合诊断 |
| 进程生命周期监控 | 进程 API、NSWorkspace 等 | 观察进程启动、退出和激活 | 不能，但适合诊断 |
| 进程内 API Hook | Frida Interceptor、Detours、MinHook、EasyHook 等 | 在受控测试中观察函数调用 | 不能保证恢复会话 |
| 网络 / 协议层拦截 | 代理、协议 Hook 等 | 观察或改变通信 | 不作为本项目的登录绕过方案 |
| Python 原生 API 调用 | ctypes、pywin32 | 从 Python 调用系统 API | 取决于调用的具体 API |

**重要区别：**
- Hook 可以观察或改变特定事件、消息或函数调用。
- UI Automation 是面向界面元素的自动化 / 可访问性接口，不等同于系统 Hook。
- 进程监控只能说明程序是否运行，不能证明账号认证状态。
- 如果服务端已要求重新认证，客户端 Hook 不能凭空恢复一个有效会话。

---

## 3. Windows Hook：优先研究的技术路线

Windows 适合先研究的原因，是现有候选 EXE 来自 Windows 环境，而且 Win32 消息 Hook、UI Automation 和 Python 原生 API 调用都有成熟的官方接口与工具生态。

但“Windows Hook 比较成熟”不代表所有 Hook 都容易，也不代表它能解决微信会话问题。

### 3.1 Win32 消息 Hook：SetWindowsHookEx

官方入口：
- [SetWindowsHookEx](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowshookexa)
- [Hooks Overview](https://learn.microsoft.com/en-us/windows/win32/winmsg/about-hooks)
- [Using Hooks](https://learn.microsoft.com/en-us/windows/win32/winmsg/using-hooks)

需要识别的常见 Hook 类型：

| Hook 类型 | 观察范围 / 用途 | 研究重点 |
|---|---|---|
| `WH_KEYBOARD_LL` | 低级键盘输入事件 | 全局输入事件观察；回调线程与消息循环 |
| `WH_MOUSE_LL` | 低级鼠标输入事件 | 全局鼠标事件观察 |
| `WH_KEYBOARD` | 键盘消息 | 指定线程或系统消息链 |
| `WH_MOUSE` | 鼠标消息 | 窗口线程消息 |
| `WH_CBT` | 窗口激活、创建、销毁等 CBT 事件 | 窗口生命周期观察 |
| `WH_CALLWNDPROC` | 发送到窗口过程的消息 | 窗口消息观察 |
| `WH_GETMESSAGE` | 消息队列取出的消息 | 消息队列观察 |
| `WH_SHELL` | Shell 相关窗口事件 | 顶层窗口变化观察 |

技术事实与限制：

1. `SetWindowsHookEx` 是 Windows 消息处理机制中的 Hook 安装接口，不是任意函数 Hook 的通用接口。
2. `WH_KEYBOARD_LL` 和 `WH_MOUSE_LL` 属于低级输入 Hook，文档标记为全局类型；它们的回调由安装 Hook 的线程接收，因此安装线程需要正确的消息循环。
3. 其他跨进程全局 Hook 通常涉及独立 DLL、目标进程位数和加载边界；不能把所有 Hook 类型的 DLL 注入要求一概而论。
4. 全局 Hook 会影响同一桌面范围内的多个应用，应限制作用范围，避免干扰其他程序。
5. 回调应快速完成必要工作，避免阻塞消息链或影响桌面响应。
6. Windows 11 已不再支持 Journal Hook API；不要把旧式键鼠宏录制 Hook 当作新项目基础。

**本项目用途：** 首先用于识别候选程序是否监听键鼠、窗口消息或 Shell 事件；在自有测试程序中验证 Hook 的实际行为。不能据此推断它能拦截微信服务端登出或恢复微信认证。

### 3.2 Windows UI Automation：与 Hook 分开评估

官方文档：[UI Automation Overview](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-uiautomationoverview)

UI Automation 为桌面控件提供可访问的元素树、属性、控件模式和事件，适合：

- 读取窗口和控件的可访问性信息。
- 识别登录提示、按钮、对话框等界面状态。
- 做自动化测试与状态监控。
- 在不修改目标进程内部逻辑的前提下观察 UI。

常见 Python 生态线索：

- `pywinauto`：窗口自动化，可使用 UIA 或 Win32 后端。
- `pywin32`：Python 调用 Win32 API。
- `ctypes`：调用系统 DLL 导出的原生函数。
- `comtypes`：访问 COM 接口，包括相关自动化接口。

分析 EXE 时，要确认它是在使用 UI Automation，还是通过 `ctypes` / DLL 实际安装了消息 Hook。不能仅凭出现 `win32`、`keyboard`、`mouse` 等字符串就下结论。

### 3.3 进程内 API Hook / 动态插桩

常见工具类别：

- Frida：动态插桩工具，可对指定函数调用进行观察或测试。
- Microsoft Detours：Windows API 拦截 / 插桩库。
- MinHook：Windows API Hook 库。
- EasyHook：Windows Hook 框架。

Frida 官方参考：[JavaScript API / Interceptor](https://frida.re/docs/javascript-api/)

这类工具与 `SetWindowsHookEx` 不同：它们可能在进程内观察函数入口、参数和返回值，或通过插桩机制改变受控程序行为。

**本项目边界：**
- 可以在自己编写的测试程序、模拟窗口和授权测试目标中研究其原理。
- 可以静态识别第三方 EXE 是否依赖这些库。
- 不以修改微信认证、会话凭证、登出逻辑或安全检测逻辑为目标。
- 不把对微信进程注入 DLL 或修改认证函数作为本项目实现路线。

---

## 4. macOS Hook：难点主要在进程内注入，不是所有监控都难

macOS 并非不能 Hook。必须区分“外部观察 / 系统事件监控”和“向受保护的第三方应用进程注入代码”。

### 4.1 macOS 可行的外部观察接口

| 能力 | 技术 | 用途 |
|---|---|---|
| 应用启动 / 退出 / 激活 | `NSWorkspace` 通知 | 观察微信进程生命周期和前后台切换 |
| 控件与窗口变化 | `AXUIElement`、`AXObserver` | 观察窗口、控件和辅助功能事件 |
| 剪贴板变化 | `NSPasteboard.changeCount` | 只记录变化次数与时间，不读取内容 |
| 界面文字识别 | Vision OCR | 在明确授权的本地截图上识别登录提示 |
| 系统日志 | Unified Logging | 关联系统、应用与异常时间线 |

官方参考：
- [NSWorkspace](https://developer.apple.com/documentation/appkit/nsworkspace)
- [didLaunchApplicationNotification](https://developer.apple.com/documentation/appkit/nsworkspace/didlaunchapplicationnotification)
- [didTerminateApplicationNotification](https://developer.apple.com/documentation/appkit/nsworkspace/didterminateapplicationnotification)
- [AXObserverCreate](https://developer.apple.com/documentation/applicationservices/1460133-axobservercreate)
- [AXObserverAddNotification](https://developer.apple.com/documentation/applicationservices/1462089-axobserveraddnotification)
- [NSPasteboard.changeCount](https://developer.apple.com/documentation/appkit/nspasteboard/changecount)

这些接口适合建立外部监控程序，不需要修改微信内部登录逻辑。

### 4.2 为什么 macOS 进程内 Hook 更受限制

Apple 的 Hardened Runtime 与 System Integrity Protection 用于限制代码注入、动态库劫持和进程内存篡改。

官方参考：
- [Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime)
- [Disable Library Validation Entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.disable-library-validation)

结论：

- 外部窗口观察、Accessibility 事件监控和进程生命周期监控：可行，主要工作是权限、兼容性与准确性。
- 对自己开发、可控制签名与构建设置的应用进行插桩：可以研究和测试。
- 对启用系统保护、签名和运行时约束的第三方应用进行进程注入：难度明显更高，且不作为微信会话稳定方案。
- 不应为了 Hook 微信而关闭系统安全保护或降低整台 Mac 的安全等级。

**macOS 判断：** 不应笼统地说 macOS 所有 Hook 都比 Windows 难。真正困难的是针对受保护第三方进程的内部注入和运行时修改。对于本项目的诊断目标，macOS 外部监控已经能覆盖大部分必要证据。

---

## 5. 已取得的 Windows Python EXE：逆向分析流程

用户报告已通过逆向分析获得某 Windows EXE 中疑似 Python 编写的 Hook 相关文件。目前文件尚未上传到本项目对话，也未完成实际审计。因此，以下只是分析流程，不代表已确认它使用 Python、PyInstaller 或某种特定 Hook。

### 5.1 第一阶段：静态文件盘点

在执行程序前，先记录：

- 文件路径、文件名、大小。
- SHA-256。
- 数字签名及签名状态。
- PE 架构：x86、x64 或其他。
- EXE / DLL / PYD / PYC / JSON / YAML / 配置文件清单。
- 文件来源、授权范围和取得方式。

PowerShell 示例（只读盘点，不运行目标程序）：

```powershell
Get-ChildItem .\recovered -Recurse -File |
    Select-Object FullName, Length

Get-ChildItem .\recovered -Recurse -File |
    Get-FileHash -Algorithm SHA256

Get-ChildItem .\recovered -Recurse -Include *.exe,*.dll,*.pyd |
    ForEach-Object {
        Get-AuthenticodeSignature $_.FullName
    }
```

### 5.2 第二阶段：判断是否为 Python 打包程序

重点检查：

| 文件 / 特征 | 可能含义 |
|---|---|
| `PYZ`、PyInstaller archive 特征 | 可能是 PyInstaller 打包 |
| `.pyc` | Python 字节码 |
| `.pyd` | Python 原生扩展模块 |
| `.dll` | 原生依赖、Hook 模块或其他运行库 |
| `.spec` | PyInstaller 构建配置 |
| `python3*.dll` | Python 运行时依赖 |
| `ctypes`、`pywin32` | 可能调用 Windows 原生接口 |
| `SetWindowsHookEx` | 可能使用 Win32 消息 Hook，仍需追踪调用位置 |
| `Frida`、`Detours`、`EasyHook`、`MinHook` | 可能存在动态插桩 / API Hook 依赖 |

参考：[PyInstaller Operating Modes](https://pyinstaller.org/en/stable/operating-mode.html)、[PyInstaller Usage](https://pyinstaller.org/en/stable/usage.html)。

注意：单文件 EXE 可以内嵌 Python 模块和非 Python 依赖。恢复出 Python 字节码，不代表已恢复全部原生 Hook 逻辑。

### 5.3 第三阶段：还原真实调用链

对取得且有权分析的文件，形成以下调用链：

```text
EXE Entry
  └─ Python Runtime / Native Entry
      └─ Main Module
          └─ Hook Initialization
              ├─ API / DLL Loading
              ├─ Hook Type Selection
              ├─ Callback Registration
              └─ Message Loop / Worker Thread
          └─ Event Callback
              ├─ Event Classification
              ├─ Logging / State Update
              └─ Cleanup / Unhook
```

实际报告必须逐项填入证据，不得根据文件名或依赖名称臆造调用关系。

重点回答：

1. EXE 的入口模块在哪里？
2. Hook 初始化函数在哪里？
3. 调用了哪个系统 API 或原生库？
4. Hook 类型和作用范围是什么？
5. 回调函数接收什么事件？
6. 是否有线程、消息循环或进程内组件？
7. Hook 如何注销、释放和恢复？
8. 哪些模块是通用能力，哪些与目标应用强绑定？

### 5.4 第四阶段：受控动态分析

只有在来源、授权和静态风险审查通过后，才考虑动态分析：

- 使用独立 Windows 虚拟机或隔离测试机。
- 先创建快照，记录系统版本和环境。
- 不使用真实微信账号、客户数据或个人聊天内容。
- 不以真实微信认证流程作为 Hook 测试对象。
- 先用自建的测试窗口验证安装、回调、注销和异常退出。
- 不关闭 Defender，不授予不必要的管理员权限。
- 记录网络访问、文件写入、进程创建和模块加载行为。

第三方 EXE 不应因为“看起来是 Python”就直接信任或运行。

---

## 6. 推荐的跨平台架构

建议把公共诊断逻辑与操作系统适配层分开，避免整个项目被某一种 Hook 技术绑定。

```text
AI WeChat / Session Diagnostics
│
├── Core
│   ├── Event Schema
│   ├── Session State Machine
│   ├── Timeline / Correlation
│   ├── Diagnostic Report
│   └── Automation Safety Gate
│
├── Windows Adapter
│   ├── Process / Window Observation
│   ├── Windows UI Automation
│   ├── Win32 Event Observation
│   └── Hook Lab (owned test applications only)
│
├── macOS Adapter
│   ├── NSWorkspace
│   ├── AXUIElement / AXObserver
│   ├── NSPasteboard Change Observation
│   └── Local OCR / Unified Logging
│
└── Evidence
    ├── Environment Snapshot
    ├── Event Timeline
    ├── Redacted Diagnostic Report
    └── Reproduction Result
```

### 6.1 统一状态模型

建议最少定义以下状态：

| 字段 | 示例值 | 说明 |
|---|---|---|
| `process_state` | alive / terminated / unknown | 微信进程状态 |
| `window_state` | normal / hidden / login_ui / unknown | 窗口状态 |
| `session_state` | normal / login_required / unknown | 可观察到的会话状态 |
| `foreground_app` | WeChat / Codex / other | 当前前台应用 |
| `clipboard_changed` | true / false | 仅记录剪贴板变化 |
| `automation_active` | true / false / unknown | 自动化任务状态 |
| `confidence` | 0–1 | 登录界面分类置信度 |
| `evidence_refs` | 日志 / 截图引用 | 可复核证据位置 |

注意：`session_state` 是根据客户端可见状态推断的诊断字段，不是微信服务端认证状态的直接读取结果。

### 6.2 故障时序记录

每条事件至少记录：

- 时间戳（墙上时钟和单调时钟）。
- 操作系统与版本。
- 微信版本、进程 ID。
- 当前前台应用。
- 自动化动作类别（激活窗口、键盘输入、粘贴、鼠标操作等）。
- 剪贴板变化计数，不保存内容。
- 登录界面检测结果及置信度。
- 对应日志或截图的本地引用。

**默认不采集：** 聊天正文、联系人信息、密码、二维码、Cookie、Token、登录凭证、微信本地会话数据库。

### 6.3 自动化保护机制

检测到登录状态异常时：

1. 将状态标记为 `login_required` 或 `unknown`。
2. 保存最小必要诊断证据。
3. 通知用户。
4. 暂停由本项目自身编排的后续任务。
5. 由用户通过微信正常流程重新认证。
6. 重新确认状态后，人工决定是否恢复任务。

原生 Codex Computer Use 目前没有在本方案中确认可被外部程序直接暂停的公开控制接口。因此，第一阶段只能告警并要求用户停止原生任务；如果后续使用自建任务编排器，才能把暂停 / 恢复做成完整闭环。

---

## 7. 故障复现与证据方案

不要同时改变多个操作变量，也不要在主要个人账号上反复触发可能导致安全验证的操作。

建议先在自建测试窗口验证监控，再在风险可接受、经授权的微信测试环境中做有限验证。

| 测试编号 | 场景 | 目的 | 记录内容 |
|---|---|---|---|
| T01 | 微信正常运行，不执行自动化 | 建立基线 | 进程、窗口、系统日志 |
| T02 | 人工操作相同界面 | 建立人工操作对照 | 操作类别与状态变化 |
| T03 | Codex 仅激活微信窗口 | 检查窗口激活关联 | 前后台切换、窗口事件 |
| T04 | Codex 仅进行界面导航 | 检查导航关联 | 控件事件、焦点变化 |
| T05 | 单独验证剪贴板变化 | 检查时间相关性 | changeCount 与时间线 |
| T06 | 单独验证键盘输入 | 检查输入事件关联 | 动作类别，不保存输入内容 |
| T07 | 使用合成登录提示窗口 | 验证监控准确率 | 识别延迟、误报、漏报 |
| T08 | 异常后的自动化暂停 | 验证安全闭环 | 是否停止后续自有任务 |

一次测试只改变一个主要变量。真实微信测试出现重新登录提示后，应停止重复尝试并保留证据，不尝试自动绕过验证。

---

## 8. 分阶段推进计划

### R0 — 文件接收与静态审计

**输入：** 用户获得的 EXE、恢复文件、目录结构和来源说明。

**工作：**
- 确认授权和来源。
- 文件清单、SHA-256、签名、PE 架构。
- 判断 Python 打包方式。
- 识别 DLL / PYD / PYC 依赖。
- 输出文件与模块清单。

**交付：** `binary-inventory.md`、哈希清单和初步技术判断。

### R1 — Hook 调用链还原

**工作：**
- 定位入口、初始化、回调和注销。
- 分类 Hook 类型。
- 区分 UI Automation、系统消息 Hook、进程内 API Hook。
- 标注未知项和需要动态验证的部分。

**交付：** 调用链图、依赖图、证据表和安全风险清单。

### R2 — 外部会话诊断 Demo

优先选择当前主力 macOS，使用 Swift 实现：
- 微信进程状态观察。
- 窗口和辅助功能事件观察。
- 登录提示识别。
- 剪贴板变化计数。
- 结构化事件时间线。
- 异常通知。

不修改微信内部逻辑，不自动读取登录凭证。

### R3 — Windows Adapter 验证

根据 R0 / R1 的真实证据决定是否复用候选 Hook：
- 先用自建测试程序验证。
- 评估系统版本、进程位数和权限要求。
- 对比 Win32 Hook 与 UI Automation 的必要性。
- 只保留可证明有用且可维护的部分。

### R4 — 跨平台决策

根据真实证据决定：
- 哪些能力由公共 Core 共享。
- 哪些能力必须由 Windows / macOS 分别实现。
- 是否需要 Windows 作为主要运行环境。
- 是否保留 macOS 作为主要开发与自动化环境。

**Windows 优先研究不等于 Windows 一定能解决微信会话失效。**

---

## 9. 验收标准

研究阶段不得提前宣称“Hook 已解决微信自动退出”。

| 验收项 | 通过条件 |
|---|---|
| 文件审计 | EXE 来源、哈希、架构和文件清单完整 |
| Python 判断 | 有打包特征或运行时依赖证据，不凭猜测 |
| Hook 分类 | 明确具体 API、Hook 类型和作用范围 |
| 调用链 | 能从入口追踪到安装、回调和注销 |
| 平台比较 | 区分系统 Hook、UI Automation 和进程内注入 |
| macOS 诊断 | 可记录进程、窗口和登录提示状态 |
| 时间线 | 可以关联自动化动作类别与异常时间 |
| 隐私 | 日志不包含聊天正文、凭证和二维码 |
| 故障保护 | 检测异常后能通知并暂停本项目自有任务 |
| 结论可信度 | 已验证、用户报告、推测和待验证项分开 |

后续每个结论应标注：
- **已证实：** 有源码、官方文档或可重复测试证据。
- **用户报告：** 用户观察到，但尚未独立复现。
- **待验证：** 有合理假设，缺少直接证据。
- **不采用：** 风险过高或不能解决目标问题。

---

## 10. 安全与不做事项

本项目是自动化稳定性和诊断工具，不是微信认证绕过工具。

明确不做：

1. 修改微信登录、登出或服务端认证逻辑。
2. 提取、复制、伪造或重放登录 Token、Cookie、二维码及会话凭证。
3. 通过注入或补丁绕过微信安全验证、风控或重新认证。
4. 关闭 macOS SIP、降低系统安全等级来强行注入微信。
5. 未经授权运行或复用第三方 EXE / DLL。
6. 在日志中保存聊天正文、联系人资料和敏感认证信息。
7. 在没有复现证据时宣称某个 Hook 能阻止微信退出登录。

允许的研究范围：
- 对有权分析的二进制进行静态结构审计。
- 识别 Hook API、依赖、入口和调用关系。
- 在自建测试程序中验证 Hook 行为。
- 使用系统公开接口观察进程、窗口和 UI 状态。
- 建立异常检测、告警、日志和自动化暂停机制。

---

## 11. 当前决策与下一步输入

### 当前决策

1. **Windows：** 作为候选 EXE 的第一研究环境。优先分析现有 Hook 文件，不从零重写。
2. **macOS：** 暂不放弃。优先使用外部观察 API，不把进程内注入作为第一方案。
3. **公共架构：** 采用跨平台事件模型和状态机，平台能力通过 Adapter 隔离。
4. **问题定位：** 先证明重新登录提示与哪些事件存在关联，再讨论是否需要任何 Hook。
5. **最终目标：** 自动化遇到登录异常时安全暂停、保留证据，完成正常认证后再恢复，而不是绕过认证。

### 等待用户提供的材料

- 原始 EXE（如果有权分享）。
- 已恢复的 Python 源码或 PYC。
- Hook 相关 DLL / PYD。
- 恢复后的完整目录结构。
- 已知的运行环境、版本和文件来源。
- 如果方便，提供原程序的界面截图或功能说明；不要提供账号密码、二维码或会话凭证。

在实际文件到达之前，不预判它使用了 `SetWindowsHookEx`、Frida、Detours 或其他具体技术。

---

## 12. 官方技术参考

### Windows

- [SetWindowsHookExA — Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowshookexa)
- [Hooks Overview — Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/winmsg/about-hooks)
- [Using Hooks — Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/winmsg/using-hooks)
- [UI Automation Overview — Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-uiautomationoverview)

### macOS

- [Hardened Runtime — Apple Developer](https://developer.apple.com/documentation/security/hardened-runtime)
- [Disable Library Validation Entitlement — Apple Developer](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.disable-library-validation)
- [AXObserverCreate — Apple Developer](https://developer.apple.com/documentation/applicationservices/1460133-axobservercreate)
- [AXObserverAddNotification — Apple Developer](https://developer.apple.com/documentation/applicationservices/1462089-axobserveraddnotification)
- [NSWorkspace — Apple Developer](https://developer.apple.com/documentation/appkit/nsworkspace)
- [NSPasteboard.changeCount — Apple Developer](https://developer.apple.com/documentation/appkit/nspasteboard/changecount)

### Python / 动态分析

- [PyInstaller Operating Modes](https://pyinstaller.org/en/stable/operating-mode.html)
- [PyInstaller Usage](https://pyinstaller.org/en/stable/usage.html)
- [Frida JavaScript API](https://frida.re/docs/javascript-api/)

---

**文档维护规则：** 本文是 AI WeChat 的 Hook 与会话异常诊断研究入口。后续取得实际文件后，先补充证据和审计结论；只有经过测试的实现才进入工程代码。不要把研究假设直接升级为产品行为或安全承诺。
