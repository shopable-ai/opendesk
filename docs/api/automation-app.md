---
docType: reference
title: automation.app API
description: 当前 App Mode 应用的 Shell action、菜单状态、退出、capability introspection 与无界面 App Automation 注册 SDK API。
order: 210
---

# automation.app

`automation.app` 是**当前 App Mode execution 与自己的 App Shell 交互**的 JavaScript API。

它只有在 `opendesk -app <package-dir>` 启动的应用上下文中具有完整能力。普通 `-script`、`-script-text`、HTTP、MCP、Scheduler 等 execution 可以查询 `getCapabilities()`，但不能使用 App Mode 专属的 action、菜单 mutation 和 quit 能力。

先读 [App Mode 与 App Shell](app-shell.md) 可以快速理解 `-app`、Manifest、App Shell、`automation.app` 与大写 `App` 的关系。

## API 一览

| 方法 | 用途 |
| --- | --- |
| `automation.app.onAction(handler, options?)` | 接收当前 App Shell action，可选接管用户退出请求。 |
| `automation.app.updateMenuItem(id, patch)` | 更新 Manifest 中一个已经存在的菜单项显示状态。 |
| `automation.app.updateTray(patch)` | 更新 macOS 上现有菜单栏图标和提示文字。 |
| `automation.app.quit()` | 请求当前 App Mode 应用沿统一 Execution 生命周期退出。 |
| `automation.app.automation` | 当前 App Mode 应用的无界面受控自动化注册与 JS 组合 SDK 命名空间。 |
| `automation.app.automation.register(registration)` | 在当前 App Mode 宿主注册受控操作目录与私有 IPC 端点。 |
| `automation.app.automation.schema(properties?, requiredOrOptions?)` | 构建严格 JSON Schema（默认 `additionalProperties: false`）与基础字段约束。 |
| `automation.app.automation.readOperation(spec)` | 构建带 `readOnlyHint`/`idempotentHint` 与 `host.fence()` 保护的只读操作描述。 |
| `automation.app.automation.writeOperation(spec)` | 构建带 `config.write` 默认作用域与副作用标注的写操作描述。 |
| `automation.app.automation.createTransactionOperations(config)` | 生成标准化 `preview -> apply -> status -> undo` 原子事务操作组。 |
| `automation.app.automation.monotonicMs()` | 返回进程单调递增毫秒时间戳，用于预览过期与并发租约计算。 |
| `automation.app.automation.available` | 指示当前 execution 是否处于 App Mode 且支持 `register()`。 |
| `automation.app.getCapabilities()` | 可选的 execution-context / capability 探测；主要用于共享代码和兼容性判断。 |

## 公共约定

### 主业务链路

`automation.app` 的主业务关系是：

```text
App Shell action
      |
      v
automation.app.onAction(handler)
      |
      +--> ordinary OpenDesk business APIs
      |
      +--> automation.app.updateMenuItem(...)
      |
      +--> automation.app.quit()
```

`getCapabilities()` 不在这条 action 主链路里。它是只读探测接口，用于判断当前 execution 是否拥有 App Shell，以及读取当前 package identity 等宿主信息。

### App Mode 与普通 Script Mode

App Mode：

```bash
opendesk -app ./my-app
```

普通脚本：

```bash
opendesk -script task.js
```

两者都可以运行普通 OpenDesk JavaScript，但只有前者由 App Shell 拥有。

在非 App Mode execution 中：

- `getCapabilities()` 返回 disabled / unavailable capability 信息，不触发 App Mode；
- `onAction()`、`updateMenuItem()`、`updateTray()`、`quit()` 失败并返回/抛出 `APP_MODE_DISABLED`。

### Action id 与 menu item id

Manifest 中：

```json
{
  "id": "sync.menu",
  "label": "Sync now",
  "action": "sync.now"
}
```

这里有两个不同 identity：

- `id`：Native menu item 的稳定定位键，传给 `updateMenuItem(id, patch)`；
- `action`：业务 action，点击后作为 `event.id` 传给 `onAction(handler)`。

多个菜单项可以复用同一个业务 `action`，但可更新的 menu item `id` 必须稳定且唯一。

## automation.app.onAction(handler)

在当前 App Mode JavaScript Runtime 中订阅 App Shell action。

**签名**

