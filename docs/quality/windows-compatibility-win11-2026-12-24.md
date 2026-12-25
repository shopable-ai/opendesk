# OpenDesk 2.23.2 · Windows 11 x64 真机验收

2026-12-24，主机 `ssh win11`，Windows 11 10.0.26200 AMD64。最终批次为 **final24**。[兼容性清单](windows-compatibility.md)所列窗口、输入、对话框及五款应用的限定场景通过。TimeReview 仅验证禁用菜单，语音接收器仅验证不可配对提示与本机自测，录屏器仅验证不可用提示与设置取消。**发布质量门禁仍有失败**，本批供 Windows x64 本地试用和回归。未做签名、公网发布、软件安装、外部账号操作或屏幕录像。

## 交付与版本识别

源码根目录简称 R，`R/.runtime/tests/windows-compat/win11-20261224-2001/` 简称 D，复核目录 `D/closeout-01/` 简称 C。下文证据路径以 D 为基准，源码和正式测试路径以 R 或 Windows 构建副本的 `src/` 为基准。未标目录的验收用 PowerShell 和辅助 JS 脚本位于 D，Windows 上对应 W 根目录。最终包只取 `Win11-final24/`，四个独立应用在其 `Apps/` 目录。两级均有 `SHA256SUMS`。使用已有 WebView2 Evergreen Runtime 的 Windows 11 x64 环境。主包完整解压到新目录，保留 `ui-host/` 和全部资源，运行 `OpenDesk/opendesk-desktop.exe`。从托盘「本地应用 → 添加本地入口…」选择原始快捷栏 ZIP，核对 `com.opendesk.prompt-shortcuts.dev` 和最低运行时 2.23.1。独立包分别解压到不同目录，启动各自的 `opendesk-desktop.exe`。本批不提供安装器、文件关联、自动更新或签名资格。

| 包 | 版本 | SHA-256 前 16 位 | 实测边界 |
|---|---|---|---|
| OpenDesk | 2.23.2 | 3ded8e8a7f2b2cb9 | 最终 ZIP 全新解压，558 文件逐一匹配构建清单，托盘运行 |
| Prompt Shortcuts | 1.2.0-menubar.8 | 399957643a6f679f | 主包内登记本地 ZIP，20 文件与来源逐个比对 |
| AI Assistant | 0.6.1 | 7003f070d19d29cb | `ai-assistant/` 538 文件一致。本机草稿与窗口生命周期 |
| TimeReview | 0.4.3 | 238adbc8044e5e81 | `timereview/` 576 文件一致。Windows 禁用项与退出 |
| Voice Input Receiver | 0.13.1 | 2e67b2e9318d3e0f | `voice-input-receiver/` 554 文件一致。连接提示与面板文稿 |
| Screen Recorder | 0.13.13-dev | 6d26244c48a657c4 | `screen-recorder/` 547 文件一致。录制不可用、设置与取消 |

**源码**　构建机使用 `D:/OD-20261224-1840/compat-2001/src`，父目录简称 W。基于 `9ac48b3d7563fb340802a561aebf37129c745d36` 加未提交改动。D 的 `final-source/SHA256SUMS` 记录 66 个关键文件，非完整仓库。此轮保留并行任务的本地 2.23.3、AI 0.6.2 和窗口外观改动。源码当前状态、早期同号构建和最终包需按哈希区分。历史 `verified`、`shipped`、`rcwin`、`gold24` 及 `Win11-Delivery/` 均非最终交付。

**源码差异**　复核开始时 master 与本地 origin/master 均为上述提交。`before.txt` 的 112 项状态仍在，`C/status-start.txt` 共 174 项，新增 62 项包含并行修改。`final-source/` 中 66 项逐一匹配 W/src，和复核时的 R 相比有 10 项不同，见 `C/source-delta.json`。例如当前 WebSurface.cs 含并行外观修改，应从冻结副本复核本批修复。未将本地整树同步回真机。

**构建和实际加载**　`final-evidence/distribution-provenance.json` 记录 dirty、win-x64、版本和工具链。`final24-build.log`、`final24-app-log/` 和 `final24-files.sha256` 均在 `final-evidence/`。构建使用 Go 1.25.13、.NET SDK 8.0.428，产物生成于北京时间 22:24:24。六份 `app validate` 均报告兼容。`apps-final24.ps1` 对快捷栏使用 `W/../payload/OpenDesk-Prompt-Shortcuts`，录屏器使用 `W/../screen-recorder-win`，其余使用 `W/src/apps/`。快捷栏实际导入的是 `W/Final-x64/` 下核验过的 ZIP。独立应用用 `app build --target windows` 构建，两轮执行来自 `W/FinalApps/<应用>/`，没有从独立 ZIP 再解压启动。主包托盘运行自 `W/FinalClean/OpenDesk/`，框架专项使用 `W/final24/opendesk.exe`。证据见 `final-tray/tray-final24/loaded-*.json` 和逐个应用的进程日志。宿主使用正常构建，未交付诊断 DLL。

