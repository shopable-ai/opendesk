# Windows x64 HardwareKeyboard 本地草稿

只在已获授权的 Windows x64 实体控制台和本地 UIA 夹具中运行。使用 Python 3.11+ 和包含 `HardwareKeyboard` 的受信 Runtime。从源码构建本地夹具另需 Go 1.21+。运行前按[安装与状态](../README.md#windows-x64-安装与状态)核对便携包、已签名 WinUSB MI_02 驱动和当前账户的账本。保持该设备独占，本轮有未决按键时先保留现场并对账。

先在当前 PowerShell 按安装指南设置 `$env:OPENDESK_RUNTIME`，指向完整发行目录或指定候选内 `opendesk.exe` 的绝对路径。以下 PowerShell 命令均从 **OpenDesk 仓库根目录**运行。先选择 English (United States) 的 US 键盘。第一条命令查询设备，使用 UIA 和夹具读回核验空编辑框及设备绑定，发送零按键并跳过截图。第二条另开独占夹具，实际输入 `abc`，每步独立读回，功能对账通过后才采集整窗。

```powershell
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime $env:OPENDESK_RUNTIME
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime $env:OPENDESK_RUNTIME --send-keys
```

窗口出现后，若没有自动聚焦，点一下窗口内的编辑框。保持窗口在前台和原位，随后将键鼠交给本轮夹具。拼音测试请事先切到简体中文 Microsoft 拼音的中文模式，并配置能向 Win32 EDIT 交付 IMM 组合消息的版本。命令限定 `n → i → Space`，预期观察到 `n` 和 `ni` 两个组合态，最后提交「你」。出现候选或组合差异时停止并保留现场。

```powershell
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime $env:OPENDESK_RUNTIME --profile pinyin
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime $env:OPENDESK_RUNTIME --profile pinyin --send-keys
```

保留预置草稿和同进程切换会话时使用 US 布局。切换场景由夹具从空编辑器移到同一进程中带「预留草稿」的另一窗口，检查旧 HWND 请求被拒绝，两个草稿独立且都保持原值。两个场景都要求零物理按键。切换场景功能通过后先捕获竞争窗。收到 runner 提示时，只点击一次原窗口的空编辑框并继续保持键盘无输入。原窗口获得焦点后才采集第二张整窗。采集前后会重新核验草稿、选区、焦点、组合态和 Raw Input，额外的焦点变化或点击提交会使视觉采集失败。

```powershell
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime $env:OPENDESK_RUNTIME --seeded
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime $env:OPENDESK_RUNTIME --same-process-focus-loss
```

包中如含预编译夹具，运行命令可附加 `--fixture <draft-fixture.exe> --fixture-sha256 <已核对的 SHA-256>`。使用与最终 Runtime 一起提供的夹具 1.2。Runner 校验 PE 和摘要后启动本轮证据目录中的夹具副本。此路径无需 Go。

## 读回与复核

[普通 OpenDesk 脚本](draft.js)从当前前台窗口取得 PID、HWND 与实际可执行文件，用聚焦的 UIA AutomationId 和应用自己的 UTF-16 选区证实编辑器身份。HKL 标识目标 GUI 线程布局。公开 UIA `textInputState` 在 Windows 上为 `null`，AutomationId 和 HKL 无法证明 TSF profile 或 IME 组合状态。夹具直接记录 `WM_IME_STARTCOMPOSITION`、`WM_IME_COMPOSITION`、`WM_IME_ENDCOMPOSITION` 和 IMM 读到的组合、提交字符串。只走 TSF 且未向该控件交付这些消息的配置需要独立验证。

每一键都在同一个 JS execution 调用 `HardwareKeyboard.tap()`，核对序列、CRC、固件 ACK、应用读回和同设备 Raw Input make/break。Raw Input 记录键盘 MI_00 路径、设备句柄、扫描码、make/break 及 QPC；通过 PnP 父设备与唯一已注册的 MI_02 WinUSB 接口关联。QPC 是 OS 交付事件的观察时间。夹具同时要求 Runtime status 和 tap 的宿主设备标识一致。其他键盘只累计前台事件数量。验收核对 Enter 计数为零，夹具无消息发送控件。

Runner 为每次执行在 `.runtime/tests/esp32-usb-hid/windows-draft/` 下新建证据目录。`inputs.json` 记录命令、来源路径和 Runtime、runner、夹具与脚本 SHA-256。`observation.json` 记录实际加载的脚本路径和摘要、execution ID、实际窗口、UIA 和夹具版本。Runner 核对 `tap-*.json`、`raw-input.jsonl` 和独立的 `sample-final.json`，通过后写入 `function.json` 及其引用的回执摘要。可结合 `runtime/events.ndjson` 复核。功能失败时，保留现有回执和可取得的只读最终快照，`verdict.json` 的 `visualReview` 为 `not_run_function_unverified`。

正向草稿、预置草稿保护和双窗切换在 `function.json` 写入后启动只读视觉采集。`visual-capture.json` 将图片 SHA-256、实际 PID、HWND、标题、整窗范围和 UIA 编辑区几何，与功能回执及同一张图前后的夹具/UIA 快照绑定。视觉审阅以该清单为准，逐窗记录观察者、时间、图片摘要、实际读到的标题、编辑区文字或空白、焦点外观与裁切情况。标题里的文字不可用作编辑区读回。缺图、遮挡、裁切、错窗或与功能回执矛盾均不通过。采集成功时 runner 退出 0，视觉仍为 `operator_review_pending`。采集失败时 runner 退出 1，并保留功能通过的回执及视觉失败原因。默认预检通过时标为 `not_requested_for_preflight`。

夹具的模拟提交按钮只记录本地尝试。`sample-final.json` 的每个会话独立保留次数和 QPC 事件，`verdict.json` 回填这些观测值。通过用例同时要求本地提交尝试、应用 Enter 消息和物理 Enter 边沿为零。

结果未知、取消或读回不一致时，停止本轮输入并保全原账本。Runner 只采集最终应用及 Raw Input 快照。使用同一 Runtime 的 [status.js](../status.js) 和受审的[未决项对账流程](../../../extensions/esp32-usb-hid/windows/README.md#pending-input-and-reconciliation)观察账本与设备。禁止自动重发、改用软件输入或自行释放键位。

## 离线交叉构建

从 **OpenDesk 仓库根目录**运行。命令生成 Windows x64 夹具 PE、构建日志及摘要。WinUSB、Raw Input、UIA、IMM 与整窗截图在目标机器上验收。

```sh
python3 -B examples/esp32-usb-hid/windows/run.py --build-only
```

Go 不在 PATH 时可附加 `--go <本机编译器路径>`。Runtime 和 WinUSB 的制品与 driver 签名凭证由发行构建另交付。夹具离线通过后，两个布局和切窗仍需在已获准的 Windows 控制台执行上述命令。
