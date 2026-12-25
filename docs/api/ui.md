---
title: Custom UI
description: 使用 ui、FloatingWindow 与受限 HTML/CSS 创建 OpenDesk 自己的桌面界面。
order: 130
docType: reference
---

# Custom UI

`ui`（小写）只创建和管理 **OpenDesk 自己的 UI surface**。它与用于操作外部桌面应用的大写 [UI](desktop-ui.md) 是两套不同的 API，JavaScript 大小写敏感。

选择入口：

| 需求 | 推荐 API |
| --- | --- |
| 瞬时成功/失败/进度反馈 | `ui.toast()` |
| 一次性确认或短文本输入 | [Dialog](dialog.md) |
| 紧凑、原生、图标/状态工具栏 | `new FloatingWindow()` |
| 表单、受限 HTML/CSS、动态控件树 | `ui.createWindow()` |
| 操作系统通知中心 | 全局 [notify()](notify.md) |
| 外部桌面应用 OCR/图像/点击 | 大写 [UI](desktop-ui.md) |

`ui.toast()` 是当前 canonical 的 OpenDesk-owned transient feedback API；历史 `ui.notify()` 仅保留为兼容别名。不要把两者与全局 `notify()` 系统通知混为一谈。

## 平台、授权与运行模式

`ui` 全局始终存在，但默认 dormant。CLI 可用 `-ui` 显式授权当前 execution，也可以由严格项目配置声明：

可信本机 MCP 宿主也可用 `--allow-script-execution --script-capabilities=custom-ui` 授权普通脚本；客户端工具参数不能自行开启 UI。授权仅表示 `enabled`，不保证兼容 host、系统会话或方法可用；`ui.getCapabilities()` 诊断不创建窗口，真实可用性仍需相应 host 证据。默认 MCP、HTTP 和 Scheduler execution 的限制保留。

```json
{
  "schemaVersion": 1,
  "runtime": {
    "capabilities": ["ui"]
  }
}
```

从仓库根目录的典型开发命令：

```bash
./opendesk -ui -script examples/custom-ui/panel.js -console-mode script
```

授权优先级：

1. `-no-ui`
2. `-ui`
3. `-config <path>`
4. 脚本目录中的 `opendesk.runtime.json`（旧项目缺失时兼容回退 `clawdesk.runtime.json`）
5. 默认禁用

HTTP UI 还要求 server 已启用 UI、单次请求声明 `"capabilities":["ui"]` 且 socket 来自 loopback；详见 [HTTP Server API](http-server.md)。

平台边界：

- macOS：AppKit；受限 HTML surface 使用 WKWebView。
- Windows：FloatingWindow 与 `ui.toast()` 使用 native WinForms/Win32 host，不要求 WebView2；`ui.createWindow()` 与 Dialog 的 HTML surface 需要 WebView2 Runtime。
- Linux：当前 `available:false`，创建 UI 明确失败，不静默成功。

`ui.notify()` 兼容别名复用与 `ui.toast()` 相同的 native backend，不形成第二套 UI implementation。

共享 `enabled / supported / available / reason` 语义见 [Capability 状态模型](capabilities.md)。

## API 一览

**ui**

| 方法 | 用途 |
| --- | --- |
| `ui.toast(messageOrOptions)` | 推荐的 transient feedback；返回可更新 `ToastHandle`。 |
| `ui.getCapabilities()` | 读取当前 execution 的 UI 授权、平台和 driver 能力。 |
| `ui.probeCapabilities()` | 异步探测原生宿主的窗口能力。 |
| `ui.createWindow(spec)` | 创建受限 HTML/CSS `WindowHandle`。 |
| `ui.createTrustedWindow(spec)` | macOS 和 Windows 本地自包含脚本页面，返回 `TrustedWindowHandle`。 |
| `TrustedWindowHandle.show(options?)` | 显示可信窗口，可显式请求无边框浮动面板获得键盘焦点。 |
| `TrustedWindowHandle.postMessage(value)` | 向可信页面发送有界 JSON 数据。 |
| `window.OpenDeskApp.showMenu(items)` | 在聚焦的页面按钮旁显示 macOS 原生菜单。 |
| `window.OpenDeskApp.linkFocusOwner(ownerId)` | 为即将显示的可信浮窗指定焦点归还目标。 |
| `ui.closeAll()` | 幂等关闭当前 execution 的所有 Custom UI 窗口。 |
| `ui.on(type, listener)` | 监听当前 execution 的 Custom UI 事件。 |
| `ui.notify(messageOrOptions)` | Deprecated/Compatibility：`ui.toast()` 的历史名称。 |

**WindowHandle**

| 方法 | 用途 |
| --- | --- |
| `controls()` | 返回稳定公开控件顺序。 |
| `show()` / `hide()` / `close()` | 显示、隐藏或终止窗口。 |
| `getState()` | 读取实际 `WindowState`。 |
| `setBounds(bounds)` | 调整外框。获准的 Windows 可信主窗可同时切换系统窗框。 |
| `setPosition()` / `setPlacement()` / `setRelativeTo()` / `setSize()` | 调整窗口 frame。 |
| `setAlwaysOnTop()` / `setDraggable()` | 更新 native 窗口行为。 |
| `waitUntilClosed()` | 显式等待窗口关闭。 |
| `control(id)` | 获取 `ControlHandle`。 |
| `on(type, listener)` | 监听本窗口事件。 |

**ControlHandle**

| 方法 | 用途 |
| --- | --- |
| `getState()` | 读取控件状态。 |
| `update(patch)` | 更新允许的非结构字段。 |
| `on(type, listener)` | 监听控件事件。 |

**FloatingWindow**

`FloatingWindow` 是同一 Custom UI driver 上的 typed native toolbar。公开方法以本页各自 H2 为准；完整 TypeScript shape 还可参照 `types/FloatingWindow.d.ts`。

| 属性 | 用途 |
| --- | --- |
| `FloatingWindow.id` | 当前实例的 execution 内窗口标识；不是操作系统窗口 ID。 |

| 方法 | 用途 |
| --- | --- |
| `FloatingWindow.replaceButtons(buttons)` | macOS 原地替换已创建工具栏的整组按钮与分隔线。 |

## 公共状态与事件

`WindowState` 主要包含：

```ts
interface WindowState {
  id: string;
  sessionId: string;
  status: 'creating' | 'hidden' | 'visible' | 'closing' | 'closed' | 'failed';
  visible: boolean;
  bounds: {x:number; y:number; width:number; height:number};
  chrome?: 'system' | 'none';
  workArea?: {x:number; y:number; width:number; height:number};
  alwaysOnTop: boolean;
  draggable: boolean;
  revision: number;
  lastSequence: number;
  hostPid?: number;
  nativeWindowId?: number;
  onScreen: boolean;
  layer: number;
  alpha: number;
  toast?: ToastState;
  /** compatibility */
  notification?: ToastState;
}
```

Windows 可信窗口从 2.25.0 起通过 `chrome` 返回实际窗框。旧宿主和其他平台可省略该字段。

部分 macOS 原生工具条的 `workArea` 返回查询时所在屏幕的可用区域，与 `bounds` 共用桌面逻辑坐标；屏幕或 Dock 改变后须重新查询。缺省不表示整个显示器区域均可用。

公开事件为 `click`、`change`、`input`、`move`、`resize`、`key`、`interactionOutside`、`close`。事件带 `sessionId`、`windowId`、可选 `targetId`、`type`、单调 `sequence`、`timestamp` 以及相应的 `value` / `checked` / `bounds` / `reason`；`key` 的 `fields` 带按键及修饰键事实。

事件队列有界；仅高频 `input` / `move` / `resize` 可以在不越过 click/change/close 屏障时合并。溢出以 `UI_EVENT_QUEUE_OVERFLOW` 失败，不伪装成完整事件历史。

## ui.toast(messageOrOptions)

显示 execution-owned 原生 transient feedback。它不是操作系统通知。

**签名**

```ts
ui.toast(messageOrOptions: string | ToastOptions): Promise<ToastHandle>
```

**参数**

字符串等价于只提供 `message`。对象字段：

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `message` | string | 是 | 无 | 1–1024 个 Unicode 字符，不能全空白或包含 NUL。 |
| `caption` | string | 否 | `""` | 次要说明，最多 2048 字符。 |
| `image` | `{path:string}` / `null` | 否 | 无 | 执行脚本目录内的本地 PNG/JPEG；更新时 `null` 清除。 |
| `level` | `info \| success \| warning \| error` | 否 | `info` | 语义级别。 |
| `timeoutMs` | integer | 否 | `3000` | `0..86400000`；0 表示持续显示并保证可关闭。 |
| `timeoutProgress` | boolean | 否 | `false` | 显示剩余展示时间，不代表业务进度。 |
| `closable` | boolean | 否 | `false` | 是否显示关闭入口；`timeoutMs:0` 会规范化为 true。 |
| `progress` | object / `null` | 否 | 无 | `{min,max,value}` 或 `{indeterminate:true}`；`null` 用于更新时清除。 |
| `position` | object | 否 | `{mode:"auto"}` | `auto`、`absolute`、`anchor` 或同 execution FloatingWindow 的 `relative`。 |

**返回值**

`Promise<ToastHandle>`。创建成功不代表用户已经阅读。`getState().toast` 是首选状态视图；历史 `getState().notification` 仅用于兼容旧代码。

**行为与错误**