**交付复核**　`final-tray/pack-final.log` 记录构建、封包和主包解压结果。新增 `C/windows.sha256` 是通过 SSH 在会话 0 只读获取的完整文件清单。`C/inventory.json` 核对了真机与本地六包及两级校验文件，主包与构建、全新解压两个目录各 558/558，独立包解压后的相对路径集合和 SHA-256 与各自实测目录共 2,215/2,215 一致。快捷栏以安装时留存的 `final-tray/tray-final24/registered.txt` 逐项核对 20/20，`final-tray/tray-final24/events.txt` 两次入口脚本摘要一致。另核对 29 份 Windows 脚本、各 App Builder 载荷清单及六个入口。各包均未声明私有原生扩展。`final-verified.json` 与 `final-checks.json` 的包和录制数据相同，后者增加业务核验。未重建或替换 final24。

| 构建文件 | 最终 SHA-256 |
|---|---|
| opendesk-desktop.exe | `4bb5c6e126080c2f112d5e4ced47e4a9c0603dd91e99ead35ee515a7c8a8dcfe` |
| opendesk.exe | `2c4121240f24f5cf7895d7f750bb5c3430d683e71a012cc3670e3aef5e138696` |
| ui-host/opendesk-ui-host.dll | `cde9622bfb4c55bd482a3989d4b3fd3f73029d760aa29d44dfb970a620cb4d75` |
| ui-host/opendesk-ui-host.exe | `52dfa2ca9cb9f27172a2dc3c4dac03e9af617976c76569e5bcefaa35c13dee9c` |

## 修复前后的证据

1. **Dialog 确认无响应，已修复。** 原候选 `rcwin` 的桌面、CLI、DLL 哈希前缀为 `2eda8a33 / 224aebe6 / 8f7f7cec`。Enter 和实点确认都停在首窗，WM_CLOSE 可返回 false。诊断日志显示 WebView2 已发 ready，未收到按钮或按键消息。故障发生在固定桥接脚本注册的回调，早于 Go 事件校验和 `automation/dialog.go`。保持页面限制并单独改变 WebView2 脚本开关后，七步均通过。先用 `tests/runtime-api/windows-dialog-confirm.js` 复现，再改 `pkg/customui/winhost/WebSurface.cs`，允许宿主桥接回调，展示时聚焦输入框或默认动作。页面前置 CSP 仍为 `script-src 'none'`，保留标记校验和宿主对象限制。`tests/custom-ui/tools/native-host-smoke.cjs` 的完整模式直接注入页面脚本，验证它不能改写控件。前证据在 `gold-evidence/{dialogNo,dialogClick,dlgInspect,dialogRed,dlgtrace,dialogTestB}.txt`。最终证据在 `final-evidence/finalActions.txt`、`final-evidence/final-dialog/dialog{0..6}.png` 和 `final-evidence/final-ui/full.log`。
2. **实点有事件但零动作，已修复。** `gold-evidence/rc-recorder/` 出现 `action-target-invalid`。之前用 UIA 物理边界加偏移直接比较逻辑点击坐标。保留原始鼠标物理点，在 `automation/recorder_actions.go` 先校验物理命中与已验证的映射，再核对逻辑坐标。缺失或矛盾的映射继续拒绝。涉及 `recorder.go`、`recorder_target_windows.go`、`recorder_uiohook_bridge.c` 和 `recorder_internal_test.go`。红绿记录见 `gold-evidence/action-{before,after}.log`。最终一次实点命中 HWND 8521606、UIA 按钮 101，物理 (215,303) 对应逻辑 (143,202)，计数 1。三个原始事件对应一个 ready click，语义 verified，问题列表空。原始数据 1692 字节，SHA-256 为 `b63c48449296b46d7cc10a0f9dc169745b45a713dcd8be617b7880ee9967b972`。manifest 与 actions 均匹配。接收和落盘各 3，过滤 1，迟到 1，丢弃 0。见 `final-recording/recordings/`、`final-window/finalClick.txt` 和 `final-checks.json`。
3. **录屏器取消设置后应用退出，已修复。** `gold24` 中「高级工具箱 → 保存设置 → 取消并关闭」出现 `FloatingWindow.updateControl: INVALID_STATE: window is closed`。输入框失焦验证排队的控件同步与原生关闭竞争。见 `final-evidence/app-gold/screen-recorder/failureA.png` 和 `final-evidence/events.ndjson`。先在 `automation/floating_window_test.go` 复现，再在 `automation/floating_window_controls.go` 检查同一原生窗口的关闭完成信号，丢弃过期队列及此时的无效状态错误。仍上报存活窗口错误，公开 updateControl 契约不变。`final-evidence/sync-before.log` 红，`final-evidence/sync-after.log` 连续三次绿。重建整个运行时及四个应用后从原入口两次取消，两次应用均保持可用。
4. **前序兼容修复的本批复测。** `automation/window_manager.go` 复用枚举回调，旧版耗尽记录见 `repeat-long.log`。应用温和关闭在 `automation/app_backend_windows.go`，进程树、剪贴板与路径改动在 `automation/command_windows.go`、`automation/clipboard_text_windows.go`、`automation/path.go`，实例租约在 `cmd/opendesk/script_instance.go`。托盘与 AI 重开涉及 `pkg/appshell/native_windows.go`、`pkg/customui/session.go` 和 `apps/ai-assistant/controller.js`。TimeReview 处理 Windows 不可用项。完整核验文件清单以冻结快照为准。
5. **UIA 物理边界，150% 单屏复验通过。** `live-evidence/ax-red/window.log` 的 EDIT 实际为 [208,191,584,32]，Win32 为 [312,287,876,48]。`automation/accessibility_backend_windows.go` 在 UIA 工作线程设置并恢复 DPI 感知。相同 `tests/runtime-api/windows-uia-physical.js`（摘要前缀 `f9fed033`）在 final24 返回两组一致的物理边界。`final-window/final-window-again/fixture/window-uia-physical.log` 和 `final-window/finalClick.txt` 分别证明边界与命中。历史超时单独保留。