```ts
automation.app.onAction(
  handler: (event: OpenDeskAppActionEvent) => void | Promise<void>,
  options?: { guardQuit?: boolean },
): () => void;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `handler` | `(event) => void \| Promise<void>` | 是 | 无 | 当前 Runtime 的 action handler。 |
| `options.guardQuit` | `boolean` | 否 | `false` | 由此 handler 决定是否响应原生退出请求。每个 Execution 最多注册一个退出守卫。 |

当前 `event` 至少包含：

```ts
interface OpenDeskAppActionEvent {
  id: string;
  source: string;
  observedAtMs?: number;
  nativeGeneration?: number;
}
```

当前 source 包括 `tray-primary`、`tray-menu`、`second-instance`、`app-activation`，以及 `window-menu`（macOS 窗口应用菜单）和 `window-close`（App Mode 主窗口的系统关闭操作）。

可选的 `observedAtMs`（宿主观察时的 Unix 毫秒）和 `nativeGeneration`（当前受管 macOS 宿主世代）仅用于诊断关联，不保证每种动作均有这些字段，也不作为动作完成回执。

**返回值**

同步返回一个幂等 unsubscribe 函数。调用后不再向该 handler 分发后续 action。

**行为与错误**

- Handler 按注册顺序进入当前 Execution 的事件循环；不会为一个 Tray/Menu action 创建新的 Runtime。
- Handler 返回 Promise 时 Runtime 会观察 rejection；同步抛错或 Promise rejection 进入当前 execution 的异步错误处理。
- 注册 `guardQuit: true` 后，从原生状态菜单退出、关闭采用 `closeBehavior: "quit"` 的主窗口，或在 macOS 从窗口的应用菜单、⌘Q、Dock 退出时，仅向该守卫分发 `app.quit-requested`。系统关闭主窗口时，宿主保留窗口直至应用明确退出；辅助窗口和 `hide` 不受影响。应用继续运行；守卫可以先确认或保存草稿，之后用 `automation.app.quit()` 明确退出。回调返回或报错本身不会退出。取消订阅移除守卫。强制退出、系统终止和进程崩溃不受守卫承诺保护。
- shutdown 开始后拒绝新的 listener，尚未进入 Runtime 的待分发 action 会停止继续进入业务代码。
- 非函数 handler、无效 options 或重复注册退出守卫抛 `INVALID_ARGUMENT`。
- 非 App Mode execution 抛 `APP_MODE_DISABLED`。
- 应用已进入退出阶段时抛 `APP_QUITTING`。

**示例**

```js
const unsubscribe = automation.app.onAction(async event => {
  if (event.id === 'sync.now') {
    await automation.app.updateMenuItem('sync.menu', {
      label: 'Syncing…',
      enabled: false,
    });

    // 继续调用普通 OpenDesk API 完成业务任务。
  }
});
```

## automation.app.updateMenuItem(id, patch)

更新 Manifest 中一个已经存在的业务菜单项。

**签名**

```ts
automation.app.updateMenuItem(
  id: string,
  patch: OpenDeskAppMenuItemPatch,
): Promise<void>;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `string` | 是 | 无 | Manifest menu item 的稳定 `id`；不是业务 `action`。 |
| `patch` | `OpenDeskAppMenuItemPatch` | 是 | 无 | `label`、`enabled`、`visible` 中至少提供一个字段。 |

`patch`：

```ts
interface OpenDeskAppMenuItemPatch {
  label?: string;
  enabled?: boolean;
  visible?: boolean;
}
```

**返回值**

Native menu mutation 完成后 resolve `undefined` 的 Promise。

**行为与错误**

- 只更新 Manifest 已声明的既有 menu item；P0 不通过这个 API 创建、删除或重排菜单结构。
- 空 patch、未知字段、无效类型或非法 label 返回参数错误。
- 未知 `id`、Shell backend 更新失败或应用正在退出时拒绝更新。
- 没有 action 的 status-only item 必须由 Manifest 明确为不可交互状态，不能通过 Runtime mutation 把它变成新的业务入口。
- 非 App Mode execution 返回/抛出 `APP_MODE_DISABLED`。

**示例**

```js
await automation.app.updateMenuItem('sync.menu', {
  label: 'Syncing…',
  enabled: false,
});
```

## automation.app.updateTray(patch)

更新当前 macOS App Mode 应用已有的菜单栏图标和提示文字。

**签名**

```ts
automation.app.updateTray(patch: OpenDeskAppTrayPatch): Promise<void>;
```