- 沿用当前 execution 的 UI capability；未授权抛 `UI_DISABLED`。
- 不激活应用、不抢键盘焦点，也不代表业务成功。
- 每个 execution 最多同时存在 3 个 Toast；长任务应更新同一个句柄。
- `image.path` 相对执行脚本目录解析，也接受该目录内的绝对路径；真实路径（含符号链接）必须留在该目录内。复用本地图片资源校验：PNG/JPEG 扩展名与内容一致、普通文件、1–524288 字节、宽高均为 1–1024px；拒绝 URL、远程图片和越界路径。读取或原生解码失败明确返回 `INVALID_SPEC`，更新失败保留原状态。
- 图片按原比例容纳在左侧约 56×56 逻辑像素区域，右侧为 message/caption；不修改应用正式 logo。无图时保留原布局。沿用 message 最多 3 行、caption 最多 2 行的有界展示，超长文字省略。
- `position:{mode:"anchor",horizontal:"right",vertical:"bottom",display:"active",margin:24}` 的 Toast 向上堆叠。同 execution、同实际屏幕且规范化 placement 完全相同的 bottom anchor 共用一组，按原生实测高度保持 8 个逻辑像素间距；关闭、尺寸更新或位置更新后重排。整组放不进工作区时创建/更新失败，不覆盖已有成员或越出工作区；显示器工作区变化后无法继续容纳的 Toast 以 `placement-unavailable` 关闭。
- 堆叠支持范围限于 bottom anchor（left/center/right）；不同 placement 或 execution 不参与彼此重排。其他 anchor 及原有 auto/relative 定位语义保持。
- Toast 本身不独立延长已经完成的业务脚本；需要等待展示结束时显式 `await toast.waitUntilClosed()`。
- 关闭 Toast 不取消业务任务。
- `relative` target 必须属于同一 execution；非法字段、位置和进度返回 `INVALID_SPEC`。

**示例**

```js
const toast = await ui.toast({
  message: '正在处理…',
  timeoutMs: 0,
  closable: true,
  progress: { min: 0, max: 10, value: 2 }
});

await toast.update({
  message: '已完成',
  level: 'success',
  progress: { min: 0, max: 10, value: 10 },
  timeoutMs: 1200
});

await toast.waitUntilClosed();
```

在执行脚本目录已存在 `assets/preview.png` 时，可创建图片 Toast；路径基准为脚本目录，启动命令从仓库根目录执行（例如 `./dist/opendesk -ui -script path/to/script.js`）。

```js
const preview = await ui.toast({
  message: '图片已准备好',
  caption: '本地预览',
  image: { path: 'assets/preview.png' },
  position: { mode: 'anchor', horizontal: 'right', vertical: 'bottom', display: 'active', margin: 24 }
});
await preview.update({ image: null });
await preview.close();
```

## ToastHandle.update(patch)

原位更新 Toast，不创建第二个提示。

**签名**

```ts
toast.update(patch: Partial<ToastOptions>): Promise<{
  applied: boolean;
  reason?: 'closed';
  state: WindowState;
}>
```

**参数**

`patch` 至少包含一个受支持字段。`image`、`progress` 与 `position` 完整替换，不深层 merge；`image:null` 清除图片，`progress:null` 清除进度。只有显式更新 `timeoutMs` 才重新计时。

**返回值**

成功为 `{applied:true,state}`；已经关闭时合法更新返回 `{applied:false,reason:'closed',state}`。

**行为与错误**

非法 patch 仍明确失败；所有 mutation 在句柄内串行。业务依赖顺序时应 `await` 每次更新。

**示例**

```js
await toast.update({ message: '第 3 / 12 步', progress: {min:0, max:12, value:3} });
```

## ToastHandle.close()

幂等关闭 Toast，不取消业务任务。

**签名**

```ts
toast.close(): Promise<WindowState>
```

**参数**

无。

**返回值**

关闭后的 `WindowState`。

**行为与错误**

与 timeout/用户关闭竞争时返回最终状态；真实 driver 故障仍明确报错。

**示例**

```js
await toast.close();
```

## ToastHandle.getState()

读取当前 Toast 与 native 窗口状态。

**签名**

```ts
toast.getState(): Promise<WindowState>
```

**参数**

无。

**返回值**

`WindowState`；首选读取 `state.toast`。`state.notification` 是 deprecated compatibility view。

**行为与错误**

可见状态只能证明 host 当前 surface 状态，不能证明用户已阅读。

**示例**

```js
console.log((await toast.getState()).toast?.remainingMs);
```

## ToastHandle.waitUntilClosed()

显式等待 Toast 被脚本、用户或 timeout 关闭。

**签名**

```ts
toast.waitUntilClosed(): Promise<WindowState>
```

**参数**

无。

**返回值**

关闭终态；execution 被取消时拒绝并清理资源。

**行为与错误**

只有明确观察这个 Promise 才让该等待参与 execution 生命周期；创建 Toast 本身不会让已结束业务无限存活。

**示例**

```js
await toast.waitUntilClosed();
```

## ui.notify(messageOrOptions)

**Compatibility / Deprecated**。这是 `ui.toast()` 的历史名称；Runtime、类型声明与 native backend 都不把它当成第二套发送机制。

**签名**

```ts
ui.notify(messageOrOptions: string | NotificationOptions): Promise<NotificationHandle>
```

`NotificationOptions` / `NotificationHandle` 是 `ToastOptions` / `ToastHandle` 的 deprecated 类型别名。现有脚本继续工作，新代码与新文档统一使用 `ui.toast()`。

系统通知不是这个方法；需要通知中心使用全局 [notify()](notify.md)。

## ui.getCapabilities()

同步读取当前 execution 的 UI 授权和 host 能力，不创建窗口、不打开权限提示。

**签名**

```ts
ui.getCapabilities(): Capabilities
```

**参数**

无。

**返回值**

关键字段：

| 字段 | 说明 |
| --- | --- |
| `enabled` | 当前 execution 是否获得 UI capability。 |
| `available` | 当前平台/host 是否已知可用。 |
| `activationSource` | `disabled` / `cli` / `projectConfig` / `httpRequest`。 |
| `platform` / `driver` | 当前平台与 native driver。 |
| `window` | position/size/lifecycle/`toast` 等窗口能力；迁移期仍可能包含内部 `notify` 兼容位。 |
| `controls` | `ui.createWindow()` HTML surface 的公开控件类型。 |
| `reason` | 不可用时的可选原因。 |

共享字段语义见 [Capability 状态模型](capabilities.md)。

**行为与错误**

此方法读取当前快照。Windows 在原生宿主完成能力协商前报告 `window.trustedWindow: false`。`ui.createWindow()` 和 `ui.createTrustedWindow()` 可直接调用。

**示例**

```js
console.log(ui.getCapabilities());
```

## ui.probeCapabilities()

在可选的 Windows 可信窗口分支前主动读取宿主能力。

**签名**

```ts
ui.probeCapabilities(): Promise<Capabilities>
```

**参数**

无。

**返回值**