## 框架验收矩阵

控制台会话 1，单屏 3360×2100，工作区 3360×2028，150% 缩放，逻辑 2240×1400。SSH 会话 0 的 WinDisc 1024×768 仅用于非交互测试。临时独立桌面用于协议和快捷键冲突测试。真实输入串行执行，空闲、未锁屏并复核前台、PID 和命中后才操作。截图限测试窗口。原始环境见 `gold-evidence/session.txt`、`evidence/dpi-last.txt`（先前拓扑）和 `final-window/final-window-again/fixture/environment.json`（本轮 OS/架构）。`final-evidence/final-ui/permissions.json` 记录 CLI 的 ui-automation 为 READY，同完整性级别的合成夹具是这里的测试边界。

| 兼容性项 | 结果与判断 | D 下的证据 |
|---|---|---|
| WIN-WINDOW-001 | **通过**。18/18，覆盖身份、等待、聚焦与子控件、位置尺寸、负坐标、最小化、最大化、还原、置顶、前台、正常与无响应关闭、失效目标。另有 2,100 次枚举、同名歧义、温和关闭及最终完成标记。慢窗口超时后仍然存活并自行退出。 | `final-window/final-window-again/window.log`、`final-window/final-window-again/fixture/window-manager-summary.json`，`final-evidence/grace-final24.log` |
| WIN-DPI-001 / WIN-UIA-001 / WIN-DISPLAY-001 | **单屏通过**。Win32 与 UIA 的 EDIT 物理边界均为 [312,287,876,48]。按钮命中见上文。目标选择 27、无障碍 5、生命周期 3 项通过。其他 DPI 和多屏未测。 | `final-window/finalWindowAgain.txt`、`final-window/finalClick.txt`、`final-evidence/contracts-final24/{window-target,accessibility,accessibility-lifecycle,windows-displays}.log` |
| WIN-REC-001 | **通过指定范围**。Recorder 契约 25 项、生成 98 项及真实合成夹具点击通过。关闭键盘内容采集。未测试跨显示器拖拽和真实敏感输入。 | `final-evidence/contracts-final24/recorder*.log`、`final-recording/` |
| WIN-HOTKEY-001 | **通过**。实按 Ctrl+Shift+F23 回调恰好一次。独立桌面同进程与跨进程冲突均返回 ALREADY_REGISTERED。交替注销和全部注销，正常退出、故意报 EXPECTED_TEARDOWN 后均能再注册。后者 exit 1 为测试预期。 | `final-window/finalRec.txt`、`final-evidence/final-ui/hot.log`、`final-evidence/final-ui/hot/{first,second,after,error,again}.log` |
| WIN-CUI-002 | **通过指定范围**。两行中文显示完整。默认确认 Enter、默认取消 Enter、Esc、实点确认、实点取消、关闭、重新打开再确认依次为 true、false、false、true、false、false、true。UIA 焦点符合默认动作。浮窗边界、工具栏文字、WebView2、通知更新和关闭、非法参数及禁用 UI 错误通过。 | `final-evidence/finalActions.txt`、`final-evidence/final-dialog/`、`final-evidence/finalSuite.txt` 和 `final-evidence/final-ui/` |
| WIN-DIST-001 | **通过**。仓库外中文空格路径、CLI 启动、资源闭包、原生宿主发现、缺宿主明确失败及恢复启动均通过。 | `final-evidence/final-ui/portable-distribution.json`、`final-tray/finalClean.txt` |
| WIN-COREIO-001 | **通过指定范围**。命令、文件、JSON、路径、锁竞争和崩溃恢复、回环下载、隔离站 Unicode 文本剪贴板与锁后恢复通过。取消和超时分别返回 CANCELED 与 TIMEOUT，子进程均未逃逸。 | `io-final24.log`、`io/rerun.sh`。未使用网络共享或公网下载 |
| WIN-CAPS-001 | **通过指定范围**。20 组查询无错误，15/15 断言。`Screen.startRecording`、选区和音频调用验证拒绝，未生成视频。按 PID 点击同步拒绝。富格式仅查声明，触摸仅查方法存在，未注入输入。温和关闭另有实测。 | `final-evidence/caps-final24/{snapshot-20261224-142626-154,regression-20261224-142628-695}/{run.json,stdout.log,stderr.log}` |

