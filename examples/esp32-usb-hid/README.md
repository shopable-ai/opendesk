# OpenDesk HardwareKeyboard 快速开始

OpenDesk 2.12.0 起，受信的本机 JavaScript 可以用 `HardwareKeyboard` 操作外接实体键盘。macOS 和 Windows x64 当前支持 ESP32-S3 USB C2。

```js
console.log(HardwareKeyboard.status());
```

[status.js](status.js) 输出设备状态。返回 `ready` 时，从 `result.device` 读取设备身份，并取得绑定该设备及账本序列的 `cursor`。示例的 JSON 回执额外保留 `deviceId`，供现有 macOS 持键取消对账使用。其他状态会先打印，然后以非零状态退出。常见状态包括板卡缺席的 `disconnected`、账本或 USB 接口正忙的 `busy`、Windows 厂商接口无法打开的 `driver_unavailable`，以及 `unsupported`、`disabled` 和 `permission_denied`。非法参数会同步抛出 `HardwareKeyboardError`，错误码为 `invalid_params`。状态查询不发送按键，会按原协议在同一账本内持久化控制请求的序列。[HardwareKeyboard API](../../docs/api/esp32-usb-hid.md)

## macOS 安装与状态

使用包含 `HardwareKeyboard` 的受信签名 OpenDesk.app。若取得 ZIP，先用 `shasum -a 256` 对照发行方提供的摘要，再用 `ditto -x -k` 解包到新目录。执行 `codesign --verify --deep --strict`，并用 `codesign --display --verbose=4` 核对签名者。开发签名、公证和独立主机首装各有自己的验收记录。

在本机终端设置 Runtime。以下使用已安装副本。验收指定候选时，将值设为该签名包内 `Contents/MacOS/opendesk` 的绝对路径。

```sh
export OPENDESK_RUNTIME="/Applications/OpenDesk.app/Contents/MacOS/opendesk"
```

