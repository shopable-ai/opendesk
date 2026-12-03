# HardwareKeyboard 的 ESP32 USB HID 后端与验收

OpenDesk 2.12.0 在 Runtime 本机能力层公开 `HardwareKeyboard`，让脚本通过外接实体键盘的用途调用 API。当前实现为 ESP32-S3 USB C2。`HardwareKeyboard.getCapabilities()` 报告制品编译的后端，无需发现扩展、读账本或连接设备。受信本机执行通过 `HardwareKeyboard.status()` 和 `HardwareKeyboard.tap()` 打开原生后端。HTTP、MCP 和计划执行沿用默认禁用策略。

`automation/esp32_hid.go` 负责 JS 参数、期限和 Execution 取消。`internal/esp32usbhid` 负责平台传输、前台守卫与结果。两端使用从 R1.1 固定提交引入的同一 C2 编解码和 CRC。这个选择支持空扩展目录的安装及可发现性，Runtime 构建不依赖相邻固件仓库。

## V1 兼容

`ESP32HID`、`NativeExtensions.esp32UsbHid` 和原 plugin ID 固定绑定 ESP32 后端，与 `HardwareKeyboard` 共用原生实现、设备锁、原位账本序列、游标和 Execution 取消。新入口将设备身份放到 `result.device`。兼容入口沿用原参数、返回对象、错误和授权。兼容调用继续产生 `native_extension_call` 事件。已落入设备层的调用记录身份、方法、时长及结果状态。磁盘上的旧 bundle 可以保留。已有 V1 standalone 工具可用于旧 Runtime 或账本维护，共用平台传输源文件。[API Reference](../../api/esp32-usb-hid.md)

### macOS V1 账本迁移

旧 macOS V1 打包把账本的路径、卷设备号与 inode 封入扩展。在升级前，从旧打包命令、原部署记录及准备输出的 `provenance.json` 查出同一账本的三个字段，使用 `stat -f 'device=%d inode=%i' "$ledger"` 核对。存量账本保留原路径、inode、0600 权限和序列。V1 JavaScript 调用无需更改。

需要从 Finder、登录启动或无环境注入的入口使用时，在当前账号的 `~/Library/Application Support/OpenDesk/ESP32HIDLedger.json` 写入已核对的身份。该配置须由当前账号所有、0600、单链接且为常规文件。以下为 Mac96 的现板部署值。其他主机按该板的既有部署记录替换三个值。

```json
{
  "path": "/Users/shopme/Documents/workspace/todo-user-vue/work/esp32s3-c2/20261016T142944Z/native-host/c2-usb-host.sequence",
  "device": 16777230,
  "inode": 31703401
}
```

完整的三项环境变量仍可用于指定本轮部署。只要设置其中一项，Runtime 就验证整组环境值。缺项、无效配置或原账本身份不符时返回 `ledger_unavailable`。先运行[状态示例](../../../examples/esp32-usb-hid/README.md#macos-安装与状态)复核同板与账本，再启动原 V1 脚本。

## 平台与生命周期

- macOS 使用 IOKit 绑定指定 lab 设备的 vendor 接口。原私有 C2 文件由调用进程的安装配置指定，校验 device、inode、所有者、单链接和权限。该文件上的 `flock` 把内建调用、旧入口和既有 C2 工具串在同一单调序列上。检查前台 PID、CGWindowID、物理修饰键，以及在提供时检查 AXIdentifier 和 TIS 输入源。
- Windows 使用 SetupAPI 和 WinUSB 绑定 `MI_02`，无共享地打开设备接口。锁定当前账号的私有账本，写键前先持久化未决序列。Win32 守卫检查 PID、HWND 和物理修饰键，可用 UIA 核对 AutomationId，并用 HKL 对目标 GUI 线程布局加约束。夹具负责区分应用的实际 IME 组合状态和选区。
- 取消由 Execution context 和每次调用期限共同驱动。macOS 在每次调用持有独立的原生取消标志，USB 同步 I/O 有界。Windows 每次调用持有独立事件，停止时取消并等待 overlapped I/O 结束。两端均在调用完成前释放 USB 和账本锁。取消时固件可能已接受该键，Runtime 不能把撤销宿主等待解释为撤销设备操作。

每条协议请求在写入前持久化序列，只尝试写一次。按键使用原固件的 30 毫秒单键按下和释放。已通过 ACK 与同序列状态证明为当前键留下滞留，且队列为空时，传输才可尝试一次安全释放。应用收到不确定结果后只观察现有草稿与设备状态，禁止自动重发。

## 验收

公开 JavaScript 从[快速开始](../../../examples/esp32-usb-hid/README.md)按平台运行。发行候选通过 [Runtime JS 契约](../../../tests/runtime-api/esp32-usb-hid.js) 验证通用入口、空扩展目录发现、ESP32 和 V1 兼容、授权、目标守卫、跨入口共享游标及过期或异设备游标拒绝。持锁路径核对各入口均停止发送 USB 请求。现板历史与独立安装路径见[固件与部署](../../../extensions/esp32-usb-hid/FIRMWARE.md)。

macOS AppKit 夹具独立保留两个草稿。每键前后记录活动窗口、AX、AppKit 选区和组合态。整窗与编辑区 OCR、同一设备 IOHID 边沿、ACK 原始帧 CRC 分别取证。持键取消比较 `mach_absolute_time` 上的按下、Runtime 接受取消和释放，再确认一次键入、零发送和同设备空闲。

Windows x64 Runtime、WinUSB 和 Win32 夹具的交叉编译与打包属于本阶段仓库合同。Windows 实机证据需获准在本地控制台用同一板的 `MI_00` Raw Input 和 `MI_02` ACK，通过 QPC 对齐，再核对 UIA、应用选区、IMM 组合态、整窗截图和发送计数。驱动签名、物理拔插和双向原账本交接都有独立的现场通过条件。