WIN-CUI-001 保留历史 Windows CI 的图标路径测试结论，本批未重跑该矩阵。`final-evidence/contracts-final24/host.log` 和 `final-evidence/contracts-final24/protocol-smoke.json`为本批 hosted-deterministic 通过记录。`final-evidence/contracts-final24/protocol-smoke-error.json` 时间为 20:46，来自脚本批量复制的旧失败。22:25 的完整协议结果另见 `final-evidence/final-ui/full.log`。`toast.js` 检查的是 OpenDesk 自有通知，浮窗、通知及工具栏文字的断言和协议不能代替其他 DPI 的视觉确认。

**能力脚本身份纠正**　`final-evidence/caps-final24/` 中两个 `*-run.log` 因固定值不符被拦截，两个 `*-final.log` 记 exitCode 1。采用 `*-verified.log` 所指的两个独立运行目录，外层 `run.json` 记录 PID 16692、18248 和真实 final24 CLI，内层 `tests/runtime-api/windows-caps-regression.js` 的 binary 元数据却仍为旧路径和 `68e55b01…`。仅在新测试副本按外层已验身份修正该字段和隔离目录，保留拒绝分支、断言与原始日志。`C/caps-review-20261224-2254/` 下 `snapshot-20261224-145417-144/`、`regression-20261224-145420-037/` 的 `run.json` 与 `stdout.log` 记录 PID 8264、19068，均加载 `2c412124…`，退出 0，20 组查询、15/15 和零 MOV 再次确认。两支脚本是专项副本，五条选自正式 JS 测试，十条为专项断言。对照 `docs/api/{app,audio,screen,mouse,clipboard}.md` 和 `tests/runtime-api/unit/{audio,screen,mouse}.test.js`，未执行整个 Runtime API catalog。

**重试记录**　早期 `gold-evidence/gold-window/window.log` 停在移动和缩放后，约 84 秒后只结束本任务 CLI。再次执行遇 UIA 请求超时，见 `final-evidence/gold-window-again/fixture/window-uia-physical.log`。最终同入口全部完成，先前偶发卡顿的根因仍未确定。恢复宿主后启动窗口曾超时，见 `gold-evidence/gold-ui/portable.log`，同批续测 `gold-evidence/gold-port/portable-distribution.json` 与 final24 均通过。热键后前台变化，保护条件中断输入，重新核对后单独运行 `finalClick.ps1`。保留 `final-window/finalRec.txt` 的中止记录。

## 五款应用的真机操作

| 应用与实际 PID | 同入口复测结果 | D 下的证据 |
|---|---|---|
| 提示词快捷栏，主进程 18160，主 UI 15304，子进程 4400 → 18480，UI 2768 → 5060 | **通过**。使用 Shell_NotifyIconGetRect 核对图标与主进程。预览核对名称、版本、本地 ZIP 来源，安装后登记一条。冷启、再次点「OpenDesk → 提示词快捷栏」和重开均为一条竖栏、零个管理器。热唤回 PID 和 HWND 9634812 不变，日志有 second-instance。关闭后正常重建。 | `final-tray/prod24*.txt`、`final-tray/tray-final24/` 的 preview、detail、installed、cold、warm、edit、saved、reopen 截图，以及 entries、registered、loaded、events 和词库记录 |
| AI 助手，16700 → 16248，UI 18752 → 16612 | **通过**。向自有 composer 实际键入「本机草稿甲 QA-246 乙」。编辑、托盘唤回、隐藏重开、重启、再次唤回共五次匹配 14 字符。事件仅创建会话和保存一次草稿，发送请求为零，两轮退出 0。 | `final-apps/finalAssistant.txt`、`final-apps/app-final/ai-assistant/`。早期 UIA SetValue 未留存见 `gold-evidence/rcAI.txt` |
| TimeReview，19972 → 15412 | **通过降级行为**。两轮均明确显示 Windows 暂不支持活动采集，8 项禁用，唯一可操作项为退出，均正常退出 0。 | `final-check/finalTime.txt` 和 `final-check/app-final/timereview/tray-{A,B}.png` |
| 语音接收器，5008 → 9912，UI 17944 → 17208 | **本机自测通过，配对受阻**。托盘点「连接手机」显示「手机配对不可用」。打开「文稿与缓存 → 测试与缓存 → 运行自测」，面板文稿两次读回成功，中英文、表情、Markdown 和末尾换行一致。UIA 去掉 CR 后长度为 56 个 UTF-16 单元。两轮退出 0。 | `final-apps/finalVoice.txt`、`final-apps/app-final/voice-input-receiver/{notice,voiceWindow}-{A,B}.png`。未采集连接凭据 |
| 录屏器，10828 → 6068，UI 14720 → 9580 | **提示和取消通过，视频录制不支持**。「录制不可用 · 检查引擎」，开始和暂停禁用。两轮均从独立桌面入口启动，实点高级工具箱、保存设置、取消并关闭，主窗仍存活，再从托盘退出。第二轮启动较慢，首次查找过早，等自有宿主出现后沿用同一 PID 完成。第二轮重新取得的进程句柄未返回退出码，两份运行 summary 均 succeeded。 | `final-tray/finalScreen.txt`、`final-tray/finalScreenB.txt`、`final-tray/app-final/screen-recorder/` 的设置截图、after-A/B 和两份运行摘要 |