**参数**

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `patch` | `OpenDeskAppTrayPatch` | 是 | 无 | 至少提供 `icon` 或 `tooltip`。 |
| `patch.icon` | `string` | 否 | 保留当前图标 | 包根目录相对的 PNG 路径，沿用 Manifest 的 macOS 托盘图标校验。 |
| `patch.tooltip` | `string` | 否 | 保留当前提示文字 | 同时用于菜单栏按钮的无障碍名称。空字符串清除提示文字和设置的无障碍名称。 |

**返回值**

当前菜单栏按钮应用更新后 resolve `undefined`。

**行为与错误**

- 需要已启动、启用托盘的 macOS AppKit 宿主。Windows 的通知区域继续使用 Manifest 定义的图标及提示文字。使用 Windows 等不支持的原生托盘后端时，合法更新拒绝为 `UNSUPPORTED_PLATFORM`。
- PNG 必须是包内常规文件，符号链接的目标也必须位于包内。接受 16–1024 像素的方形 PNG。带透明度的单色图标由系统着色，彩色图标保留原色。菜单栏显示尺寸沿用启动时的 18 点。
- 图标与提示文字可在同一次调用中更新。AppKit 在主线程变更现有按钮，保留 status item 和菜单。图标加载失败时两项均保留原值。需要确定多次调用的次序时，逐次 `await`。
- 空 patch、未知字段、无效字段类型和含 NUL 的字符串同步抛出 `INVALID_ARGUMENT`。非 App Mode execution 同步抛出 `APP_MODE_DISABLED`。
- 路径或 PNG 校验失败、托盘未启动或原生更新失败时，Promise 以 `APP_SHELL_ERROR` 拒绝。退出时更新也会被拒绝。

**示例**

将以下片段放到启用了托盘的 macOS App Mode 入口脚本中。应用包内需有 `assets/tray-template.png`。仓库内可从根目录使用 [macOS App Shell 验证包](../../tests/runtime-api/app-shell-macos/README.md)运行这个 API。

```js
await automation.app.updateTray({
  icon: 'assets/tray-template.png',
  tooltip: 'Sync is paused',
});
```

## automation.app.quit()

请求当前 App Mode 应用正常退出。

**签名**

```ts
automation.app.quit(): Promise<void>;
```

**参数**

无。

**返回值**

退出请求交给当前 App Mode 生命周期后 resolve `undefined`。随后当前 execution 进入统一 shutdown / cleanup。

**行为与错误**

- quit 请求是幂等的；它不启动另一个进程来“关闭当前应用”，也不会触发退出守卫。
- 退出开始后不应再注册 action handler、更新菜单或启动新的业务工作。
- App Shell、Custom UI、Tray/Menu、single-instance lease 和当前 Execution 沿统一生命周期释放；平台具体 teardown 顺序属于架构实现，不在 API Reference 展开。
- 非 App Mode execution 返回/抛出 `APP_MODE_DISABLED`。

**示例**

```js
automation.app.onAction(event => {
  if (event.id === 'session.finish') {
    return automation.app.quit();
  }
});
```

## automation.app.automation

当前 App Mode 应用向本地 CLI 与 MCP Server（`opendesk-mcp`）暴露受控操作目录的命名空间。

该命名空间由原生宿主提供 `available`、`monotonicMs()` 与 `register(registration)`，并由 OpenDesk 运行时 SDK 提供 `schema`、`readOperation()`、`writeOperation()` 与 `createTransactionOperations()` 纯 JS 组合助手。

- 在非 App Mode execution 中，`automation.app.automation.available` 为 `false`，调用 `register()` 会抛出 `APP_MODE_DISABLED`。
- 原生权限隔离、凭据目录授权与 `preview -> apply -> status -> undo` 架构边界见 [Script App 通用 MCP 自动化框架](../architecture/script-app-mcp-framework.md)。

**类型**

```ts
readonly automation.app.automation: OpenDeskAppAutomation;
```

## automation.app.automation.register(registration)

在当前 App Mode 宿主中注册私有自动化服务与操作目录；同一 execution 只能成功注册一次活跃目录。

**签名**

```ts
automation.app.automation.register(
  registration: OpenDeskAppAutomationRegistration,
): OpenDeskAppAutomationHandle;
```

