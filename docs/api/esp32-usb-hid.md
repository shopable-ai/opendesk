---
title: HardwareKeyboard
description: macOS 和 Windows 的外接实体键盘状态查询与受保护的单键输入。
docType: reference
---

# HardwareKeyboard

`HardwareKeyboard` 从 OpenDesk 2.12.0 起为受信本机 JavaScript 提供外接实体键盘的内建 Runtime API。macOS 和 Windows x64 使用同一组调用。当前后端使用匹配的 ESP32-S3、USB 和 C2，需要独占的 USB vendor 接口、`0.2.0-usb-dev` 固件及原位持久化的协议账本。
宿主安装、权限、Windows 驱动和一行复跑命令见[快速开始](../../examples/esp32-usb-hid/README.md)。

C2 固件可声明 ASCII 连续输入、相对鼠标和滚动能力。当前公开 Runtime 接口提供状态查询和无修饰键单键输入。Wi-Fi 控制及备用路由尚未实现。跨应用硬件验证见 [HTML 夹具](../../examples/esp32-usb-hid/cross-app/README.md)。

## API 一览

| 方法 | 用途 |
| --- | --- |
| [HardwareKeyboard.tap()](#hardwarekeyboardtapparams-options) | 检查目标和设备状态，执行一次单键按下与释放。 |
| [HardwareKeyboard.status()](#hardwarekeyboardstatusparams-options) | 查询设备和空闲状态，取得可用于下一次输入的游标。 |
| [HardwareKeyboard.getCapabilities()](#hardwarekeyboardgetcapabilities) | 读取当前执行和制品的静态支持状态。 |
| [ESP32HID.tap()](#esp32hidtapparams-options) | ESP32 兼容入口，对应 `HardwareKeyboard.tap()`。 |
| [ESP32HID.status()](#esp32hidstatusparams-options) | ESP32 兼容入口，对应 `HardwareKeyboard.status()`。 |
| [ESP32HID.getCapabilities()](#esp32hidgetcapabilities) | ESP32 静态能力查询，对应 `HardwareKeyboard.getCapabilities()`。 |

## HardwareKeyboard.tap(params, options?)

向调用方指定的当前前台目标执行一次无修饰键的 USB HID 键盘按下与释放。

**签名**

```ts
HardwareKeyboard.tap(params: {
  cursor: string;
  usage: number;
  targetPid: number;
  targetWindowId: number;
  targetFocusIdentifier?: string;
  targetInputSource?: string;
}, options?: { timeoutMs?: number }): OpenDeskHardwareKeyboardTapResult;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `params` | object | 是 | 无 | 仅接受下列字段。 |
| `params.cursor` | string | 是 | 无 | 此设备最近一次 `ready` 查询或 `acknowledged` 调用返回的不透明游标。 |
| `params.usage` | number | 是 | 无 | HID Keyboard/Keypad 页的整数用法码，范围为 `0x04` 至 `0x38`（含端点）。其中 `0x28` 是 Enter，公开草稿示例发送零次 Enter。 |
| `params.targetPid` | number | 是 | 无 | 当前目标进程 ID，范围为 1 至 2147483647 的整数。 |
| `params.targetWindowId` | number | 是 | 无 | 当前 `window.getActiveWindow()` 返回的 `handle`，macOS 为 CGWindowID，Windows 为 HWND。须为正且精确的整数，macOS 上限为 4294967295。 |
| `params.targetFocusIdentifier` | string | 否 | 无 | 当前焦点控件的 macOS AXIdentifier 或 Windows UI Automation AutomationId，长度为 1 至 256 个 UTF-16 代码单元。 |
| `params.targetInputSource` | string | 否 | 无 | macOS 为 1 至 256 个 UTF-16 代码单元的输入源 ID。Windows 为目标 GUI 线程的 HKL 低 32 位，格式为 `0x` 加 8 位小写十六进制，无法区分同一布局下的 TSF profile 或组合状态。 |
| `options` | object | 否 | 无 | Runtime 调用选项。 |
| `options.timeoutMs` | number | 否 | `25000` | 本次调用的取消期限，范围为 1 至 60000 毫秒的整数。 |

**返回值**

同步返回 `OpenDeskHardwareKeyboardTapResult` 对象。见[结果字段](#结果字段)。

| `state` | 含义 |
| --- | --- |
| `acknowledged` | 固件返回与按键序列匹配的成功 ACK，随后设备状态确认该序列已执行且连接空闲，`release` 为 `verified`。返回含固件版本的 `device` 和新 `cursor`。 |
| `unknown` | 本次按键的写入结果未能完整确认，或 Windows 账本已有未决按键。返回 `reason`，可能有部分证据。 |
| [其他失败状态](#失败状态) | Runtime 在尝试写入按键之前停止。 |

**行为与错误**

- Runtime 持有共享账本的独占锁，并通过 USB vendor 接口校验设备、游标、固件和空闲状态。
  游标与设备及当前账本序列绑定。设备不同或其他调用（包括兼容入口）推进账本后，返回 `stale_cursor`。每条协议命令最多尝试写入一次。
- 写入按键前，Runtime 检查前台 PID、窗口和修饰键，并在提供可选字段时核对焦点控件及输入源。
  调用方在每次按键前独立核对应用实例、会话、可写的唯一焦点控件、选区、预期文本和输入法状态，
  并在每次按键后独立读回。macOS 的 `targetInputSource` 校验 TIS 输入源 ID。拼音场景还需观察目标应用的
  实际中英模式与组合态，并在发送候选确认键前核对候选。原生检查是写入前的观察，窗口、焦点和输入状态仍可能随后改变。
- Runtime 仅在取得匹配且有效的按键 ACK、随后状态指向同一按键序列、设备已连接且队列为空，
  并且状态仍报告非零滞留标志时，才尝试一次原生安全释放。若后续状态确认空闲，返回
  `release: "verified"`，`state` 仍为 `unknown`。正常退出时关闭 vendor 接口并释放账本锁。
- 收到 `unknown`，或取消导致脚本未取得调用结果时，按结果未知处理。
  停止本轮输入，通过 `status()`、系统按键观测及应用的 AX 文本或截图只读对账，禁止自动重发、
  改用软件键入或自行发送释放指令。固件 ACK、宿主系统收到的按下与释放、应用中的实际文本须分别验证。

**示例**

从仓库根目录按[快速开始](../../examples/esp32-usb-hid/README.md)运行完整的本地草稿示例。
macOS 的 [draft.js](../../examples/esp32-usb-hid/draft.js) 从活动窗口和 AX 获取实际 PID、窗口与焦点标识，
使用 AppKit 读回选区和输入组合，每次按键前后都核对实际草稿。Windows 使用同一 Runtime API 和由夹具读取的应用选区及 IME 状态。

## HardwareKeyboard.status(params?, options?)

查询固件状态和能力，在设备就绪时返回供下一次 `tap()` 使用的游标。

**签名**

```ts
HardwareKeyboard.status(
  params?: Record<string, never>,
  options?: { timeoutMs?: number }
): OpenDeskHardwareKeyboardStatusResult;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `params` | object | 否 | `{}` | 只接受空对象。省略时使用相同的设备发现规则。 |
| `options` | object | 否 | 无 | Runtime 调用选项。 |
| `options.timeoutMs` | number | 否 | `12000` | 本次调用的取消期限，范围为 1 至 60000 毫秒的整数。 |

**返回值**

同步返回 `OpenDeskHardwareKeyboardStatusResult` 对象。成功时 `state` 为 `ready`，包含带固件版本的 `device`、
`status` 和 `cursor`。Windows 账本保留未决按键时返回 `unknown` 和 `pendingSequence`，且无游标。
其他状态见[失败状态](#失败状态)，可能附有部分设备信息。

**行为与错误**

- C2 后端自动寻找唯一匹配的设备。多个匹配设备返回 `device_mismatch`，无游标。当前调用没有显式设备选择器。
- 查询锁定账本，并在同一个文件中为发出的控制包持久化下一序列。它不会发送按键或清除滞留键。
  当其他调用持有账本锁或 USB 接口忙时，返回 `busy`。
- macOS 和 Windows 在 `status()` 的首次状态交换中，可以有界跳过同一设备上一条账本预留序列
  残留的有效回复。返回的状态仍来自本次查询。其他序列、无效帧或超限的残留数据会使查询失败。
  之后的查询交换和 `tap()` 使用各自的严格回执校验。
- Windows 在按键写入前持久化未决序列。未决记录存在时，后续 `tap()` 在 USB 操作前返回 `unknown`。
  `status()` 仍可查询设备，附上可取得的状态并保留未决记录。维护与离线检查见 [Windows 扩展指南](../../extensions/esp32-usb-hid/windows/README.md)。
- Runtime 先读取状态，再查询 capabilities。`status.lastExecutedSequence` 是本次状态查询执行前
  固件记录的最近执行序列，可能对应更早的状态或能力查询等控制包。用该值对账时保留其他调用
  已经推进序列的可能性，同时核对独立的系统按键与应用证据。

**示例**

在获准查询设备的本机 OpenDesk 脚本中调用。

```js
function queryKeyboard() {
  return HardwareKeyboard.status();
}
```

完整脚本及其启动命令见[快速开始](../../examples/esp32-usb-hid/README.md)。

## 结果字段

两种结果均包含 `state`。其余字段按实际观测返回。

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `reason` | string | 失败原因，与[失败状态](#失败状态)使用同一组值。 |
| `device` | object | Runtime 已识别设备 ID 时才返回。`ready` 和 `acknowledged` 始终包含此对象。 |
| `device.id` | string | 当前宿主识别的设备实例。C2 以 16 位小写十六进制字符串表示 USB 实例，仅在同一宿主内比较。 |
| `device.firmware` | string | 校验通过的固件版本。尚未取得时省略。 |
| `device.family` | string | 设备家族，当前为 `esp32-s3`。 |
| `device.transport` | string | 设备传输，当前为 `usb`。 |
| `device.protocol` | string | 设备协议，当前为 `c2`。 |
| `cursor` | string | 成功返回的游标，绑定设备和当前账本序列。 |
| `status` | object | 成功读取的设备状态，字段为 `connectionFlags`、`stuckFlags`、`queueDepth`、`lastExecutedSequence`，均为整数。设备空闲时前三项分别为 1、0、0。 |
| `sequence` | number | 本次尝试写入的按键命令序列。 |
| `pendingSequence` | number | Windows 账本保留的未决按键序列。有此字段时无 `cursor`，且可能没有本次 `sequence`。 |
| `usage` | number | 本次尝试写入的键盘用法码。 |
| `txMonotonicNs` | string | 按键写入尝试前采集的单调时钟纳秒数，以十进制字符串表示。 |
| `release` | string | `verified` 或 `unverified`，表示设备状态是否已确认释放。 |
| `ack` | object | 有效匹配的按键 ACK，包含固件回显的 `acknowledgedSequence` 和完整的 `frameHex`（24 字节原始 ACK 帧的十六进制），`commandAccepted`、`commandExecuted`、`hidReportSent` 均为 `true`，`resultCode` 为 `0`。 |

## 失败状态

| 状态或原因 | 含义 |
| --- | --- |
| `disabled` | 此 Execution 未获本机调用能力，例如 HTTP、MCP 或计划任务。 |
| `unsupported` | 当前平台或制品没有编译该原生传输。 |
| `permission_denied` | 原生 USB 权限不足，或 macOS 的控件守卫缺少辅助功能授权。 |
| `busy` | 账本锁或 vendor 接口正忙。 |
| `disconnected` | 找不到匹配设备，或 USB 操作报告设备断连。 |
| `driver_unavailable` | Windows 检测到 vendor 子接口，但无法通过规定的 WinUSB 驱动绑定打开它。 |
| `device_mismatch` | 设备身份、接口或端点不符合预期，或无法唯一匹配。 |
| `stale_cursor` | `tap()` 的游标与当前设备或账本序列不符。 |
| `target_changed` | `tap()` 写入前的桌面目标或修饰键检查未通过。 |
| `not_idle` | 设备状态未满足连接、键位、队列或按键序列检查。 |
| `unsupported_firmware` | 固件版本或必需能力不匹配。 |
| `ledger_unavailable` | 账本无法打开、校验或推进。 |
| `transfer_failed` | USB 传输失败或设备响应超时。 |
| `protocol_mismatch` | 协议帧或应答校验失败。 |
| `firmware_rejected` | 固件返回 NACK 或 ACK 未满足成功条件。 |
| `cancelled` | 本次调用在尝试按键前观测到 Execution 取消或调用期限。 |
| `unavailable` | 其他本机初始化或 USB 操作失败。 |

非法参数会同步抛出 `HardwareKeyboardError`，`code` 为 `invalid_params`。设备和权限状态以返回对象表示。
运行期间取消由本次 Execution 或调用期限触发。Runtime 等待本次原生资源释放后再结束调用。已尝试写入的按键缺少完整回执时为 `unknown`。原生 USB 操作可能在有界 I/O 完成后才退出。

## HardwareKeyboard.getCapabilities()

查询当前 Execution 的授权和 Runtime 的编译支持。

**签名**

```ts
HardwareKeyboard.getCapabilities(): OpenDeskHardwareKeyboardCapabilities;
```

**参数**

无。

**返回值**

同步返回能力对象。`enabled` 表示当前 Execution 获本机调用能力，`supported` 表示制品含本平台原生后端。
`platform` 是 Runtime 平台名，例如 `darwin` 或 `windows`。`reason` 按当前环境返回 `disabled` 或 `unsupported`。
支持的制品返回 `backends: [{ family: "esp32-s3", transport: "usb", protocol: "c2" }]`，未编译后端时返回空数组。

**行为与错误**

该调用只读取静态能力。需要确认连接设备、固件、账本或驱动时，使用 [HardwareKeyboard.status()](#hardwarekeyboardstatusparams-options)。

**示例**

在本机 OpenDesk 脚本中查看静态能力。

```js
console.log(JSON.stringify(HardwareKeyboard.getCapabilities()));
```

## ESP32HID.tap(params, options?)

既有 ESP32 草稿继续使用原参数、授权和错误。结果沿用顶层 `deviceId`、`firmware`。新脚本使用 [HardwareKeyboard.tap()](#hardwarekeyboardtapparams-options)，从 `result.device` 读取设备信息。

## ESP32HID.status(params?, options?)

继续绑定 ESP32 后端，返回旧设备字段及共用的游标。`ESP32HID.status()` 与 `ESP32HID.tap()` 的非法参数仍同步抛出 `ESP32HIDError`，`code` 为 `invalid_params`。迁移到 [HardwareKeyboard.status()](#hardwarekeyboardstatusparams-options) 时一并更新设备字段和错误处理。

## ESP32HID.getCapabilities()

保留针对 ESP32 的 `{ enabled, supported, platform, reason? }`。新脚本使用 [HardwareKeyboard.getCapabilities()](#hardwarekeyboardgetcapabilities) 查看已编译后端。

## V1 兼容入口

受信本机执行中，`NativeExtensions.esp32UsbHid` 与 `NativeExtensions.get("org.opendesk.esp32-usb-hid")` 保留
`status(params?, options?)` 和 `tap(params, options?)`。列表记录为 `rootKind: "builtin"` 且 `executableSha256` 为空。
V1 和 `ESP32HID` 固定使用 ESP32 后端。三个入口共用同一个原生实现、设备锁、原位账本序列、设备游标与 Execution 取消。旧版扩展的清单和可执行文件可以继续留在磁盘上。
macOS 存量部署升级时按 [V1 账本迁移](../implementation/runtime/esp32-usb-hid-extension.md#macos-v1-账本迁移)绑定旧账本，原 JavaScript 调用可继续使用。V1 调用继续发出 `native_extension_call` 事件。
V1 参数仍使用 `NativeExtensionsError`。调用选项错误使用 `code: "invalid_params"`，方法参数错误使用
`code: "extension_error"` 和 `extensionCode: "invalid_params"`。超时和取消分别使用 `timeout` 和 `canceled`。
V1 返回原 ESP32 字段。新脚本使用 [HardwareKeyboard.tap()](#hardwarekeyboardtapparams-options) 与 [HardwareKeyboard.status()](#hardwarekeyboardstatusparams-options)。