**快捷栏逐字检查**　独立 WinForms 测试进程维护文本「OD-ABCD-正文」、焦点及选区「ABCD」。先保存原剪贴板，再实点总结、润色、下一步。顶端进入管理器新增「本机验收」，正文为「第一行内容」换行「第二行内容」。保存后管理器仍开时立即点新按钮一次，关闭管理器后再点四个，退出重开后再点四个。合计 **3 + 1 + 4 + 4 = 12** 次全文匹配，草稿、选区和焦点均保留。四批均验证恢复原剪贴板，无粘贴或发送。第二次保存剪贴板时测试程序复用了静态字典，报重复键 13，未开始该批点击。改由独立进程 `prod24After.ps1` 完成。保存与重开词库字节相同，两次应用运行均 succeeded，无 DUPLICATE_ID。竖栏按钮「下一」为词库配置的短标签，UIA 全名为「下一步」。当前窄栏系统标题显示省略号。

**实载与视觉复核**　桌面主进程按实际路径与哈希核对。快捷栏四次加载快照包含 UI EXE 和 DLL，AI、语音两轮均有模块哈希。TimeReview 仅有托盘进程。录屏器 A 有模块哈希，B 的续测有父子 PID、路径、控件及运行摘要，未逐模块重取哈希。B 的磁盘文件已独立比对。见 `C/evidence.json`。两轮 `script_snapshot.js` 和运行摘要中的脚本哈希均与交付包 `app-mode/native-app.js` 一致，前缀 `6635adebaf1e12d5`。`C/inputs.json` 还核对了 26 份运行日志的脚本哈希，包括故意异常退出的热键用例。复核只读已有截图，未重放桌面输入。

| 150% 下复核的画面 | 观察和边界 | 截图路径 |
|---|---|---|
| 确认框 | 两行中文和两个动作完整，默认焦点框随动作切换 | `final-evidence/final-dialog/dialog{0,1}.png` |
| 快捷栏与管理器 | 初始三个按钮，保存后新增第四个，重开仍有四个，中文编辑区保留换行，底部保存可见。窄栏标题省略 | `final-tray/tray-final24/{cold,edit,reopen}.png` |
| AI / TimeReview | 重启后草稿仍在输入区，TimeReview 禁用提示与退出项可辨 | `final-apps/app-final/ai-assistant/restarted.png`、`final-check/app-final/timereview/tray-A.png` |
| 语音 | 配对不可用提示和自测确认可见。文本区可滚动，末尾换行由读回判断 | `final-apps/app-final/voice-input-receiver/{notice,voiceWindow}-A.png` |
| 录屏器 | 保存设置页可见前缀、取消和应用，取消后仍显示录制不可用 | `final-tray/app-final/screen-recorder/{B-保存设置,after-B}.png` |

## 门禁与风险判定

`G` 表示 `D/final-check/check-final24/`。`G/status.txt` 是分项退出码，`final-evidence/contracts-final24/status.log` 包含另一组 JS、宿主和审计结果。仅凭最外层脚本返回 0 会漏掉内部失败。

| 状态 | 观察和证据 | 判定或最小解阻条件 |
|---|---|---|
| 通过 | `G/gofmt.log` 为空，`G/build.log`、`G/packages.log`、`G/automation.log`、`G/vet.log`、`G/lease.log` 对应退出码均为 0。检查范围见 `check-final24.ps1` | 格式仅覆盖指定文件。8 个包测试和 vet、定向 automation、脚本实例租约通过。`gold-evidence/check-gold24/automation.log` 的文本跟踪首败保留，同目录 `text-repeat.log` 三次及 `automation-repeat.log` 同组复跑通过 |
| 通过 | `C/targeted-pwsh.log` 中关闭后同步、物理转逻辑、双坐标校验各过三次。`C/menu.log` 的快捷栏 ZIP 菜单模拟 6/6 | 白盒与模拟只作补充。Windows 实点及剪贴板结果单列于上表 |
| 失败 | `G/go-all.log` 共 19 个失败包、72 条顶层失败，连同子测试为 102 条。根包 setup 失败计入包数 | `C/evidence.json` 列出包、顶层名称和本轮定向重现项。各组解阻条件见下表 |
| 失败 | `G/vet-automation.log` 报 `automation/file_handle.go:190` 的 Seek 签名及 `automation/accessibility_uia_windows.go:826`、`automation/display_windows.go:82–83` 的 unsafe.Pointer | 分别审查接口兼容性、COM 和 Win32 指针生命周期，保留 `go vet ./automation` 检查。现有警告不足以解释 84 秒卡顿 |
| 失败 | `final-evidence/contracts-final24/audit.log` 有 7 条格式异常、85 个未分类项、两项 MOVE_TOOL 源文件残留，当前 442 对预期 355。缺 `tests/runtime-api/single/window-app-watch.js`，单入口文档与清单不同 | 核清源文件归属、补齐审阅和入口对照后在独立副本运行 `node scripts/audit_test_architecture.js`。不得仅改预期数字 |
| 受阻 | Windows 后端缺活动采集、视频录制和手机配对，当前仅有禁用或不可用提示的证据 | 后端明确支持后，在专用测试环境分项验证。配对需授权设备与账号，录屏需获准的合成画面。操作录制不证明视频录屏 |
| 未测 | 其他缩放、双屏、混合 DPI、负原点显示器、ARM64、网络共享、长期资源稳定性、新托管 CI、签名、真实模型发送、实际触摸及硬件输入 | 各需对应显示拓扑、机器、测试共享目录、持续监测或授权环境。现有单屏负 X 窗口测试不能外推到负原点监视器。软件安装、微信、代理和 mirror 排除在此次范围外 |