**参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `registration.libraryPath` | `string` | 是 | 应用数据根目录的绝对路径，用于标识与隔离同一 `packageId` 下的独立数据目录。 |
| `registration.operations` | `OpenDeskAppAutomationOperation[]` | 是 | 操作定义列表。每项包含 `name`、`version`、`scopes`、`inputSchema`、`outputSchema`、`handler`，以及可选的 `description`（<= 1024 UTF-8 bytes）、`annotations` 与 `examples`（<= 8 项，输入输出在注册时直接按对应 schema 校验）。 |

**返回值**

返回注册句柄：

```ts
interface OpenDeskAppAutomationHandle {
  readonly ref: string;
  readonly identity: OpenDeskAppAutomationIdentity;
}
```

**行为与错误**

- 仅当 `automation.app.automation.available === true` 时可调用；普通 Script Mode 调用抛出 `APP_MODE_DISABLED`。
- 每个 operation 的 `handler(input, invocation)` 收到只读 `invocation` 上下文，其中 `invocation.fence(syncFn)` 与 `invocation.commit(syncFn)` 仅接受同步非 Promise 回调，否则抛出 `INVALID_CALLBACK`。
- 所有写操作（`config.write`）在宿主侧由 `expectedPackagePath` 校验与独立授权 grant 保护；可选的 `annotations` 仅为 AI 提示，不替代 `scopes` 与权限门禁。

**示例**

```js
const api = automation.app.automation;
if (api.available) {
  const handle = api.register({
    libraryPath: Execution.scriptDir,
    operations: [
      api.readOperation({
        name: 'counter.read',
        description: 'Read the current counter value.',
        outputSchema: api.schema({ count: api.schema.integer({ minimum: 0 }) }),
        handler: () => ({ count: state.count }),
      }),
    ],
  });
  console.log('registered ref:', handle.ref);
}
```

## automation.app.automation.schema(properties, requiredOrOptions)

构建默认 `additionalProperties: false` 的严格 JSON Object Schema，并在函数属性上提供常用字段构造器。

**签名**

```ts
automation.app.automation.schema(
  properties?: Record<string, OpenDeskAppAutomationJSONSchema>,
  requiredOrOptions?: string[] | OpenDeskAppAutomationSchemaOptions,
): OpenDeskAppAutomationJSONSchema;
```

**参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `properties` | `Record<string, OpenDeskAppAutomationJSONSchema>` | 否 | 对象字段 schema 映射，默认空对象 `{}`。 |
| `requiredOrOptions` | `string[] \| OpenDeskAppAutomationSchemaOptions` | 否 | 传入字符串数组时表示显式 `required` 列表；省略时默认全部字段必填。 |
| `requiredOrOptions.required` | `string[]` | 否 | 显式必填字段列表。 |
| `requiredOrOptions.optional` | `string[]` | 否 | 从默认全必填中排除的可选字段列表（未指定 `required` 时生效）。 |
| `requiredOrOptions.additionalProperties` | `boolean \| Record<string, unknown>` | 否 | 是否允许额外属性，默认 `false`。 |
| `requiredOrOptions.description` | `string` | 否 | schema 描述信息。 |

**返回值**

返回可直接作为 `inputSchema` / `outputSchema` 或嵌套属性使用的 JSON Schema 对象。该函数同时挂载 `.empty()`、`.string(maxLengthOrOptions?)`、`.id(options?)`、`.integer(options?)`、`.number(options?)`、`.boolean(options?)`、`.array(items, maxItemsOrOptions?)`、`.nullable(inner)`、`.enumOf(values, options?)` 与 `.okOrError(successProperties?, required?)` 构造器。

**示例**

```js
const s = automation.app.automation.schema;
const ItemInput = s(
  {
    id: s.id(),
    title: s.string(120),
    note: s.nullable(s.string(1000)),
  },
  { optional: ['note'] },
);
```

## automation.app.automation.readOperation(spec)

构建只读 / 查询操作的标准注册项，自动补齐只读注解与 `invocation.fence()` 保护。

**签名**

```ts
automation.app.automation.readOperation<TInput = Record<string, unknown>, TOutput = Record<string, unknown>>(
  spec: OpenDeskAppAutomationReadOperationSpec<TInput, TOutput>,
): OpenDeskAppAutomationOperation<TInput, TOutput>;
```

