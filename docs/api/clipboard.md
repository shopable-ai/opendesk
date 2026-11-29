---
docType: reference
title: Clipboard API
description: OpenDesk JavaScript Runtime 的文本与富格式系统剪贴板 API。
order: 170
---

# clipboard

`clipboard` 是 Runtime 注入的同步系统剪贴板对象，不需要 `import`，也不能通过构造器创建。

`copy()` / `paste()` / `clear()` 是 Stable 文本兼容接口；`read()` / `write()` / `getFormats()` / `getCapabilities()` 是 capability-gated 富格式接口，当前 macOS backend 使用 `NSPasteboard`。

## API 一览

| 方法 | 状态 | 用途 |
| --- | --- | --- |
| `clipboard.copy(text)` | Stable | 写入纯文本。 |
| `clipboard.paste()` | Stable | 读取当前纯文本。 |
| `clipboard.clear()` | Stable | 清空剪贴板。 |
| `clipboard.stageText(text)` | Experimental | 临时写入文本，保留原有原生内容以便恢复。 |
| `clipboard.read(options?)` | Experimental rich | 读取一致的内容与元数据快照。 |
| `clipboard.write(payload)` | Experimental rich | 一次写入一种或多种 canonical representation。 |
| `clipboard.getFormats()` | Experimental rich | 返回当前可识别格式，不读取正文。 |
| `clipboard.getCapabilities()` | Experimental rich | 返回 backend、格式、限制与 watcher 契约。 |

## 公共约定

### Canonical formats

| format | payload / result 字段 | 表示 |
| --- | --- | --- |
| `text/plain` | `text` | UTF-8 JavaScript string。 |
| `text/html` | `html` | UTF-8 JavaScript string；不解析或消毒。 |
| `text/rtf` | `rtfBase64` | 完整 RTF bytes 的 canonical base64。 |
| `image/png` | `pngBase64` | 完整 PNG 文件 bytes 的 canonical base64。 |
| `files` | `files` | 本地 file URL 对应的绝对路径数组。 |

二进制统一使用 base64。文件列表返回绝对路径，不返回 `file://` URL。

### Rich read options

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `formats` | `string[]` | 否 | 当前全部可识别格式 | 指定要读取正文的 canonical formats；`[]` 表示只读元数据。 |
| `maxBytes` | `number` | 否 | 16 MiB 上限内的默认值 | 进一步收紧本次读取总字节上限。 |

### Rich payload limits

| 操作 | 限制 | 最大值 |
| --- | --- | ---: |
| `read()` | 本次实际读取正文的聚合字节数，由 `maxBytes` 指定 | 默认 16 MiB，可设为 `1..16777216` 的整数 |
| `write()` | 本次全部 representation 的聚合字节数 | 16 MiB |
| `write()` | 单个 `text` / `html` | 4 MiB |
| `write()` | 文件数量 | 256 |
| `write()` | 单个路径 | 4096 bytes |

RTF / PNG 按 base64 解码后的原始 bytes 计数；text / HTML / path 按 UTF-8 bytes 计数。读取的聚合计数只包含请求且存在的正文，不包含格式元数据或 base64 编码膨胀。`read()` 不应用写入侧的单个 text/HTML、文件数量和单路径限制，也不执行写入侧的 PNG / RTF 校验；读取结果不保证能直接通过 `write()` 校验。

`write()` 在写入前校验 PNG 签名和可解码 header，RTF 必须有 RTF header；文件路径必须是存在的、规范化绝对路径。

## clipboard.copy(text)

写入纯文本剪贴板内容。

**签名**