### 失败归因与复现范围

`evidence/check-verified/`、`gold-evidence/check-gold24/`、G 的 `go-all.log` 失败包与顶层测试名集合相同，三份 `vet-automation.log` 摘要相同。D 根目录最早的 `go-all.log` 有 77 个顶层失败，包含上述 72 项。五批审计从 `logs/contracts-final/`、`live-evidence/contracts-shipped/`、`evidence/contracts-verified/`、`gold-evidence/contracts-gold24/` 到 `final-evidence/contracts-final24/`，每份 `audit.log` 的 94 条诊断逐行相同。历史重现说明问题早已出现，仍须按故障本身判断影响。未确认本次修复给六包已验功能带来新增回归。

下表各组可在 **W/src 会话 0 的隔离测试环境** 用 `go test -count=1 -v ./<包> -run '<测试名>'` 定向定位。从 `G/go-all.log` 提取包名时去掉 `opendesk/` 前缀，根包直接使用 `.`。完整失败测试名见 `C/evidence.json`，实跑命令见 `C/targeted.ps1`。本轮重跑的 10 项顶层失败均保留在 `C/targeted-pwsh.log`。涉及账户、真实外部服务或权限变更的分支不在本次重跑范围内。

| 范围 | 事实及影响 | 最小下一步 |
|---|---|---|
| 根包、离线依赖 | `main_script_source_test.go` 依赖的 `purego v0.8.0.mod` 在离线源缺失，测试未进入执行 | 按锁定版本补齐离线模块并重跑根包，不能依据构建通过判定根包通过 |
| `automation` 四项均重现 | 模拟 `.app` 以带点字符串查询 bundle ID，Windows 按名称处理。`docs/api/ui.md` 的公开事件不含 `hide`，测试要求订阅它。两项模拟模式测试将 WinDisc 解析为数字，Windows 实际不支持切换模式 | 用显式身份、分开内部隐藏与公开事件、提供可控显示 ID 复测。真实 PID 温和关闭、隐藏后唤回及显示枚举各有独立证据，未改显示设置 |
| `pkg/nativeextension` | 四项 `TestWindowsCallApp` 子进程退出 3221225794（0xC0000142），未到达正常处理、异常退出、取消和派生限制断言。另有发现路径及符号链接测试失败。六包均未声明该依赖 | 保留 Windows 私有扩展启动风险。专项比较同一合成夹具在相同用户、会话及最小环境下的直接启动与 CallApp，核对加载错误。没有据此判定用户桌面调用成功或失败 |
| `internal/recorderbundle` | 两项重现。内嵌 `assets/localization.js` 摘要前缀 `cdf5036b`，`apps/opendesk/localization.js` 和主包 `app-mode/localization.js` 为 `2263620b`。源码树另含 `link_app_install.go`，分发目录未夹带该文件 | 对齐内嵌与正式资源并复核次级控制台入口和源码归属。录制点击成功只证明事件和动作链。见 `C/support.sha256`、`C/windows.sha256` |
| `internal/timereview`、`internal/packagecli`、`pkg/flowinstall`、`pkg/http`、`pkg/licensing`、`pkg/mcpserver` | 私有目录、文件权限、重命名或文件授权断言失败。Windows 返回的 0666、0555 等模式位不能证明实际 ACL 有效或过宽。TimeReview 的队列也要求私有目录 | 在隔离测试目录核对所有者、ACL、跨用户读写及重命名结果。不得跳过生产检查或恢复活动采集 |
| `internal/localagent`、`internal/browserai`、`pkg/desktopvision` | Windows 工作区租约不可用，部分子进程发现、启动环境与可执行夹具断言失败。与已通过的脚本实例租约分属不同实现 | 需 Windows 工作区锁支持和可运行的本地模拟子进程。AI 草稿测试未调用 Agent 或模型 |
| `cmd/opendesk`、`pkg/execution`、`tests/execution` | 隔离 HOME、模拟商城、临时工作目录释放、监听冲突文本、JSON 路径转义、含括号的环境变量名及 artifactDir 断言失败 | 用 Windows 路径及可控环境夹具，解码后比较 JSON，核对退出顺序和结构化错误。商城用例不能代替本地 ZIP 导入 |
| `internal/macosbundle`、`tests/mcp/tools/stdio-smoke`、`tests/runtime` | 包路径和签名期望、直接执行 .sh 及 Darwin 线程静态检查失败 | 在对应平台核对路径、签名和线程归属，为 Windows 提供等义可执行夹具 |