**参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `spec.name` | `string` | 是 | 操作名（如 `notes.list`）。 |
| `spec.version` | `number` | 否 | 版本号，默认 `1`。 |
| `spec.scopes` | `("metadata.read" \| "content.read")[]` | 否 | 允许的作用域，默认 `['metadata.read']`；传入 `config.write` 会直接抛出 `TypeError`。 |
| `spec.description` | `string` | 否 | 操作语义描述。 |
| `spec.annotations` | `OpenDeskAppAutomationAnnotations` | 否 | 默认合并 `{ readOnlyHint: true, destructiveHint: false, idempotentHint: true }`。 |
| `spec.examples` | `OpenDeskAppAutomationExample[]` | 否 | 可选调用示例列表。 |
| `spec.inputSchema` | `OpenDeskAppAutomationJSONSchema` | 否 | 输入 schema，省略时自动设为空对象 strict schema（`schema.empty()`）。 |
| `spec.outputSchema` | `OpenDeskAppAutomationJSONSchema` | 是 | 输出 schema。 |
| `spec.fence` | `boolean` | 否 | 是否用 `invocation.fence()` 保护只读执行，默认 `true`（兼容同步和异步 `handler`）。 |
| `spec.handler` | `(input: TInput, invocation: OpenDeskAppAutomationInvocation) => TOutput \| Promise<TOutput>` | 是 | 查询处理函数。 |

**返回值**

返回可直接传入 `automation.app.automation.register({ operations })` 的操作对象。

**示例**

```js
const api = automation.app.automation;
const readOp = api.readOperation({
  name: 'counter.read',
  description: 'Read current counter value.',
  outputSchema: api.schema({ count: api.schema.integer({ minimum: 0 }) }),
  handler: () => ({ count: state.count }),
});
```

## automation.app.automation.writeOperation(spec)

构建带默认 `config.write` 作用域与写操作注解的标准操作注册项。

**签名**

```ts
automation.app.automation.writeOperation<TInput = Record<string, unknown>, TOutput = Record<string, unknown>>(
  spec: OpenDeskAppAutomationWriteOperationSpec<TInput, TOutput>,
): OpenDeskAppAutomationOperation<TInput, TOutput>;
```

**参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `spec.name` | `string` | 是 | 操作名。 |
| `spec.version` | `number` | 否 | 版本号，默认 `1`。 |
| `spec.scopes` | `OpenDeskAppAutomationScope[]` | 否 | 作用域列表，默认 `['config.write']`。 |
| `spec.description` | `string` | 否 | 操作语义描述。 |
| `spec.annotations` | `OpenDeskAppAutomationAnnotations` | 否 | 默认合并 `{ readOnlyHint: false, destructiveHint: false, idempotentHint: false }`。 |
| `spec.examples` | `OpenDeskAppAutomationExample[]` | 否 | 可选调用示例列表。 |
| `spec.inputSchema` | `OpenDeskAppAutomationJSONSchema` | 是 | 显式声明输入 schema。 |
| `spec.outputSchema` | `OpenDeskAppAutomationJSONSchema` | 是 | 显式声明输出 schema。 |
| `spec.handler` | `(input: TInput, invocation: OpenDeskAppAutomationInvocation) => TOutput \| Promise<TOutput>` | 是 | 写处理函数；建议在关键状态切换时使用 `invocation.commit(syncFn)`。 |

**返回值**

返回可直接传入 `automation.app.automation.register({ operations })` 的操作对象。

**示例**

```js
const api = automation.app.automation;
const addOp = api.writeOperation({
  name: 'counter.add',
  description: 'Add a delta to the counter atomically.',
  annotations: { idempotentHint: false },
  inputSchema: api.schema({ delta: api.schema.integer({ minimum: 1, maximum: 10 }) }),
  outputSchema: api.schema({ count: api.schema.integer({ minimum: 0 }) }),
  handler: ({ delta }, invocation) => ({
    count: invocation.commit(() => (state.count += delta)),
  }),
});
```

## automation.app.automation.createTransactionOperations(config)

为需要预览、确认与撤销的小应用生成一套完整的 `preview -> apply -> status -> undo` 事务操作组。

**签名**

```ts
automation.app.automation.createTransactionOperations<TState = unknown>(
  config: OpenDeskAppAutomationTransactionConfig<TState>,
): OpenDeskAppAutomationOperation[];
```