`Promise<Capabilities>`，字段与 [ui.getCapabilities()](#uigetcapabilities) 相同。

**行为与错误**

需要已获授权的 UI capability。Windows 会启动原生宿主并读取协议 hello。旧宿主或不具备所需 WebView2 的宿主报告 `window.trustedWindow: false`，普通窗口按其原有条件可用。宿主找不到、无法启动或协议版本不符时返回相应宿主错误。其他平台读取当前能力。该方法不创建窗口。Windows 从 2.25.0 起协商 `window.dynamicChrome`。该值仅表示宿主支持，具体窗口还须获得 App Shell 授权。

**示例**

```js
const capabilities = await ui.probeCapabilities();
console.log(capabilities.window.trustedWindow);
```

## ui.createTrustedWindow(spec)

创建经 SHA-256 固定内容的本地自包含 HTML 窗口，可运行内联打包的 React。此入口独立于受限的 `ui.createWindow()`。

**签名**

```ts
ui.createTrustedWindow(spec: TrustedWindowSpec): Promise<TrustedWindowHandle>
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `spec.id` | string | 是 | 无 | 与普通窗口共享当前 execution 的 ID 空间。 |
| `spec.kind` | "normal" \| "floating" | 否 | "normal" | floating 沿用非激活 NSPanel，show 不主动抢焦点。 |
| `spec.title` | string | 否 | 空字符串 | 原生窗口标题。 |
| `spec.theme` | "system" \| "dark" | 否 | "system" | 原生窗口主题。Windows 11 深色模式可使标题栏与深色页面协调，页面颜色仍由 CSS 定义。 |
| `spec.chrome` | "system" \| "none" | 否 | "system" | `none` 仅用于 `kind: "floating"`，隐藏系统标题栏及窗口按钮。 |
| `spec.draggable` | boolean | 否 | false | `true` 仅用于 `chrome: "none"`，启用页面声明的拖动区。 |
| `spec.resizableWidth` | boolean | 否 | false | `true` 仅用于 `kind: "floating"` 且 `chrome: "none"`，启用原生窗口边缘和 AXSize 的宽度调整。 |
| `spec.cornerRadius` | number | 否 | 0 | 原生窗口四角的圆角半径，单位为 pt，范围为 0–32。正值仅用于 `kind: "floating"` 且 `chrome: "none"`。 |
| `spec.position` | ClawdeskUIInitialPosition | 是 | 无 | 与普通窗口相同的 absolute/anchor 初始位置。 |
| `spec.content.file` | string | 是 | 无 | `.html`/`.htm` 文件，必须位于内容根内。 |
| `spec.content.basePath` | string | 否 | 脚本目录 | 在脚本目录内解析的内容根；file 相对于该根解析。 |
| `spec.content.sha256` | string | 是 | 无 | 文件原始 UTF-8 字节的 64 位十六进制 SHA-256。 |

**返回值**

`Promise<TrustedWindowHandle>`：普通窗口 handle 加上 [postMessage](#trustedwindowhandlepostmessagevalue)。初始隐藏，显式 `show()` 显示。没有 DOM Controls；消息通过 `window.on('message', e => e.value)` 接收，也可用 `ui.on` 监听当前 execution。

**行为与错误**

支持 macOS 11+，以及 OpenDesk 2.17.0 起的 Windows x64、配套原生宿主和 Microsoft Edge WebView2 Runtime 131.0.2903.40 以上版本。Windows 支持 `kind: "normal"`、`chrome: "system"` 与双向 JSON 消息。`draggable: true`、`resizableWidth: true`、正值 `cornerRadius`、`show({focus: true})` 和页面的原生菜单、焦点关联仅用于对应的 macOS 配置。

需要通常的 UI 授权。未授权返回 `UI_DISABLED`。Windows 宿主版本过旧、缺 WebView2 或宿主无法启用所需 WebView2 接口时返回 `UNSUPPORTED_CAPABILITY`。`ui.probeCapabilities()` 可确认宿主是否声明支持。实际创建还须完成原生初始化和页面握手。

无标题栏的浮动面板在用户点击后可以接收键盘输入。页面负责提供关闭入口。配置了关闭策略的 App Mode 主浮窗在拥有键盘焦点时也可用 Cmd+W 执行该策略。用 `data-opendesk-drag` 标记独立、可见的矩形区域，并与交互控件并列放置。宿主随布局更新拖动区，避开重叠的已识别控件和对话框。原生 HTML 对话框打开时，或可见元素声明 `aria-modal="true"` 时，拖动区暂停。可通过 [setDraggable](#windowhandlesetdraggableenabled) 切换拖动。使用系统标题栏的可信窗口沿用原有的窗口背景拖动行为。

`resizableWidth: true` 保留调整时的窗口高度。页面仍可用 [setBounds](#windowhandlesetboundsbounds) 同时调整宽度和高度。该选项要求包含对应实现的 Runtime 与 macOS UI Host；其他窗口组合使用 `true` 会返回 `INVALID_SPEC`。

正值 `cornerRadius` 会裁切原生内容和窗口背景。窗口调整尺寸时继续使用设定的半径。参数越界或窗口组合无效时返回 `INVALID_SPEC`。该选项需要 Runtime 2.12.1 及配套的 macOS UI Host。

文件只读取一次，限制为 8 MiB UTF-8；摘要不符、越界路径、未知字段及混入 `html/css/assets/controls/trust/trustedContent` 等字段均为 `INVALID_SPEC`。内容须自包含：脚本与样式内联，图片可用 data URL；不提供相邻文件资源加载。普通 `ui.createWindow()` 仍拒绝脚本与所有 trusted 标记。

每窗使用固定 HTML 快照和独立随机 URL。macOS 使用非持久 WebKit 配置，Windows 使用独立的 WebView2 InPrivate 控制器、随机 HTTPS `.invalid` 源和内存文档响应。页面策略禁止后续导航、子框架、新窗口、下载、外部资源、连接、worker、form、object、eval 与外部脚本；支持内联脚本、样式和 data 图片。消息桥核对顶层文档、确切 URL 和窗口 nonce。桥只提供窗口消息，页面无法访问 OpenDesk Runtime 全局对象。Windows 平台的浏览器维护流量有独立的系统边界。

消息仅传 JSON 数据，不解释指令，不执行 Runtime 权限操作。接收方脚本自行决定如何处理数据。关闭或 execution 取消会停止加载并释放原生消息 handler、内容规则与固定资源；关闭后的 `postMessage` 返回 `INVALID_STATE`。不提供任意页面 JavaScript 执行 API。

**示例**

前提：脚本目录已有单文件打包 `app.html`，并已取得对应 SHA-256。将 `expectedSHA256` 设置为发布产物的实际摘要：

```js
const expectedSHA256 = '替换为 app.html 的 64 位 SHA-256';
const app = await ui.createTrustedWindow({
  id: 'localApp', kind: 'floating', title: 'Local React app',
  position: { mode: 'absolute', bounds: { x: 120, y: 120, width: 380, height: 480 } },
  content: { file: 'app.html', sha256: expectedSHA256 }
});
app.on('message', e => console.log(JSON.stringify(e.value)));
await app.show();
await app.postMessage({ type: 'initialize', value: 1 });
await app.waitUntilClosed();
```

## TrustedWindowHandle.show(options?)

显示可信窗口，可在用户主动打开面板或从辅助窗口返回时请求键盘焦点。

**签名**

```ts
handle.show(options?: { focus?: boolean }): Promise<WindowState>
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `options.focus` | boolean | 否 | false | `true` 仅支持 macOS 上 `kind: "floating"` 且 `chrome: "none"` 的可信窗口。 |

**返回值**

窗口可见后的 `WindowState`。传入 `focus: true` 时，宿主还会确认面板已成为 key window，且第一响应者位于 WebKit 视图中。

**行为与错误**

省略选项或传入 `focus: false` 时使用 [WindowHandle.show](#windowhandleshow) 的行为。`focus: true` 请求面板接收键盘事件，无需激活宿主应用，页面自行管理具体 DOM 元素的焦点。其他窗口配置返回 `UNSUPPORTED_CAPABILITY`。参数无效时返回 `INVALID_SPEC`。需要配套的 Runtime 和 macOS UI Host。宿主未确认焦点时返回 `UI_DRIVER_FAILURE`，此时窗口可能已经显示。

OpenDesk 2.23.0 的 macOS 受管提示词管理器使用内部可撤销显示：菜单唤回先于原生显示提交时，该次非 focused `show()` 可返回 `UI_CANCELED`。超时或传输失败表示结果未知，不能据此重放显示或恢复旧前台。此行为限定于已核验的受管入口。

**示例**

```js
await panel.show({ focus: true });
```

## TrustedWindowHandle.postMessage(value)

向本窗口的可信页面传递 JSON 数据。

**签名**

```ts
handle.postMessage(value: TrustedJSON): Promise<void>
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `value` | TrustedJSON | 是 | 无 | null、布尔、有限数字、字符串、数组或普通对象。 |

**返回值**

`Promise<void>`；表示数据已投递到页面桥，不代表业务处理完成。

**行为与错误**

两个方向均限制为 64 KiB UTF-8 JSON、最大深度 32、最多 4096 个值（根深度为 0）。拒绝 undefined、函数、非有限数、非 JSON 对象和循环引用。Runtime 发送非法数据为 `INVALID_SPEC`；页面发送非法数据会抛错，原生再次校验，不发出事件。native→web 使用固定函数与独立数据 arguments，不拼接消息到 JavaScript 源码。原生错误为 `UI_DRIVER_FAILURE`。

**示例**

```js
await app.postMessage({ type: 'refresh', ids: [1, 2] });
```

## window.OpenDeskApp.postMessage(value)

可信 HTML 页面将 JSON 发送到所属 Runtime 窗口。

**签名**

```ts
window.OpenDeskApp.postMessage(value: TrustedJSON): void
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `value` | TrustedJSON | 是 | 无 | 与 [handle.postMessage](#trustedwindowhandlepostmessagevalue) 相同的数据限制。 |

**返回值**

`undefined`。

**行为与错误**

此对象仅存在于可信 HTML 主页面，不存在于 Runtime。非法 JSON 或超限数据同步抛错；异步投递不保证 Runtime 已处理。Runtime 事件 `e.value` 保留 JSON null。

**示例**

```js
window.OpenDeskApp.postMessage({ type: 'save', value: { text: 'hello' } });
```

## window.OpenDeskApp.onMessage(handler)

可信 HTML 页面监听来自 Runtime 的 JSON 数据。

**签名**

```ts
window.OpenDeskApp.onMessage(handler: (value: TrustedJSON) => void): () => void
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `handler` | function | 是 | 无 | 参数直接是 JSON value。 |

**返回值**

幂等 unsubscribe 函数。

**行为与错误**

handler 必须为函数，否则同步抛出 TypeError。页面侧回调异常记录到页面控制台，不赋予 Runtime 权限。导航或关闭销毁页面监听器。

**示例**

```js
const unsubscribe = window.OpenDeskApp.onMessage(value => {
  document.querySelector('#root').textContent = JSON.stringify(value);
});
unsubscribe();
```

## window.OpenDeskApp.showMenu(items)

在可信 HTML 页面当前聚焦的按钮旁打开 macOS 原生菜单。

**签名**

```ts
window.OpenDeskApp.showMenu(items: readonly (OpenDeskTrustedMenuItem | null)[]): Promise<string | null>
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `items` | array | 是 | 无 | 1–24 行。用 `null` 分隔选项，分隔符不可位于首尾或连续出现。 |
| `items[].id` | string | 是 | 无 | 菜单内唯一，1–64 个 UTF-16 码元。 |
| `items[].title` | string | 是 | 无 | 1–128 个 UTF-16 码元，不含控制字符。 |
| `items[].enabled` | boolean | 否 | true | 是否可选。 |
| `items[].checked` | boolean | 否 | false | 是否显示选中勾。 |

**返回值**

选中项的 ID。菜单取消或无法呈现时返回 `null`。

**行为与错误**

需要支持此页面桥的 macOS UI Host。窗口须可见且拥有键盘焦点，当前 DOM 焦点须位于可见、可命中的 `button[aria-haspopup="menu"]`。宿主从页面读取锚点，在同一显示器的工作区向下或向上展开。移动窗口、改变大小、失去焦点或切换前台应用会取消菜单。每个窗口同时处理一份菜单。无效条目使 Promise 拒绝。输入超出可信 JSON 限制时同步抛错。

**示例**

在可信页面的点击或按键处理器中调用，先让对应按钮获得焦点。

```js
async function chooseSound(button) {
  button.focus();
  return window.OpenDeskApp.showMenu([
    { id: 'system', title: '系统声音', checked: true },
    null,
    { id: 'settings', title: '声音设置…' },
  ]);
}
```

## window.OpenDeskApp.linkFocusOwner(ownerId)

为隐藏的可信浮窗指定本次呈现的焦点归还目标。

**签名**

```ts
window.OpenDeskApp.linkFocusOwner(ownerId: string): Promise<boolean>
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `ownerId` | string | 是 | 无 | 同一 execution 中可见且拥有 WebKit 键盘焦点的无边框可信浮窗 ID。 |

**返回值**

创建关联后返回 `true`，调用方或归属窗口不满足条件时返回 `false`。

**行为与错误**

从隐藏且使用系统标题栏的可信浮窗页面调用。关联成功后，Runtime 调用浮窗的 `show()` 可使其获得键盘焦点，同时保留原前台应用。如果显示时归属窗已失去焦点，或前台应用曾切换，`show()` 返回 `INVALID_STATE`。浮窗关闭或隐藏时，宿主仅在浮窗仍有键盘焦点、归属窗仍可见且前台应用未切换时归还焦点。再次呈现需建立新的关联。

**示例**

在隐藏的可信浮窗页面接收 Runtime 传入的归属窗口 ID 时调用。

```js
window.OpenDeskApp.onMessage(async message => {
  if (message?.type !== 'link') return;
  const linked = await window.OpenDeskApp.linkFocusOwner(message.ownerId);
  window.OpenDeskApp.postMessage({ type: 'focusLinked', linked });
});
```

## ui.createWindow(spec)

创建隐藏的受限 HTML/CSS 窗口，返回 `WindowHandle`。业务 JavaScript 仍在外层 Runtime listener 中运行，HTML 不能直接取得 `mouse`、`File`、`http` 等全局能力。

**签名**

```ts
ui.createWindow(spec: WindowSpec): Promise<WindowHandle>
```

**参数**

核心字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 必填；同 execution 唯一。已关闭 id 也不复用。 |
| `kind` | `normal \| floating` | 默认 `normal`。 |
| `title` | string | native window title。 |
| `position` | discriminated union | 推荐：absolute `{mode:'absolute',bounds}` 或 anchor `{mode:'anchor',size,horizontal,vertical,margin?,display?}`。 |
| `bounds` | bounds | 已发布的 absolute compatibility 写法；新代码优先 `position`。 |
| `alwaysOnTop` | boolean | native 置顶。 |
| `draggable` | boolean | 是否允许声明 `data-opendesk-drag` 区域；旧内容中的 `data-clawdesk-drag` 仍作为兼容别名读取。 |
| `keyEvents` | boolean | 仅 normal HTML surface：由固定 bridge 发送 `key` 事件；不会开放 document script。 |
| `interactionGroup` | string | 同一 execution 内相关 surface 的稳定组名；组内切换不产生 `interactionOutside`。 |
| `theme` | `system \| dark` | 默认 `system`。 |
| `content` | object | 受限 HTML/CSS 与本地资源声明。 |

`position` 与旧 `bounds` 必须恰好提供一种，不能都省略或混用；新 `position` 也不能与旧 `size` / `placement` 混用。`title` 默认空字符串，`alwaysOnTop`、`draggable`、`keyEvents` 默认 `false`，省略 `interactionGroup` 表示没有声明分组。absolute bounds 必须包含有限坐标与正的有限宽高；anchor 必须提供 size，其他定位字段使用本页 placement 约束。

`content`：

| 字段 | 说明 |
| --- | --- |
| `file` | 推荐文件入口；脚本目录内 HTML 路径。 |
| `html` | 受限内联 HTML，或相对 `.html/.htm` 简写。与 `file` 二选一。 |
| `css` | 受限 inline CSS。 |
| `cssFile` | 脚本目录内 CSS 文件。 |
| `basePath` | 本地 `img` 资源根目录。 |

CSS 层叠顺序是 HTML `<style>` → `content.css` → `content.cssFile`。

明确禁止：业务 `<script>`、inline event handler、`autofocus`、远程 URL、`javascript:` / `file:` navigation、CSS `url()` / `@import` / `image-set()`、越出脚本目录的资源路径，以及未支持的 input 类型。

**返回值**

`Promise<WindowHandle>`；创建后默认隐藏，必须显式 `show()`。

**行为与错误**

未知字段、重复 id、非法资源、冲突 position 写法会 fail closed。Windows HTML surface 缺少 WebView2 时抛 `UNSUPPORTED_CAPABILITY`。

**示例**

```js
const panel = await ui.createWindow({
  id: 'statusPanel',
  position: {
    mode: 'anchor',
    size: {width: 420, height: 180},
    horizontal: 'right',
    vertical: 'bottom',
    margin: 16
  },
  content: {
    html: '<main id="main"><button id="run">Run</button><span id="status">Ready</span></main>',
    css: 'main{padding:16px}'
  }
});
await panel.show();
```

## ui.closeAll()

幂等关闭当前 execution 所有 Custom UI surface。

**签名**

```ts
ui.closeAll(): Promise<void>
```

**参数**

无。

**返回值**

`Promise<void>`。

**行为与错误**

只影响当前 execution 拥有的窗口；不会停止业务子进程或其他 execution。

**示例**

```js
await ui.closeAll();
```

## ui.on(type, listener)

监听当前 execution 的全部 Custom UI 事件。

**签名**

```ts
ui.on(type: EventType | '*', listener: (event: UIEvent) => void | Promise<void>): () => void
```

**参数**

`type` 为公开事件或 `*`；`listener` 在当前 EventLoop owner 上执行。

**返回值**

取消订阅函数。

**行为与错误**

未知事件类型失败；listener rejection 进入 Runtime async error 路径，不由 native goroutine 直接调用 Goja。

**示例**

```js
const off = ui.on('close', event => console.log(event.windowId));
off();
```

## WindowHandle.controls()

返回创建时解析出的公开控件稳定顺序。

**签名**

```ts
window.controls(): Array<{id:string; type:string; order:number}>
```

**参数**

无。

**返回值**

控件描述数组。

**行为与错误**

不暴露 `<style>` / `<meta>` / `<option>` 等内部节点。

**示例**

```js
console.log(panel.controls());
```

## WindowHandle.show()

显示 native 窗口。

**签名**

```ts
window.show(): Promise<WindowState>
```

**参数**

无。

**返回值**

可见后的 `WindowState`。

**行为与错误**

Floating kind 不主动抢焦点；只有 host 确认真正 on-screen 后才 resolve。

**示例**

```js
await panel.show();
```

## WindowHandle.hide()

暂时隐藏窗口，可用同一句柄再次 `show()`。

**签名**

```ts
window.hide(): Promise<WindowState>
```

**参数**

无。

**返回值**

隐藏后的状态。

**行为与错误**

`hide()` 不是终止；与 `close()` 语义不同。

**示例**

```js
await panel.hide();
```

## WindowHandle.close()

终止窗口并释放其资源。

**签名**

```ts
window.close(): Promise<WindowState>
```

**参数**

无。

**返回值**

关闭终态。

**行为与错误**

关闭后原 WindowHandle/ControlHandle 不再可用于重新显示或更新；同 execution 的 window id 也不复用。

**示例**

```js
await panel.close();
```

## WindowHandle.getState()

读取当前窗口状态。

**签名**

```ts
window.getState(): Promise<WindowState>
```

**参数**

无。

**返回值**

`WindowState`。

**行为与错误**

返回 host 已确认状态，不把声明值伪装成 native readback。

**示例**

```js
console.log(await panel.getState());
```

## WindowHandle.setBounds(bounds)

在一次请求中设置窗口的逻辑外框，可为获准的 Windows 可信主窗同时切换系统窗框。

**签名**

```ts
window.setBounds(bounds: {x:number; y:number; width:number; height:number; chrome?:"system" | "none"}): Promise<WindowState>
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `bounds.x` | number | 是 | 无 | 外框左边的桌面逻辑坐标。 |
| `bounds.y` | number | 是 | 无 | 外框顶边的桌面逻辑坐标。 |
| `bounds.width` | number | 是 | 无 | 外框逻辑宽度，必须为正。 |
| `bounds.height` | number | 是 | 无 | 外框逻辑高度，必须为正。 |
| `bounds.chrome` | "system" \| "none" | 否 | 保持当前值 | `system` 恢复系统标题栏和调整大小边框，`none` 隐藏系统窗框。 |

**返回值**

`Promise<WindowState>` 返回实际位置和大小。支持切换的 Windows 宿主还返回生效的 `chrome`。`bounds` 只包含几何字段。

**行为与错误**

- 窗口保留同一 HWND。初建 Windows 可信窗口只支持 `normal` 和默认 `system`。仅移动、缩放、置顶或隐藏再显示都会保留当前窗框。
- 显式传入 `chrome` 需要 OpenDesk 2.25.0 及支持 `window.dynamicChrome` 的 Windows 宿主。App Shell 按包、入口、清单主窗口和预先批准的 HTML 摘要授权，Runtime 还会核对实际加载的页面字节。当前仅批准录屏器及其评审版的控制台。自行声明 capability、窗口 ID 或内容摘要无法授权。设置窗、普通脚本、未授权窗口、旧宿主及 macOS 请求切换会收到 `UNSUPPORTED_CAPABILITY`。macOS 的创建期浮窗配置保持原有语义。
- 坐标和尺寸必须有限。非法窗框值或无效尺寸返回 `INVALID_SPEC`。校验或授权失败时保留原窗框和位置。宿主通信失败时先用 `getState()` 确认实际状态。
- 系统框占用外框内的部分空间。无框时客户区填满外框，页面按内容尺寸请求。宿主根据目标显示器 DPI 映射到设备像素，150% 下 304×54 对应 456×81。脚本无需再乘缩放比例。无框页面应提供恢复或关闭按钮，只给独立手柄设置 `app-region: drag`，锁定时移除此样式，按钮留在拖动区外。

**示例**

在获准的 Windows App Mode 主窗口脚本中，`panel` 为已创建的可信主窗句柄。保存原始外框，在操作结束时恢复。

```js
const ready = (await panel.getState()).bounds;
await panel.setBounds({...ready, width: 400, height: 64, chrome: 'none'});
await panel.setBounds({...ready, chrome: 'system'});
```

## WindowHandle.setPosition(x, y)

移动窗口而不改变尺寸。

**签名**

```ts
window.setPosition(x: number, y: number): Promise<WindowState>
```

**参数**

`x`、`y` 为有限 logical coordinates。

**返回值**

应用后的状态。

**行为与错误**

一次明确移动，不建立持续 anchor constraint。

**示例**

```js
await panel.setPosition(120, 80);
```

## WindowHandle.setPlacement(placement)

按目标显示器 work area 重新停靠窗口。

**签名**

```ts
window.setPlacement({horizontal, vertical, margin?, display?}): Promise<WindowState>
```

**参数**

`horizontal`: left/center/right；`vertical`: top/center/bottom；`display`: active/current/primary。`current` 只适用于已经创建的窗口。

**返回值**

应用后的状态。

**行为与错误**

Anchor 是一次重新定位动作；用户拖动或显示器拓扑变化不会偷偷自动重锚。

**示例**

```js
await panel.setPlacement({horizontal:'right', vertical:'bottom', margin:16, display:'current'});
```

## WindowHandle.setRelativeTo(anchor, options)

把窗口放在当前控件或其他已核验 surface 的真实 logical bounds 附近。

**签名**

```ts
window.setRelativeTo(anchor: Bounds, options: {preferredSides: Array<'above'|'below'|'left'|'right'>, align?: 'start'|'center'|'end', gap?: number}): Promise<WindowState>
```

**参数**

`anchor` 为正 finite logical desktop bounds。`preferredSides` 按优先级列出 1–4 个不重复方向；`align` 默认为 `center`；`gap` 默认为 `0`。

**返回值**

应用后的 host readback `WindowState`。

**行为与错误**

native host 从 anchor 选择显示器 work area，按优先方向放置；没有一侧完整容纳时会在首选方向内夹紧，绝不把窗口放到 work area 外。该操作是一次性定位，后续 anchor 移动需要调用方以新的 bounds 重调。非法 bounds、方向或不能容纳窗口时以 `INVALID_SPEC` 失败。

**示例**

```js
const listBounds = (await toolbar.getButtonState('list')).screenBounds;
await panel.setRelativeTo(listBounds, {preferredSides: ['above', 'below'], align: 'end', gap: 8});
```

## WindowHandle.setSize(width, height)

改变窗口尺寸。

**签名**

```ts
window.setSize(width: number, height: number): Promise<WindowState>
```

**参数**

正有限 number。

**返回值**

应用后的状态。

**行为与错误**

不隐式恢复先前 anchor。

**示例**

```js
await panel.setSize(500, 320);
```

## WindowHandle.setAlwaysOnTop(enabled)

更新 native 置顶状态。

**签名**

```ts
window.setAlwaysOnTop(enabled: boolean): Promise<WindowState>
```

**参数**

`enabled` boolean。

**返回值**

host readback。

**行为与错误**

只影响当前窗口层级。

**示例**

```js
await panel.setAlwaysOnTop(true);
```

## WindowHandle.setDraggable(enabled)

运行时切换声明的 native dragging 行为。

**签名**

```ts
window.setDraggable(enabled: boolean): Promise<WindowState>
```

**参数**

`enabled` boolean。

**返回值**

host readback。

**行为与错误**

HTML 中只有允许的 `data-opendesk-drag` 区域参与拖动；旧内容的 `data-clawdesk-drag` 仅作为兼容别名读取。

**示例**

```js
await panel.setDraggable(false);
```

## WindowHandle.waitUntilClosed()

显式等待窗口终结。

**签名**

```ts
window.waitUntilClosed(): Promise<WindowState>
```

**参数**

无。

**返回值**

关闭终态。

**行为与错误**

参与 execution 生命周期；不要用长 sleep 代替。

**示例**

```js
await panel.waitUntilClosed();
```

## WindowHandle.control(id)

获取一个稳定控件句柄。

**签名**

```ts
window.control(id: string): ControlHandle
```

**参数**

`id` 为公开控件 id。

**返回值**

`ControlHandle`。

**行为与错误**

未知 id 返回 `NOT_FOUND`。

**示例**

```js
const save = panel.control('save');
```

## WindowHandle.on(type, listener)

监听本窗口事件。

**签名**

```ts
window.on(type: EventType | '*', listener: UIEventListener): () => void
```

**参数**

公开事件类型与 listener。

**返回值**

取消订阅函数。

**行为与错误**

只接收本窗口事件。

**示例**

```js
const off = panel.on('move', event => console.log(event.bounds));
```

## ControlHandle.getState()

读取控件的实际状态。

**签名**

```ts
control.getState(): Promise<ControlState>
```

**参数**

无。

**返回值**

包含 id、type、值/checked/active/disabled/busy/error、localBounds/screenBounds 等当前公开状态。

**行为与错误**

关闭窗口后的句柄不可继续使用。

**示例**

```js
console.log(await save.getState());
```

## ControlHandle.update(patch)

更新允许的非结构控件状态。

**签名**

```ts
control.update(patch: ControlPatch): Promise<ControlState>
```

**参数**

按控件类型允许 `text`、内置 `icon`、`active`、`busy`、`error`、`value`、`checked`、`disabled`、`visible`、`classes`、`source`、`options` 的相应子集。

**返回值**

host 已应用的 `ControlState`。

**行为与错误**

空 patch、未知字段或控件类型不支持字段返回 `INVALID_SPEC` / `UNSUPPORTED_CAPABILITY`；不会静默忽略。

**示例**

```js
await save.update({text:'Saving…', disabled:true});
```

## ControlHandle.on(type, listener)

监听当前控件事件。

**签名**

```ts
control.on(type: EventType | '*', listener: UIEventListener): () => void
```

**参数**

事件类型与 listener。

**返回值**

取消订阅函数。

**行为与错误**

只接收该控件关联事件。

**示例**

```js
const off = save.on('click', () => console.log('save'));
```

## new FloatingWindow(options?)

声明 compact typed native toolbar；真正显示仍要求当前 execution 已授权 UI，并有可用的 Custom UI host。

**签名**

```ts
new FloatingWindow(options?: FloatingWindowOptions): FloatingWindow
```

**参数**

核心选项：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `id` | 自动生成 | 可选窗口标识，规则见 [FloatingWindow.id](#floatingwindowid)。 |
| `position` | 无 | `{mode:'absolute',x,y}` 或 `{mode:'anchor',horizontal,vertical,margin?,display?}`。 |
| `x` / `y` | `100 / 100` | 旧 absolute compatibility 写法；必须成对，不与 `position` 混用。 |
| `theme` | `dark` | 当前只支持 dark。 |
| `title` | `Toolbar` | native title。 |
| `alwaysOnTop` | `true` | native 置顶。 |
| `draggable` | `true` | 是否允许 native dragging。 |
| `keyboardNavigation` | `false` | macOS 原生按钮工具栏键盘导航。 |
| `orientation` | `horizontal` | horizontal 最多 32 个 content item；vertical 最多 82 个。 |
| `tooltipPosition` | `auto`（省略） | 不可变窗口选项：`'auto' \| 'right' \| 'left' \| 'top' \| 'bottom'`；macOS tooltip 首选方向。Windows 不接受显式字段，包括 `'auto'`。 |
| `toolbar.maxWidth` | `960` | horizontal 最大 outer width，60–960。 |
| `toolbar.maxColumns` | `19` | 仅 horizontal：每行最大 content item 数。 |
| `toolbar.maxRows` | 自动 | 仅 horizontal：1–32；与其他限制共同计算 capacity。 |

**返回值**

`FloatingWindow` 实例。

**行为与错误**

Button/Label/control 固定 40pt 高，结构项不占 content quota；布局超限或冲突 position 返回 `INVALID_SPEC`。显示前声明结构，显示后只允许非结构状态更新。

`keyboardNavigation: true` 允许通过窗口标题栏取得键盘焦点。Tab 和 Shift-Tab 循环访问可用按钮，空格或回车触发聚焦的按钮。工具栏须包含至少一个按钮，可搭配标签、分隔线和间隔。含输入框、下拉框等其他原生控件时，显示返回 `INVALID_SPEC`。Windows 启用此选项返回 `UNSUPPORTED_CAPABILITY`。

vertical 保持单列，最多 82 个 content item、163 个总 item；按完整内容自然增加高度，保持 40pt 目标、8pt 间距和原生标题栏，不滚动、不截断、不分页。vertical 不能设置 `maxWidth/maxColumns/maxRows`。需要锚点定位时仍受现有屏幕可用空间约束。

`tooltipPosition` 只在构造时指定，没有运行时 setter。空字符串、`null`、显式 `undefined`、未知枚举或非字符串均返回 `INVALID_SPEC`。Windows 对五个合法显式值（包括 `'auto'`）返回 `UNSUPPORTED_CAPABILITY`；省略字段保留原生 WinForms tooltip 行为。

macOS 省略或 `'auto'` 时，vertical 按 right、left、bottom、top 顺序尝试，horizontal 按 bottom、top、right、left 顺序尝试。显式方向先尝试首选侧，再尝试相反侧；首选 right/left 时余下依次为 bottom、top，首选 top/bottom 时余下依次为 right、left。先按正常测量尺寸（panel 宽度不超过 328pt）尝试全部方向，再按各侧可用空间重新换行并尝试全部方向。tooltip 始终与整个 toolbar 外框保持 8pt 间距，并完整位于屏幕可见区域内缩 6pt 的范围内；所有方向均无法完整容纳时抑制显示，不覆盖 toolbar。选择包含锚点中心的屏幕；中心不在任何屏幕时选择最近屏幕。窗口 move、resize、hide、close 均取消 tooltip。

方向选择不改变按钮的 `label`、tooltip 文本或 Accessibility name；`updateButton({label:...})` 仍同步更新这三者，可见 text/icon 保持独立。测量同时检查不可分割字形簇的实际墨迹边界；叠加音标等字形超出原生文本框安全行盒、无法完整呈现时抑制提示，完整 label 与 Accessibility name 仍保留。

**示例**

```js
const toolbar = new FloatingWindow({
  position: {mode:'anchor', horizontal:'right', vertical:'center', margin:16},
  toolbar: {maxColumns: 6}
});
```

## FloatingWindow.id

读取当前 toolbar 实例在所属 execution 内的窗口标识。

**签名**

```ts
readonly id: string
```

**参数**

无（属性读取）。

**返回值**

`string`。构造器的 `options.id` 去除首尾空白后非空时使用该值，且必须匹配
`[A-Za-z][A-Za-z0-9_-]{0,63}`；省略或空白值生成 `floating-toolbar-<递增序号>`。

**行为与错误**

- 标识在构造时分配，早于首次 `show()`；读取不创建 native 窗口、不请求权限，也不做外部 UI 定位。
- 同一 execution 内重复标识在构造时以 `DUPLICATE_ID` 失败，非法标识以 `INVALID_SPEC` 失败；属性读取本身没有异步等待或 native 错误。
- 类型将此属性视为只读。当前 JavaScript 对象未强制冻结该字段，手动赋值不会重命名底层窗口；不要赋值或删除。
- `hide()` / `close()` 不清空该字段；关闭后仍能读到原值，但这不证明窗口仍存在或可再次显示。它不是 OS window ID，也不承诺跨 execution 稳定。
- 构造及读取也以当前 execution 已获得显式 Custom UI 授权为前提：禁用 UI 的普通 MCP execution 不注入 `FloatingWindow`，直接构造会因全局名称未定义而失败，不能把它当作无授权的纯数据 API。授权边界见[平台、授权与运行模式](#平台授权与运行模式)。
- 已授权并注入构造器后，没有匹配的可用 native host 仍可声明实例并读取 id；真正显示才要求可用 host，并受 macOS/Windows 与 Linux 限制。读到字符串只证明构造与标识合同，不证明 UI host 可用、窗口已显示或桌面权限已取得。

**示例**

前提：宿主已显式授权当前 execution 的 Custom UI，并已注入 `FloatingWindow`。
以下仅声明并读取，不显示窗口、不调用 native 方法，也不请求或提升权限；不可在 UI 未授权的普通 MCP execution 中使用：

```js
const toolbar = new FloatingWindow({ id: 'status-toolbar' });
console.log(toolbar.id); // status-toolbar
```

## FloatingWindow.addButton(id, label, icon, callback?)

显示前增加 40×40pt native Button，可显示内置图标、图片或显式短文本。

**签名**

```ts
addButton(id: string, label: string, icon: IconSource, callback?: ButtonCallback): void
```

**参数**

`id` 稳定且唯一；`label` 同时是 tooltip 和 Accessibility name。`icon` 可以是审核过的内置 key、`{path, renderingMode?}` 的脚本目录内 PNG/JPEG，或仅含 `text` 的 `{text:'继续'}`。bare string 永远解释为内置 icon key。

`text` 必须包含 1–4 个紧凑 Unicode scalar，禁止任何空白或控制字符（包括格式控制字符）。内置 icon、image、text 三选一；空文本、过长文本、`text` 与 `path`/`renderingMode` 混用及未知字段均返回 `INVALID_SPEC`。`label` 始终独立提供 tooltip 与 Accessibility name，不被可见 text 替换。

内置目录见 [图标图鉴](../custom-ui/icon-list.html)。`ai.*` 与 `automation.*` 语义键用于业务意图，不要求业务代码知道 macOS SF Symbol / Windows glyph 映射。

**返回值**

`undefined`。

**行为与错误**

只能首次 show 前增加；callback single-flight，执行期间按钮进入 busy；失败产生 `UI_CALLBACK_FAILED` 并可由 `onError()` 观察。

**示例**

```js
toolbar.addButton('run', '运行', 'automation.run', async () => runRecipe());
toolbar.addButton('next', '继续当前任务', {text:'继续'}, async () => runRecipe());
```

## FloatingWindow.addLabel(id, text, options?)

显示前增加固定宽度 native status text。

**签名**

```ts
addLabel(id: string, text: string, options?: {
  width?: number;
  alignment?: 'leading'|'center'|'trailing';
  verticalAlignment?: 'top'|'center'|'bottom';
  tone?: 'primary'|'secondary'|'success'|'warning'|'error';
}): void
```

**参数**

宽度默认 120、范围 48–240；固定 40pt 高。

**返回值**

`undefined`。

**行为与错误**

显示后可更新文字/对齐/tone，但 width 不变。

**示例**

```js
toolbar.addLabel('status', 'Ready', {width:144, alignment:'center'});
```

## FloatingWindow.addSwitch(id, label, options?, callback?)

增加立即生效的 boolean Switch。

**签名**

```ts
addSwitch(id, label, {value?, disabled?, width?}?, callback?): void
```

**参数**

`value` 默认 false；`width` 默认 140，48–79 为紧凑 tooltip-only 可见标签模式。

**返回值**

`undefined`。

**行为与错误**

交互产生 `change`，event 提供 `value/checked`。

**示例**

```js
toolbar.addSwitch('live', '实时同步', {value:true}, e => console.log(e.checked));
```

## FloatingWindow.addCheckbox(id, label, options?, callback?)

增加独立选择 Checkbox。

**签名**

```ts
addCheckbox(id, label, {value?, disabled?, width?}?, callback?): void
```

**参数**

`value` 默认 false；Checkbox 之间不自动互斥。

**返回值**

`undefined`。

**行为与错误**

互斥选择请使用 `addSegmentedControl()`。

**示例**

```js
toolbar.addCheckbox('includeLogs', '包含日志', {value:true});
```

## FloatingWindow.addInput(id, label, options?, callback?)

增加单行原生输入。

**签名**

```ts
addInput(id, label, {value?, placeholder?, maxLength?, disabled?, width?}?, callback?): void
```

**参数**

`maxLength` 默认 256；width 默认 180。Input 不支持 autofocus。

**返回值**

`undefined`。

**行为与错误**

`show()` 保持 nonactivating；只有用户直接点击真实 input 才允许 host 激活并取得键盘焦点。事件类型为 `input`。

**示例**

```js
toolbar.addInput('query', '搜索', {maxLength:64, width:200}, e => console.log(e.value));
```

## FloatingWindow.addSelect(id, label, options, callback?)

增加固定 options 单选 Select。

**签名**

```ts
addSelect(id: string, label: string, options: ClawdeskFloatingSelectOptions, callback?: ClawdeskFloatingChoiceCallback): void
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `options.options` | `ClawdeskFloatingSelectOption[]` | 是 | — | 2–12 个选项，按声明顺序显示，`value` 唯一。 |
| `options.options[].value` | `string` | 是 | — | 选中的值，也是回调和状态读取使用的值。 |
| `options.options[].label` | `string` | 是 | — | 菜单项显示文字。 |
| `options.options[].separatorBefore` | `boolean` | 否 | `false` | macOS 专用。在该项之前插入不可选的分隔线。 |
| `options.options[].disabled` | `boolean` | 否 | `false` | macOS 专用。该选项仍可见，用户无法选择。 |
| `options.value` | `string` | 否 | 首个可用选项的值 | 初始值必须对应可用选项。 |
| `options.disabled` | `boolean` | 否 | `false` | 禁用整个 Select。 |
| `options.width` | `number` | 否 | `160` | 控件宽度，范围 80–360。 |

**返回值**

`undefined`。

**行为与错误**

选项和宽度在声明后固定。`updateControl()` 可更新整个控件的 `value` 和 `disabled`。初始值或更新值指向禁用选项，或者没有可用选项时，抛出 `INVALID_SPEC`。分隔线不计入选项数，不返回值，也不触发回调。`getControlState()` 的 `options` 保留选项顺序和取值为 `true` 的选项标记。

在 Windows 等非 macOS 平台，有效的 Select 声明为选项启用 `separatorBefore` 或 `disabled` 时同步抛出 `UNSUPPORTED_CAPABILITY`。在 `addSegmentedControl()` 启用任一字段时抛出 `INVALID_SPEC`。

**示例**

```js
toolbar.addSelect('quality', '质量', {options:[{value:'fast',label:'快速'},{value:'best',label:'最佳'}]});
```

## FloatingWindow.addSlider(id, label, options?, callback?)

增加按 step 吸附的有界数值 Slider。

**签名**

```ts
addSlider(id, label, {min?, max?, value?, step?, disabled?, width?}?, callback?): void
```

**参数**

默认 `min:0,max:100,step:1,value:min,width:180,disabled:false`。min/max/step/value 必须有限，`min < max`、`0 < step <= max-min`，value 位于闭区间内；width 范围 80–360。非法类型、范围或 width 在声明时同步抛 `INVALID_SPEC`。

**返回值**

`undefined`。

**行为与错误**

范围/step/width 创建后不可变。

**示例**

```js
toolbar.addSlider('volume', '音量', {min:0,max:10,value:4,step:1});
```

## FloatingWindow.addSegmentedControl(id, label, options, callback?)

增加 first-class 互斥选择组。

**签名**

```ts
addSegmentedControl(id, label, {options, value?, disabled?, width?}, callback?): void
```

**参数**

与 Select 相同的 2–12 个唯一 options。

**返回值**

`undefined`。

**行为与错误**

native Accessibility 以 group/radio-group 语义呈现；不提供零散 Radio/ButtonGroup 伪语义。

**示例**

```js
toolbar.addSegmentedControl('scope', '范围', {options:[{value:'page',label:'页面'},{value:'app',label:'应用'}]});
```

## FloatingWindow.addProgress(id, label, options?)

增加 determinate 或 indeterminate Progress。

**签名**

```ts
addProgress(id, label, {min?, max?, value?, indeterminate?, width?}?): void
```

**参数**

默认 `min:0,max:1,value:min`；width 默认 160。

**返回值**

`undefined`。

**行为与错误**

不可交互，没有 callback；可用 `updateControl()` 更新 value/indeterminate。

**示例**

```js
toolbar.addProgress('upload', '上传进度', {value:0.25});
```

## FloatingWindow.addSeparator(id)

显示前在相邻内容组之间增加 native divider。

**签名**

```ts
addSeparator(id: string): void
```

**参数**

唯一 item id。

**返回值**

`undefined`。

**行为与错误**

不能位于首尾、不能连续；没有 callback、focus 或 Accessibility element。

**示例**

```js
toolbar.addSeparator('main-help-divider');
```

## FloatingWindow.addSpacer(id)

显示前增加固定标准 group gap，不是 flexible space。

**签名**

```ts
addSpacer(id: string): void
```

**参数**

唯一 item id。

**返回值**

`undefined`。

**行为与错误**

与 Separator 一样只能位于两个 content group 之间。

**示例**

```js
toolbar.addSpacer('status-help-space');
```

## FloatingWindow.removeButton(id)

首次 show 前删除 Button 及需要清理的相邻结构边界。

**签名**

```ts
removeButton(id: string): void
```

**参数**

Button id。

**返回值**

`undefined`。

**行为与错误**

show 后返回 `INVALID_STATE`；不存在返回 `NOT_FOUND`。

**示例**

```js
toolbar.removeButton('temporary');
```

## FloatingWindow.replaceButtons(buttons)

在同一个 macOS 原生面板中按输入顺序原子替换整组 Button 和原生 Separator。

**签名**

```ts
type ToolbarReplacementItem = { label: string; icon: IconSource; callback?: ButtonCallback } | { separator: true }
replaceButtons(buttons: readonly ToolbarReplacementItem[]): Promise<string[]>
```

**参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| buttons | readonly ToolbarReplacementItem[] | 是 | 有序数组，至少含一个按钮，遵循当前工具栏的数量、换行和图片体积限制。 |
| label | string | 是 | 按钮的 tooltip 及 Accessibility name。 |
| icon | IconSource | 是 | 使用 [addButton](#floatingwindowaddbuttonid-label-icon-callback) 的内置图标、图片或短文本。 |
| callback | ButtonCallback | 否 | 由当前 execution 执行，遵循普通 Button 的 single-flight 规则。 |
| separator | `true` | 分隔线项必填 | 分隔线项仅声明此字段，必须位于两个按钮之间。它占用一个总项名额，保留全部按钮名额。 |

**返回值**

原生替换完成后，Promise 仅返回新按钮 ID，按按钮在输入中的声明顺序排列。分隔线 ID 由 Runtime 内部生成。返回的按钮 ID 可用于 `getButtonState`、`updateButton` 或 `onButtonClick`。

**行为与错误**

- 首次 show 成功后可对仍打开且只含 Button 和 Separator 的工具栏调用，包括已隐藏的工具栏。操作保留同一个原生面板、可见状态和层级，不激活窗口。调整尺寸时保持显式屏幕锚点，固定位置或手动移动后保持左上角。
- 继承当前 execution 的 Custom UI 授权。API 接受类型化声明及本地回调，调用方不能指定原生事件目标 ID 或传入 HTML、CSS。
- 已移除的按钮 ID 失效。替换进行中暂停按钮回调派发，已开始的回调仍可完成。
- 非 macOS 或缺少实现的 driver 返回 `NOT_SUPPORTED`。首次显示之前、关闭后或原工具栏含 Label、Spacer 或其他控件时返回 `INVALID_STATE`。重叠替换返回 `UI_BUSY`。非法声明返回 `INVALID_SPEC`，保留整组原有项。

**示例**

在 macOS 已获 Custom UI 授权的 execution 内，对已经 show 的 toolbar 调用：

```js
const [help] = await toolbar.replaceButtons([
  { label: '帮助', icon: { text: '帮助' }, callback: () => console.log('帮助') },
  { separator: true },
  { label: '计时', icon: 'timer' }
]);
console.log((await toolbar.getButtonState(help)).label);
```

## FloatingWindow.removeLabel(id)

首次 show 前删除 Label。

**签名**

```ts
removeLabel(id: string): void
```

**参数**

Label id。

**返回值**

`undefined`。

**行为与错误**

遵循与 removeButton 相同的生命周期限制。

**示例**

```js
toolbar.removeLabel('temporaryStatus');
```

## FloatingWindow.removeControl(id)

首次 show 前删除 Switch/Checkbox/Input/Select/Slider/SegmentedControl/Progress。

**签名**

```ts
removeControl(id: string): void
```

**参数**

control id。

**返回值**

`undefined`。

**行为与错误**

show 后返回 `INVALID_STATE`。

**示例**

```js
toolbar.removeControl('temporaryFilter');
```

## FloatingWindow.updateButton(id, patch)

更新 Button 的非结构状态。

**签名**

```ts
updateButton(id: string, patch: {
  icon?: IconSource;
  label?: string;
  active?: boolean;
  disabled?: boolean;
  busy?: boolean;
  error?: string | null;
  badge?: string | number | null;
}): Promise<ButtonState>
```

**参数**

`active` 是持久业务状态，不是 pressed；普通一次性动作通常保持 false。badge string 为 1–4 Unicode 字符，number 为 0–999，null 清除。

**返回值**

native readback `ButtonState`。

**行为与错误**

更新不改变 40×40pt 外框；未知字段或非法资源 fail closed。`patch.icon` 使用与 [addButton](#floatingwindowaddbuttonid-label-icon-callback) 相同的 `IconSource`，可用 `{text:'继续'}` 在内置图标、图片和短文本之间切换；替换完整显示源，保留独立 `label`，除非同时更新它。

**示例**

```js
await toolbar.updateButton('inbox', {badge:12, active:true});
```

## FloatingWindow.updateLabel(id, patch)

更新 Label text/alignment/verticalAlignment/tone。

**签名**

```ts
updateLabel(id: string, patch: LabelPatch): Promise<LabelState>
```

**参数**

至少一个可更新字段；width 不可更新。

**返回值**

native readback `LabelState`。

**行为与错误**

固定几何不变。

**示例**

```js
await toolbar.updateLabel('status', {text:'Completed', tone:'success'});
```

## FloatingWindow.updateControl(id, patch)

按 control kind 更新允许的运行时字段。

**签名**

```ts
updateControl(id: string, patch: ControlPatch): Promise<ControlState>
```

**参数**

Toggle: `checked/disabled`；Input: `value/placeholder/disabled`；Select/Segmented: `value/disabled`；Slider: `value/disabled`；Progress: `value/indeterminate`。

**返回值**

native readback `ControlState`。

**行为与错误**

width、choice options、范围/step、maxLength 等结构字段不可更新。

**示例**

```js
await toolbar.updateControl('upload', {value:0.6});
```

## FloatingWindow.getButtonState(id)

读取 Button 逻辑/native/Accessibility/bounds 状态。

**签名**

```ts
getButtonState(id: string): Promise<ButtonState>
```

**参数**

Button id。

**返回值**

包含 label/icon/active/disabled/busy/error/badge/revision/tooltip/Accessibility/localBounds/screenBounds 等。text 按钮的 `icon` 回读 `{text:'继续'}`，`iconPresentation` 仅为 `{kind:'text'}`，`renderedText` 是实际可见文字：busy 时仅显示旋转指示器，`renderedText` 为空，完成后恢复声明文字；内置图标/图片的 `renderedText` 为空。busy 不改写声明文字、tooltip 或来自独立 `label` 的 Accessibility name。

**行为与错误**

未知或非 Button id 返回 `NOT_FOUND`。

**示例**

```js
console.log(await toolbar.getButtonState('run'));
```

## FloatingWindow.getLabelState(id)

读取 Label native 布局与 Accessibility 状态。

**签名**

```ts
getLabelState(id: string): Promise<LabelState>
```

**参数**

Label id。

**返回值**

包含完整 text、alignment、tone、truncated、renderedTextBounds、Accessibility 与 bounds。

**行为与错误**

显示前 native-only bounds 为零值。

**示例**

```js
console.log(await toolbar.getLabelState('status'));
```

## FloatingWindow.getControlState(id)

读取 typed control 的 value/native/Accessibility/bounds 状态。

**签名**

```ts
getControlState(id: string): Promise<ControlState>
```

**参数**

control id。

**返回值**

根据 `type` 返回 toggle/input/choice/slider/progress discriminated state。

**行为与错误**

未知或错误 item kind 返回 `NOT_FOUND`。

**示例**

```js
console.log(await toolbar.getControlState('scope'));
```

## FloatingWindow.show()

创建或显示 native toolbar。

**签名**

```ts
show(): Promise<WindowState>
```

**参数**

无。

**返回值**

显示后的共享 `WindowState`。

**行为与错误**

首次 show 前必须至少有一个 content item，且结构边界闭合合法。

首次创建或显示失败会 reject；如果失败后的清理也失败，错误消息同时保留原始原因与 cleanup 失败。资源仍由当前 execution 管理，应关闭或等待 execution 清理，不能因 show reject 就假定原生资源不存在。

**示例**

```js
await toolbar.show();
```

## FloatingWindow.hide()

隐藏 toolbar，但不终止实例。

**签名**

```ts
hide(): Promise<WindowState | null>
```

**参数**

无。

**返回值**

隐藏状态或兼容 null。

**行为与错误**

之后可以再次 show。

**示例**

```js
await toolbar.hide();
```

## FloatingWindow.close()

关闭 toolbar 并释放 native 资源。

**签名**

```ts
close(): Promise<WindowState | null>
```

**参数**

无。

**返回值**

关闭状态或兼容 null。

**行为与错误**

终结后不可继续修改。首次 `show()` 的创建或显示仍在途时，`close()` 会取消该创建并等待其交回资源；即使 native driver 忽略取消并迟到交付窗口，也必须关闭后才能成功返回，成功后不会再由该创建发起 Show。

取消/Show 失败后的 worker 清理，以及 native 创建已交付资源但首次状态读取失败后的清理，均使用独立、最多三秒的 cleanup context，避免已取消 context 跳过清理或无期限持有窗口操作锁。该清理失败不会报告创建成功；窗口引用与 ID 继续由 owner 保留。显式 `close()` 若因 native close 失败而 reject，可重试 `close()`，不能重试 show 来创建第二个窗口。原生调用仍需 driver 响应 context；本合同不保证强制中断任意系统调用。

**示例**

```js
await toolbar.close();
```

## FloatingWindow.getState()

读取共享 WindowState；首次 show 前可返回完整声明的 hidden state。

**签名**

```ts
getState(): Promise<WindowState>
```

**参数**

无。

**返回值**

当前状态。

**行为与错误**

host-only identity/bounds 在尚未创建时为零值/未提供。

**示例**

```js
console.log(await toolbar.getState());
```

## FloatingWindow.setPosition(x, y)

按 absolute logical coordinate 移动 toolbar。

**签名**

```ts
setPosition(x: number, y: number): Promise<Bounds | WindowState>
```

**参数**

有限 number。

**返回值**

首次创建完成前只保存本地声明并 resolve `Bounds`；窗口已创建后 resolve host readback `WindowState`。

**行为与错误**

成功后当前位置成为 absolute 结果。参数校验错误同步抛出；已有窗口的 native 操作错误通过 Promise 拒绝。首次 show 尚在途时应等待 show 完成再做运行时移动。

**示例**

```js
await toolbar.setPosition(100, 100);
```

## FloatingWindow.setPlacement(placement)

按显示器 work area 重新锚定 toolbar。

**签名**

```ts
setPlacement(placement: WindowPlacement): Promise<WindowPlacement | WindowState>
```

**参数**

left/center/right × top/center/bottom，可选 margin/display。

**返回值**

首次创建完成前保存本地 normalized `WindowPlacement` 并 resolve 该声明；已有窗口时 resolve host readback `WindowState`。

**行为与错误**

一次性明确重定位，不是持续布局约束。未创建窗口时 `display: 'current'` 不可用，会同步抛出错误；参数/normalize 错误也同步抛出。已有窗口操作错误通过 Promise 拒绝。

**示例**

```js
await toolbar.setPlacement({horizontal:'right', vertical:'center', margin:16, display:'current'});
```

## FloatingWindow.onButtonClick(buttonID, callback)

为已声明 Button 绑定或替换 callback。

**签名**

```ts
onButtonClick(buttonID: string, callback: ButtonCallback): void
```

**参数**

Button id 与 callback。

**返回值**

`undefined`。

**行为与错误**

callback 在所属 EventLoop owner 上执行，并按按钮 single-flight 处理。

**示例**

```js
toolbar.onButtonClick('run', async () => runRecipe());
```

## FloatingWindow.onControlChange(controlID, callback)

为交互 control 绑定或替换 callback。

**签名**

```ts
onControlChange(controlID: string, callback: ControlCallback): void
```

**参数**

control id 与 callback。

**返回值**

`undefined`。

**行为与错误**

Input 发 `input`；其余可交互 control 发 `change`。Progress 不可绑定。

**示例**

```js
toolbar.onControlChange('live', e => console.log(e.value));
```

## FloatingWindow.onError(callback)

接收 toolbar callback failure。

**签名**

```ts
onError(callback: (error: ClawdeskUIError) => unknown | Promise<unknown>): void
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `callback` | `(error: ClawdeskUIError) => unknown \| Promise<unknown>` | 是 | 无 | 接收 toolbar 回调错误。 |

**返回值**

`undefined`。

**行为与错误**

按钮的回调失败时，handler 收到 `UI_CALLBACK_FAILED`，其 `operation`、`windowId`、`targetId` 和 `capability` 标识失败来源。传入非函数会同步抛出 `INVALID_SPEC`。窗口和驱动操作的失败由各自的调用报告。

**示例**

```js
toolbar.onError(error => console.error(error.code, error.targetId));
```

## FloatingWindow.setAlwaysOnTop(alwaysOnTop)

切换 native window level。

**签名**

```ts
setAlwaysOnTop(alwaysOnTop: boolean): Promise<boolean | WindowState>
```

**参数**

boolean。

**返回值**

首次创建完成前保存本地声明并 resolve boolean；已有窗口时 resolve host readback `WindowState`。

**行为与错误**

不改变业务状态。本地声明成功不是已修改 native window level；已有窗口的 driver 错误通过 Promise 拒绝。

**示例**

```js
await toolbar.setAlwaysOnTop(true);
```

## FloatingWindow.setDraggable(enabled)

运行时切换 native dragging。

**签名**

```ts
setDraggable(enabled: boolean): Promise<WindowState>
```

**参数**

boolean。

**返回值**

首次创建完成前返回本地 declared `WindowState`（hidden、visible=false、onScreen=false），没有调用 host；已有窗口时返回 host readback。

**行为与错误**

不重新创建 toolbar。非 boolean 参数、无效本地结构会同步抛错；已有窗口的 native 操作错误通过 Promise 拒绝。

**示例**

```js
await toolbar.setDraggable(false);
```

## FloatingWindow.on(type, listener)

监听 toolbar 的 `move` / `close` 生命周期。

**签名**

```ts
on(type: 'move'|'close', listener: UIEventListener): () => void
```

**参数**

生命周期类型和 listener。

**返回值**

取消订阅函数。

**行为与错误**

Button activation 仍由 addButton/onButtonClick 管理，不走这个 lifecycle listener。

**示例**

```js
const off = toolbar.on('move', e => console.log(e.bounds));
```

## FloatingWindow.waitUntilClosed()

等待 toolbar 关闭并保持当前 execution 的这段异步工作存活。

**签名**

```ts
waitUntilClosed(): Promise<WindowState>
```

**参数**

无。

**返回值**

关闭终态。

**行为与错误**

必须先 `await toolbar.show()`；首次 show 完成前调用会同步抛 `INVALID_STATE`。已取得窗口后返回等待关闭的 Promise，execution 取消通过 Promise 拒绝。

**示例**

```js
await toolbar.waitUntilClosed();
```

## FloatingWindow.run()

**Deprecated / Compatibility**。等价于 `waitUntilClosed()`；新代码不要继续扩散这个名称。

**签名**

```ts
run(): Promise<WindowState>
```

**参数**

无。

**返回值**

与 `waitUntilClosed()` 相同。

**行为与错误**

没有独立 run loop，也不会创建第二个 Runtime。与 waitUntilClosed 相同，必须先 await show；创建未完成时同步抛 INVALID_STATE。

**示例**

```js
await toolbar.waitUntilClosed();
```

## 错误

Custom UI 常见结构化错误：

| code | 含义 |
| --- | --- |
| `UI_DISABLED` | 当前 execution 未获得 UI capability。 |
| `UNSUPPORTED_PLATFORM` / `UNSUPPORTED_CAPABILITY` | 平台、host 或具体能力不支持。 |
| `INVALID_SPEC` | Window/Toolbar/Toast/control/icon/update 参数非法。 |
| `DUPLICATE_ID` / `NOT_FOUND` | id 重复或目标不存在。 |
| `INVALID_STATE` / `UI_BUSY` / `UI_CANCELED` | 生命周期阶段错误、资源忙或 execution 取消。 |
| `UI_EVENT_QUEUE_OVERFLOW` / `UI_DRIVER_FAILURE` / `UI_HOST_NOT_FOUND` | event queue、driver 或 host 故障。 |
| `UI_CALLBACK_FAILED` | Button/control callback 抛错或 rejection。 |

错误可带 `operation`、`windowId`、`targetId`、`capability`。操作失败与失败清理同时发生时，`message` 保留原始原因与可识别的 `cleanup failed` 原因；结构化字段继续标识主操作错误。不要用 UI 可见性当业务成功证据。

## 主题、图标与详细设计规范

### 主题与 CSS surface

`ui.createWindow(spec).theme` 只接受 `system` 或 `dark`，默认 `system`；
`FloatingWindow` 固定使用 `dark`。主题在创建时声明，不能通过
`ControlHandle.update()` 切换；切换时应关闭旧窗口并用新的 window id 创建新窗口。

主题不会生成设计 token，也不会把任意 CSS 颜色自动换成另一套颜色。HTML/CSS surface 的背景、文字、边框、焦点环和状态色必须由脚本明确声明。需要稳定截图和跨平台示例时，优先 `theme: "dark"` 加显式 CSS token；跟随系统时使用 `theme: "system"`，并声明合适的 `color-scheme`、测试浅色与深色外观。

文件型内容的 CSS 层叠顺序固定为 HTML 内的 `<style>`、`content.css`、`content.cssFile`；CSS 只作用于当前窗口内容，不是全局样式表。HTML、CSS 与图片资源必须位于脚本目录内；不支持 CSS `url()`、`image-set()`、`@import`、CSS escape、远程 stylesheet 或远程图片，HTML 也不能包含 `<script>` 或 inline event handler。交互逻辑由外层 JavaScript 通过 `panel.control(id).on(...)` 注册。

`ui.createWindow()` 的 `button`、`input`、`textarea`、`select` 由 WKWebView 或 WebView2 绘制并通过 Custom UI bridge 提供稳定 id、状态 readback 与事件；它们不是 `FloatingWindow` 的 AppKit/WinForms 控件。`FloatingWindow` 没有 CSS surface，宽度、选项和状态必须通过对应声明以及 `updateButton()` / `updateControl()` 更新。

本 Reference 维护公共 API contract；视觉设计、token、平台差异和图标选型工具单独维护：

- [Custom UI 主题与控件规范](../custom-ui/theme-guide.md)
- [内置图标图鉴](../custom-ui/icon-list.html)
- `pkg/customui/assets/toolbar-icons-v1.json`：内置 icon registry 的源码事实源
- `types/FloatingWindowIconKey.generated.d.ts`：由同一 registry 生成的类型补全

FloatingWindow 的 `{text}` 显式显示 1–4 个紧凑 Unicode scalar，保持 40×40pt 外框与独立 label；string icon 只表示内置 key；自定义 PNG/JPEG 必须使用 `{path, renderingMode?}` 对象形式，并被限制在执行脚本目录内。`original` 保留原色，`template` 使用 native state tint。

## 生命周期与实现边界

用户事件内部链路是：

```text
DOM / WKWebView / WebView2 / native control
→ native host
→ bounded Go event queue
→ EventLoop.RunOnLoop
→ Goja listener
```

普通脚本只依赖本页公共对象，不依赖内部 bridge 名称。`close()`、`closeAll()`、execution timeout/cancel/teardown 都会释放当前 execution 拥有的窗口、listener 与 pending callback。Custom UI 不保存业务成功事实；需要验收时仍应使用日志、Execution artifact 或业务 postcondition。