## 复核与复现

### 本地只读复核

从 R 执行。以下命令需要本机保留的 D 证据和 Python 3.9 或更高版本，勿用 `-O`。脚本核对通过条件和已知失败，校验成功表示归档与记录一致。`C/SHA256SUMS` 只覆盖本次复核目录内的文件。

~~~sh
set -e
D="$PWD/.runtime/tests/windows-compat/win11-20261224-2001"
C="$D/closeout-01"
python3 "$D/verify-final.py"
(cd "$D/final-source" && shasum -a 256 -c SHA256SUMS)
(cd "$D/Win11-final24" && shasum -a 256 -c SHA256SUMS)
(cd "$D/Win11-final24/Apps" && shasum -a 256 -c SHA256SUMS)
python3 "$C/verify-inventory.py"
python3 "$C/verify-evidence.py"
python3 "$C/verify-inputs.py"
python3 "$C/verify-docs.py"
(cd "$C" && shasum -a 256 -c SHA256SUMS)
~~~

重新采集真机清单须先确认会话和任务归属，再在 R 使用新文件。`C/inventory.ps1` 只读取 W 的指定树、脚本和 66 个源码路径。`C/support.ps1` 另核对夹具、辅助脚本和部分 API 文档，`C/support.sha256` 中的相对路径以 W 为基准。

~~~sh
list=$(mktemp "$C/inventory.XXXXXXXX")
ssh -o BatchMode=yes win11 'powershell.exe -NoProfile -NonInteractive -Command "& ([scriptblock]::Create([Console]::In.ReadToEnd()))"' < "$C/inventory.ps1" > "$list" && python3 "$C/verify-inventory.py" "$list"
~~~

### Windows 非交互复测

W 已有冻结构建副本和离线工具链。用 `D:/OD-20261224-1840/pwsh/pwsh.exe`（7.7.1）启动 PowerShell 7。系统 Windows PowerShell 5.1 对 `env.ps1` 的加载被执行策略阻止，见 `C/targeted-ps51.log`。使用原有 pwsh 后执行成功，未修改系统策略。`C/targeted.ps1` 为带独立临时目录、命令和分段退出码的实际脚本。关键命令如下，需逐条查看退出码。

~~~powershell
$c = 'D:/OD-20261224-1840/compat-2001'
. "$c/../env.ps1"
Set-Location "$c/src"
$exe = "$c/final24/opendesk.exe"
if ((Get-FileHash $exe).Hash -ne '2c4121240f24f5cf7895d7f750bb5c3430d683e71a012cc3670e3aef5e138696') { throw 'Check batch' }
go test -count=3 ./automation -run '^Test(FloatingWindowControlSyncAfterNativeClose|RecorderWindowsClickValidatesBothCoordinateSpaces|RecorderPhysicalMouseInputMapsToLogicalDisplay)$'
go test -count=1 ./automation -run '^Test(AppJSBindingLifecycleAndMultiProcessGrouping|CustomUIInternalAppWindowHiddenDispatchesPublicHide|ScreenSetDisplayMode.*)$'
go test -count=1 ./pkg/nativeextension -run '^TestWindowsCallApp'
go test -count=1 ./internal/recorderbundle -run '^Test(GeneratedJavaScriptMatchesCanonicalSources|OfficialAppSourceTreeContainsNoGoSource)$'
~~~

- `check-final24.ps1` 记录格式、构建、8 包、定向测试、vet、租约和 `go test -p 3 -timeout 150s ./...` 的原始参数。只在新隔离副本运行全组，避免旧输出冲突。`contracts-final.ps1` 必须指定 `-stage <全新批次> -dist "$c/final24"`，默认值指向旧包。该脚本会在源码副本生成共享审计输出，须在新的工作副本运行并读回 `status.log`。
- 能力复核在 R 调用 `batch="caps-review-$(date +%Y%m%d-%H%M%S)"`，随后 `python3 "$C/prepare-caps.py" "$batch" && bash "$C/run-caps.sh" "$batch"`。仅用于本次固定 CLI，按新目录校验运行路径和脚本摘要。必须看 `run.json`、两份 stdout、20 组 errors 为空、15/15 和 `movCount=0`。
- I/O 从 R 调用 `sh "$D/io/rerun.sh" 'D:/OD-20261224-1840/compat-2001/final24/opendesk.exe'`。省略实参会误用 candidate1。只用会话 0、隔离剪贴板站和回环地址。验收包含 locked copy/paste 约 7,049/7,067 ms、解锁后内容不变及恢复，取消与超时均需 `escaped=false`。