**参数**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `config.prefix` | `string` | 是 | 操作前缀，生成 `<prefix>.preview`、`<prefix>.apply`、`<prefix>.status` 及可选 `<prefix>.undo`。 |
| `config.version` | `number` | 否 | 操作版本号，默认 `1`。 |
| `config.getRevision` | `() => number` | 是 | 返回当前状态递增版本号。 |
| `config.getState` | `() => TState` | 是 | 返回当前状态快照供预览与回滚使用。 |
| `config.planPreview` | `(operations, context) => OpenDeskAppAutomationTransactionPlan<TState>` | 是 | 基于当前状态计算 `changes`、`nextState` 与可选 `inversePlan`。 |
| `config.commitState` | `(nextState, nextRevision, meta) => void` | 是 | 在 `invocation.commit()` 内同步落盘/替换内存状态。 |
| `config.afterCommit` | `(receipt) => Promise<Record<string, unknown> \| void> \| Record<string, unknown> \| void` | 否 | 同步提交后的异步 UI 投影刷新钩子；返回对象写入回执 `ui` 字段。 |
| `config.patchSchema` | `OpenDeskAppAutomationJSONSchema` | 是 | 单个修改操作项（`operations[]` 元素）的 JSON Schema。 |
| `config.changeSchema` | `OpenDeskAppAutomationJSONSchema` | 否 | 预览/回滚 `changes[]` 元素 schema，默认通用 object schema。 |
| `config.uiSchema` | `OpenDeskAppAutomationJSONSchema` | 否 | 回执中 `ui` 字段的 schema，默认通用 object schema。 |
| `config.maxOperationsPerPreview` | `number` | 否 | 单次预览允许的最大操作数，默认 `50`。 |
| `config.previewTtlMs` | `number` | 否 | 预览有效期（毫秒），默认 `300000`。 |
| `config.maxPendingPreviews` | `number` | 否 | 待提交预览缓存上限（FIFO 淘汰），默认 `64`。 |
| `config.maxReceipts` | `number` | 否 | 已提交回执缓存上限（FIFO 淘汰），默认 `64`。 |
| `config.enableUndo` | `boolean` | 否 | 是否注册 `<prefix>.undo`，默认 `true`。 |
| `config.descriptions` | `{ preview?: string; apply?: string; status?: string; undo?: string }` | 否 | 覆盖 4 个生成操作的默认描述。 |
| `config.examples` | `{ preview?: OpenDeskAppAutomationExample[]; apply?: OpenDeskAppAutomationExample[]; status?: OpenDeskAppAutomationExample[]; undo?: OpenDeskAppAutomationExample[] }` | 否 | 覆盖各生成操作的调用示例。 |

**返回值**

返回 `OpenDeskAppAutomationOperation[]` 数组，可直接展开传入 `register({ operations: [...] })`。

**行为与错误**

- 内置 `(packageId, libraryPath, clientId, grantId)` principal 隔离；跨客户端访问返回 `FORBIDDEN`，未知标识返回 `UNKNOWN`，`previewId` 与 `requestId` 不匹配返回 `OPERATION_MISMATCH`，版本过期返回 `CONFLICT`。
- `<prefix>.apply` 按 `(principal, requestId)` 幂等；若未提供 `inversePlan`，调用 `<prefix>.undo` 返回 `UNSUPPORTED`。

**示例**

```js
const api = automation.app.automation;
const txOps = api.createTransactionOperations({
  prefix: 'items',
  getRevision: () => store.revision,
  getState: () => store.items,
  patchSchema: api.schema({ op: api.schema.enumOf(['set']), value: api.schema.string(80) }),
  planPreview: (ops, ctx) => ({
    changes: ops,
    nextState: { value: ops[0].value },
    inversePlan: current => ({ changes: [{ op: 'undo' }], nextState: current }),
  }),
  commitState: (nextState, nextRevision) => {
    store = { revision: nextRevision, items: nextState };
  },
});
```

## automation.app.automation.monotonicMs()

返回宿主进程的单调递增毫秒时间戳，不受系统时钟回拨影响。

**签名**

```ts
automation.app.automation.monotonicMs(): number;
```

**参数**

无。

**返回值**

返回当前单调时钟毫秒数（`number`）。

**示例**

```js
const startedAt = automation.app.automation.monotonicMs();
```

## automation.app.automation.available

指示当前 execution 是否处于 App Mode 且允许注册无界面自动化目录。

**类型**

```ts
readonly automation.app.automation.available: boolean;
```

**行为与错误**