在同一个本机终端设置三项账本环境变量。以下为 Mac96 原板的历史账本位置，使用前应确认路径和同一卷上已核过的设备号。保留 inode `31703401`。使用另获授权的独立板时，三项一起改为该板已有且经审核的账本身份。发现不匹配时保留文件，停止运行。[V1 账本迁移](../../docs/implementation/runtime/esp32-usb-hid-extension.md#macos-v1-账本迁移)

```sh
export OPENDESK_ESP32_HID_LEDGER='/Users/shopme/Documents/workspace/todo-user-vue/work/esp32s3-c2/20261016T142944Z/native-host/c2-usb-host.sequence'
/usr/bin/stat -f 'device=%d inode=%i' "$OPENDESK_ESP32_HID_LEDGER"
export OPENDESK_ESP32_HID_LEDGER_DEVICE="$(/usr/bin/stat -f '%d' "$OPENDESK_ESP32_HID_LEDGER")"
export OPENDESK_ESP32_HID_LEDGER_INODE=31703401
```

从 **OpenDesk 仓库根目录**运行以下一行，查询已获准访问的设备。

```sh
"$OPENDESK_RUNTIME" -script examples/esp32-usb-hid/status.js -console-mode script
```

## macOS 受保护草稿

只在已获授权的本机 AppKit 夹具和图形会话中运行。使用 Python 3.10+、Xcode Command Line Tools，以及可使用辅助功能、录屏和输入监控的签名候选。连接测试板并确保本轮独占设备和键鼠。夹具依据 USB `CAFE:4020`、序列号 `dev-only-single-unit`、位置 `0x00100000` 绑定 IOHID 见证，并要求 Runtime 报告同一 USB 实例和 `0.2.0-usb-dev`。先在菜单栏选择 Apple「简体拼音」，保持本地夹具在前台。无输入预检会检查实际焦点、空草稿及设备状态。

从 **OpenDesk 仓库根目录**各执行一行。先跑预检，再在获准现场执行第二行。第二行使用 [draft.js](draft.js) 输入「你好，最近怎样」，发送零条。

```sh
python3 -B examples/esp32-usb-hid/run.py --runtime "$OPENDESK_RUNTIME" --preflight
python3 -B examples/esp32-usb-hid/run.py --runtime "$OPENDESK_RUNTIME"
```

如需从本机 CLI 直接运行草稿脚本，附加 `--prepare --preflight` 启动独占夹具，再在不会抢走焦点的命令入口复制 runner 打印的环境设置及一行启动命令。输入场景使用同一个脚本，在准备时省略 `--preflight`，并在获准后执行打印的命令一次。保持准备 runner 运行，直到脚本及对账结束。

同一个 runner 可单独加 `--seeded` 检查保留预置草稿，或加 `--same-process-focus-loss` 验证同一进程中切到带独立草稿的窗口后，Runtime 拒绝绑定到旧窗口的请求。这两个用例均要求零物理按键。其他入口包括 `--focus-loss`（两键后切到另一个本地窗口）、`--busy`（验证原账本只读持锁时不输入）和 `--cancel-held`（首个真实按下时取消本轮 Runtime，最多输入首键）。持键验收要求在同一 `mach_absolute_time` 时钟上证明真实按下、Runtime 接受取消、真实释放的先后顺序，并重新查询同一设备空闲。

在获准的独占 macOS 测试会话中，从仓库根目录分别执行以下一行。每轮在六键完成「你好」后只改变一项。选区用例选中第一个字，输入源用例要求简体拼音与 ABC 已启用并在退出时从 ABC 恢复简体拼音，组合态用例在夹具中把末字标记为组合文本并保持可见文字和光标位置。三轮都要求第七键停在 JS 只读守卫，独立 IOHID 读回仅有前六对边沿。`change-ready.json`、`change-checked.json`、`change-final.json` 记录两窗口状态。功能通过后，`window-after-change.png` 和 `window-competing.png` 分别保留原窗与第二窗。

```sh
python3 -B examples/esp32-usb-hid/run.py --runtime "$OPENDESK_RUNTIME" --change selection
python3 -B examples/esp32-usb-hid/run.py --runtime "$OPENDESK_RUNTIME" --change input-source
python3 -B examples/esp32-usb-hid/run.py --runtime "$OPENDESK_RUNTIME" --change composition
```

## Windows x64 安装与状态

在无需管理员运行的 Windows x64 本地控制台使用受信便携包。用 `Get-FileHash -Algorithm SHA256` 核对发行摘要，解压到仅当前用户和管理员可写的新目录，并核对已签名组件。由维护者确认 MI_02 使用适配的受信 WinUSB 驱动，当前账号已有私有 `%LOCALAPPDATA%\OpenDesk-ESP32-C2.sequence`。迁移已有板卡前按设备原账本交接并审核序列上界。[Windows 驱动与账本维护](../../extensions/esp32-usb-hid/windows/README.md) · [固件与安装路径](../../extensions/esp32-usb-hid/FIRMWARE.md)

在 PowerShell 设置 Runtime。以下使用放在 `C:\OpenDesk` 的完整便携发行目录。验收指定候选时，将值设为该候选内 `opendesk.exe` 的绝对路径。

```powershell
$env:OPENDESK_RUNTIME = 'C:\OpenDesk\opendesk.exe'
```

从 **OpenDesk 仓库根目录**运行。

```powershell
& $env:OPENDESK_RUNTIME -script examples/esp32-usb-hid/status.js -console-mode script
```

Windows US `abc`、微软拼音「你」、预置草稿与同进程切窗命令及 WinUSB、UIA 和 IMM 的核对要求见 [Windows 本地草稿](windows/README.md)。

## 草稿保护与复核

草稿命令仅用于已获授权的本机 AppKit 或 UIA 夹具。两份普通 JS 先从当前窗口取得实际 PID 和窗口标识，再绑定唯一焦点编辑器和当前输入环境。每次 `tap()` 前核对选区、前一键的预期文本及应用组合状态。返回 ACK 后使用应用自身的回执和 AX 或 UIA 独立读回，再继续下一键。结果不确定时停止输入，仅保留待对账调用并读回窗口、系统按键与设备状态。遇到未知结果，禁止自动重发、使用软件输入或自行发送释放命令。

夹具的模拟提交按钮只向当前会话的本地回执写入序号与单调时钟。`verdict.json` 的 `localSubmission` 取自夹具实际观察。草稿验收要求各会话的提交尝试为零，并单独检查应用及物理 Enter 证据。

直接命令的标准输出及退出状态、正式 runner 的 verdict、人工复核的整窗均留证据。首先使用 AX 或 UIA、应用状态和硬件回执核对功能。无输入预检与功能失败只留结构化回执。macOS runner 默认输出到 `.runtime/tests/esp32-usb-hid/macos-stage/` 下的新目录，也可用 `--evidence-root` 指定本轮证据根。`provenance.json` 记录签名 Runtime、AppKit 夹具和脚本来源。`function.json` 在采图前固定通过的功能回执，`visual-capture.json` 关联最终整窗、窗口身份、编辑区几何和 OCR 原文及摘要。打开整窗核对标题、编辑器焦点、草稿可见性、裁切和两会话可辨性。Windows 的同板 Raw Input、QPC、UIA、选区、IMM 和实窗流程见本地草稿说明。[Windows 本地草稿](windows/README.md) · [验收矩阵](../../docs/quality/esp32-usb-hid-acceptance.md)