### 交互复测条件与故障预案

1. **先确认所有权。** SSH 会话 0 没有用户托盘。重新检查当前会话、输入桌面、锁屏、空闲、前台 HWND/PID 和 W 任务进程路径与哈希。本次只读状态见 `C/ssh-condition.txt`、`C/session-probe.log`。22:52 会话 1 未锁屏，空闲 403,875 ms，前台 WindowsTerminal。临时低权限探针任务已注销。23:04 在会话 0 复查，W 下进程和关联计划任务均为 0，见 `C/cleanup.json`。锁屏或桌面繁忙时仅做非交互核对。使用独立测试 profile、AppData、WebView2 数据目录及合成输入。按 `live.ps1`、`ownedLive.ps1` 和各阶段脚本的空闲阈值检查，再逐步确认前台、目标 HWND、命中 PID 和控件。托盘同名时用 `Shell_NotifyIconGetRect`。用户接手或命中变化即停，不盲重放，先查上一步是否生效。
2. **窗口和对话框。** 在新的隔离源码副本根目录、解锁的低权限会话中复用上面的 `$c`、`$exe`，先核对 UI host、`W/window-fixture.exe` 与 `W/ax-fixture.exe`。窗口运行器固定写入当前工作目录的 `.runtime/tests/windows-compat/`，不要在旧证据目录执行。下列为核心命令，串行运行，通过窗口门禁后才执行下一条。Dialog 仅在本任务 ODDialogQA0–6 窗口依表操作。

~~~powershell
& pwsh -NoProfile -File tests/windows/window-manager/run-live.ps1 -OpenDeskPath $exe -FixturePath "$c/window-fixture.exe"
if ($LASTEXITCODE -ne 0) { throw 'Preserve window evidence' }
& $exe -ui -script tests/runtime-api/windows-dialog-confirm.js -console-mode script -timeout 2
~~~

3. **卡顿、超时或崩溃。** 立即停止输入并保留时间线、最后成功步骤和耗时、前台进程、PID/父 PID、窗口与焦点、命中对象、进程路径、构建哈希和本任务日志。先确认仍归本任务，再尝试正常退出。对无响应进程只处理本次自有夹具或 CLI。使用 `finalWindowAgain.ps1` 的新副本串行复测原入口，保留旧失败。要求 18 项均 passed、UIA、2,100 次轮询、live、歧义、温和关闭和总完成标记全部出现，并核对 JSON 摘要。遇设置取消崩溃，留存 summary、events 和取消前后自有窗口图，先重现 `TestFloatingWindowControlSyncAfterNativeClose`，再从同一菜单重走两轮。
4. **协议、热键与点击。** `finalPrivate.ps1` 在独立桌面调 `finalSuite.ps1`，需要 `W/../env.ps1`、Node、WebView2、`toast.js`、`hot-private.ps1` 和 `hot.js`。交互分支另需 `W/../gui.ps1`。`finalActions.ps1` 记录 Dialog，`finalRec.ps1` 配 `hot-hit.js`，`finalClick.ps1` 配 `point.js` 和 `click-rec.js`。在空闲桌面仅操作合成按钮 101，关闭键盘内容采集。若热键占用则记录冲突并停，注销本任务注册后检查可重注册，不抢占其他进程。
5. **托盘与剪贴板。** Setup 阶段从 `W/FinalClean/OpenDesk/` 启动主包。`prod24{Setup,Install,Hot,Save,After,Reopen,Exit}.ps1` 按括号内顺序对应本次验收，各脚本均需在新副本更换输出位置和本次身份。先安全保存剪贴板，再由独立进程逐字比较并验证恢复。保存失败不点击，发现外部更新不覆盖。遇到缓存重复键，保留已完成批次，从新测试进程续测未执行的动作。使用 `finalAssistant.ps1`、`finalTime.ps1`、`finalVoice.ps1`、`finalScreen.ps1` 时每轮新取进程身份。`finalScreenB.ps1` 仅为当时 PID 6068 的续测记录，禁止重放。若启动慢，按当前父子进程与窗口有界等待，不复用历史 PID。只能清理本轮进程和临时任务。应用结束记录见 `final-apps/finalCleanup.json`，两次链接运行 succeeded、重复 ID 为零。
6. **哈希偏差与重建。** 不符即停用该候选，保留原件，分开复核 ZIP、构建目录、解压或登记副本、实际加载模块及源码版本。查明前不改清单、不混用 `Win11-Delivery/` 和诊断 DLL。若同入口确认承诺功能缺陷，先保存失败回归，只同步相关文件到新隔离副本。以 `build.ps1 -Name <新批次>`、`packFinal.ps1`、`zip-final24.ps1`、`apps-final24.ps1`、`check-final24.ps1` 的新副本构建，替换全套批次名、输出目录和身份检查。运行时变动须重建所有依赖包。独立核对完整摘要，记录实载路径、PID 和自有窗口图后重验同一业务断言。原脚本中的固定目录、哈希与 PID 仅作证据，禁止直接覆盖原批次。