```ts
clipboard.copy(text: string): void;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `text` | `string` | 是 | 无 | 要写入的纯文本。 |

**返回值**

`undefined`。

**行为与错误**

Runtime 会验证文本写入结果。空字符串保留为 `text/plain` 的空字符串 representation，与完全无格式的空剪贴板不同。写入失败时同步抛结构化错误。

**示例**

```js
clipboard.copy('hello');
```

## clipboard.paste()

读取当前剪贴板的纯文本内容。

**签名**

```ts
clipboard.paste(): string;
```

**参数**

无。

**返回值**

`string`。没有文本表示时按兼容合同返回空字符串。

**行为与错误**

同步读取当前文本。平台读取失败且 fallback 无法完成时抛结构化错误。

**示例**

```js
const text = clipboard.paste();
console.log(text);
```

## clipboard.clear()

移除当前剪贴板内容和格式。

**签名**

```ts
clipboard.clear(): void;
```

**参数**

无。

**返回值**

`undefined`。

**行为与错误**

真正清空剪贴板，不再写入历史兼容用的空格。清理失败时同步抛结构化错误。

**示例**

```js
clipboard.clear();
console.log(clipboard.paste()); // ''
```

## clipboard.stageText(text)

临时写入纯文本并返回一个一次性恢复句柄。当前仅支持 macOS。

**签名**

```ts
clipboard.stageText(text: string): OpenDeskTemporaryClipboard;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `text` | `string` | 是 | 无 | 非空纯文本，UTF-8 最多 4 MiB。 |

**返回值**

句柄的 `isCurrent()` 检查当前剪贴板是否仍为暂存版本。`restore()` 在暂存版本仍有效时恢复并返回 `true`；检测到外部改写或句柄已结束时返回 `false`，保留当前剪贴板。恢复失败抛 `RESTORE_FAILED`。

**行为与错误**

暂存保留原生条目、格式和字节内容（总计最多 16 MiB），包括可完整读取的私有格式。遇到无法完整保存的内容、另一项暂存、快照期间内容变化或平台不支持时，分别报告 `UNSUPPORTED_FORMAT`、`TEMPORARY_BUSY`、`CLIPBOARD_CHANGED` 或 `NOT_SUPPORTED`。超过大小限制报告 `PAYLOAD_TOO_LARGE`。应在 `finally` 主动恢复；Runtime 正常取消时也尝试清理尚未关闭的句柄。系统剪贴板是全局共享资源；版本检查能检测外部写入，但系统并不提供原子的比较并交换。暂存完成不代表目标应用已读到文本；快捷键派发后应核对目标的实际输入，再恢复剪贴板。

**示例**

在支持的 Runtime 上执行；本例只验证暂存内容并恢复，不向前台窗口发送按键。

```js
const staged = clipboard.stageText('temporary text');
try {
  console.log(staged.isCurrent() && clipboard.paste() === 'temporary text');
} finally {
  staged.restore();
}
```

## clipboard.read(options?)

读取一个 changeCount 一致的剪贴板内容与元数据快照。

**签名**

```ts
clipboard.read(
  options?: OpenDeskClipboardReadOptions,
): OpenDeskClipboardReadResult;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `options` | `OpenDeskClipboardReadOptions` | 否 | `{}` | 富格式读取选项。 |
| `options.formats` | `string[]` | 否 | 全部可识别格式 | 要读取正文的 canonical formats；空数组只读元数据。 |
| `options.maxBytes` | `number` | 否 | `16777216`（16 MiB） | 本次实际读取正文的聚合字节上限；必须是 `1..16777216` 的整数。 |

**返回值**

`OpenDeskClipboardReadResult`。结果包含 `formats`、`nativeFormats`、`derivedNativeFormats`、`unsupportedNativeFormats`、`changeCount`，以及请求且存在的 `text` / `html` / `rtfBase64` / `pngBase64` / `files`。

**行为与错误**

Runtime 在读取前后核对 `changeCount`；剪贴板变化时自动重试一次，仍无法得到一致 snapshot 时抛 `CLIPBOARD_CHANGED`。`formats: []` 不读取正文，只返回元数据。正文聚合字节数超过 `maxBytes` 时抛 `PAYLOAD_TOO_LARGE`；读取不应用写入侧的细分限制，见 [Rich payload limits](#rich-payload-limits)。恢复操作者剪贴板前应检查 `unsupportedNativeFormats`，非空时当前 API 不能保证无损恢复这些私有格式。

**示例**

```js
const metadata = clipboard.read({ formats: [] });
console.log(metadata.formats, metadata.changeCount);