只读布尔值；在 `opendesk -app` 宿主中为 `true`，在普通 `-script` 等 execution 中为 `false`。与 `automation.app.automation.schema` 等纯 JS SDK 助手不同，调用 `register()` 必须在 `available === true` 时才被允许。

## automation.app.getCapabilities()

返回当前 execution 的 App Shell capability 与 package identity。

这个接口是**可选只读探测**，不是 App Mode 的启动函数，也不是调用其他 `automation.app` 方法前必须重复执行的 handshake。

典型用途是共享代码：同一个模块既可能由 `-app` 加载，也可能被普通 `-script`、Scheduler 或其他 execution 复用，此时可以显式判断当前上下文。

**签名**

```ts
automation.app.getCapabilities(): OpenDeskAppShellCapabilities;
```

**参数**

无。

**返回值**

App Mode 中返回当前 App Shell / package 信息，当前契约包括：

```js
{
  enabled: true,
  available: true,
  packageId: 'com.example.my-app',
  mainWindowId: 'main',
  closeBehavior: 'hide',
  guardQuit: true
}
```

非 App Mode execution 返回 disabled / unavailable capability 信息，例如：

```js
{
  enabled: false,
  available: false,
  reason: 'not an App Mode execution'
}
```

调用方应以 `enabled` / `available` 作为能力判断；`reason` 是诊断说明，不是稳定错误码。不要通过 package path、process title 或其他实现细节猜测当前 execution 类型。

`dockReopen: true` 表示当前执行由 OpenDesk 受管的 macOS 提示词快捷栏 Dock helper 承载。实际点击 Dock 产生 `opendesk.open`，`source` 为 `dock-reopen`；菜单启动和二次启动仍使用原入口语义。普通小应用不具备该能力，不能通过 Manifest 请求。

Runtime `2.23.0` 起，最低 Runtime 为 `2.23.0` 或更新的受管提示词快捷栏还提供原生状态菜单。「显示快捷栏」和「恢复自动跟随」分别交给同一 Execution 的 `prompt-shortcuts.show` 与 `prompt-shortcuts.auto` 动作，`source` 为 `tray-menu`；「退出提示词快捷栏」走已有退出守卫。菜单就绪前不会开放业务命令，状态项失败时保留 Dock。旧 `dock.4` 包仍保持仅 Dock 行为。这是经过受管启动验证的第一方入口，不增加 Manifest 字段或改变普通小应用的 tray 语义。

`guardQuit: true` 表示当前 Runtime 支持注册退出守卫；它不表示已有守卫注册。

**行为与错误**

同步、只读；不创建 Tray、Window、第二个 Execution，不读取附近目录来“自动进入” App Mode，也不触发系统权限请求。

**示例**

```js
const caps = automation.app.getCapabilities();

if (caps.enabled) {
  console.log('App Mode package:', caps.packageId);
}
```

对于确定只会作为 App Mode `main.js` 运行的业务代码，通常可以直接注册 `onAction()`；不需要把 `getCapabilities()` 当成每个业务动作的前置步骤。

## 错误

| 错误 | 含义 |
| --- | --- |
| `APP_MODE_DISABLED` | 当前 execution 不是 App Mode，不能使用 Shell mutation / lifecycle API。 |
| `APP_QUITTING` | 当前 App Mode 已进入退出阶段，不再接受新的 Shell 工作。 |
| `INVALID_ARGUMENT` | handler、menu id 或 patch 等参数不合法。 |
| `APP_SHELL_ERROR` | App Shell / native backend 无法完成请求。 |

具体错误字段以 Runtime 返回的结构化错误为准。

## 相关文档

- [App Mode 与 App Shell](app-shell.md)：从 `-app` 入口理解完整运行关系。
- [Script App 通用 MCP 自动化框架](../architecture/script-app-mcp-framework.md)：Operation 自描述、多应用凭据目录隔离与 P1/P2 演进规范。
- [Script App Packaging](script-app-packaging.md)：普通 App 开发者从 package 到可运行/可发布应用的主线。
- [App API](app.md)：操作 Calculator、Browser 等外部桌面应用；不要与 `automation.app` 混淆。
- [App Package CLI](app-package-cli.md)：`validate`、`doctor`、`build` 等 package CLI。
- [App Package Format](../architecture/app-package-format.md)：Manifest schema、版本、兼容性和资源边界。
- [App Shell、Tray / Menu Bar 与 Single-Instance](../architecture/app-shell-tray-menu.md)：平台宿主与生命周期架构。