const selected = clipboard.read({
  formats: ['text/html', 'image/png'],
  maxBytes: 8 * 1024 * 1024,
});
```

## clipboard.write(payload)

一次写入一种或多种 canonical representation。

**签名**

```ts
clipboard.write(
  payload: OpenDeskClipboardWritePayload,
): OpenDeskClipboardWriteResult;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `payload` | `OpenDeskClipboardWritePayload` | 是 | 无 | 至少包含一个受支持字段。 |
| `payload.text` | `string` | 否 | 未设置 | `text/plain` representation。 |
| `payload.html` | `string` | 否 | 未设置 | `text/html` representation。 |
| `payload.rtfBase64` | `string` | 否 | 未设置 | RTF bytes 的 canonical base64。 |
| `payload.pngBase64` | `string` | 否 | 未设置 | PNG bytes 的 canonical base64，不带 data URL 前缀。 |
| `payload.files` | `string[]` | 否 | 未设置 | 本地文件绝对路径数组。 |

**返回值**

`OpenDeskClipboardWriteResult`，包含写入后的 `formats` 与 `changeCount`，不回显正文。

**行为与错误**

Runtime 先按 [Rich payload limits](#rich-payload-limits) 的写入限制校验 payload，再写入并逐项读取验证本次请求的 representation；只写入 format 标识但正文不一致时抛 `VERIFICATION_FAILED`。复制 HTML 时建议同时提供纯文本 fallback。未知格式、超限 payload 或 backend 不支持时明确抛错，不 silent ignore。

**示例**

```js
const result = clipboard.write({
  text: 'OpenDesk',
  html: '<strong>OpenDesk</strong>',
});
console.log(result.formats, result.changeCount);
```

## clipboard.getFormats()

返回当前可识别的 canonical formats，不读取正文。

**签名**

```ts
clipboard.getFormats(): string[];
```

**参数**

无。

**返回值**

`string[]`。

**行为与错误**

同步读取格式元数据。需要同时取得 changeCount 和 native format 分类时使用 `clipboard.read({ formats: [] })`。

**示例**

```js
console.log(clipboard.getFormats());
```

## clipboard.getCapabilities()

返回当前剪贴板 backend、格式和限制能力摘要。

**签名**

```ts
clipboard.getCapabilities(): OpenDeskClipboardCapabilities;
```

**参数**

无。

**返回值**

`OpenDeskClipboardCapabilities`，包含 `rich`、canonical format 支持矩阵、backend、watcher 契约和 `limits`。

**行为与错误**

不读取剪贴板正文。`limits.maxPayloadBytes` 是聚合上限；`maxTextBytes`、`maxFiles`、`maxPathBytes` 描述写入校验，不是读取侧逐项限制。富格式 capability 不改变其他平台上稳定文本 `copy()` / `paste()` 的合同。

**示例**

```js
const capabilities = clipboard.getCapabilities();
console.log(capabilities.rich, capabilities.formats);
```

## 错误

富格式与兼容文本接口使用结构化错误，常见 code：

```text
INVALID_ARGUMENT
UNSUPPORTED_FORMAT
PAYLOAD_TOO_LARGE
NOT_SUPPORTED
BACKEND_FAILED
VERIFICATION_FAILED
CLIPBOARD_CHANGED
TEMPORARY_BUSY
RESTORE_FAILED
```

错误信息和默认日志不应包含剪贴板正文、文件路径或其他私有内容。

## 平台与能力

稳定文本 `copy()` / `paste()` / `clear()` 面向支持的桌面平台。富文本、PNG 与 files 当前主要由 macOS NSPasteboard backend 提供；不支持的平台明确返回 `NOT_SUPPORTED`。

剪贴板变化事件统一通过 [`Events.on('clipboard.changed', ...)`](events.md) 订阅，不提供第二套 `clipboard.onChange()` API。只需要文本快捷入口时，也可使用 [`copyToClipboard()` / `getClipboard()`](global-apis.md)。
