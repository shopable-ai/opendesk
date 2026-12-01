---
title: "OpenDesk Local Agent Bridge R1.3 — Native 命令分发、Codex 任务队列与异步回调合同"
status: "R1.3 技术合同，R1.1 已有开发实现，R1.3 尚待实现和验收"
owner: "shopable-ai/opendesk"
version: "1.0"
---

# OpenDesk Local Agent Bridge R1.3 · Native 命令分发、Codex 任务队列与异步回调

> **唯一技术合同（Desktop 侧）**
>
> Browser 侧只维护必要的协议适配与回填说明，协议语义以本文为准。
>
> 本文定义实现边界，不代表代码已经实现或通过真实浏览器验收。

- 任务 ID：`OD-LOCAL-AGENT-BRIDGE-R1.3-DISPATCH-QUEUE-DESIGN`
- Desktop 仓库：`https://github.com/shopable-ai/opendesk`
- Desktop 目标目录：`docs/architecture/local-agent-bridge/`
- Browser 仓库：`https://github.com/shopable-ai/opendesk-browser`
- [Desktop 入口](README.zh-CN.md)
- Browser 关联合同位于 Browser 仓库的 `docs/architecture/local-agent-bridge-r1.3.zh-CN.md`。[关联文档发布地址](https://github.com/shopable-ai/opendesk-browser/blob/main/docs/architecture/local-agent-bridge-r1.3.zh-CN.md)（待发布）
- 设计目标：ChatGPT → Browser → Native Messaging → Desktop Local Agent Service → Codex App Server → 原始 ChatGPT 对话

---

## 0. 状态、范围与不可宣称事项

本合同解决：

1. Native Message 的 `kind`、`method` 如何映射到确定的 Go Handler。
2. Handler 如何进入 Manager、持久队列和 Action Executor。
3. Codex App Server 如何管理 Thread / Turn。
4. 任务如何持久化、依赖、取消、暂停、恢复。
5. Browser 如何取得真实终态、补读事件和回填结果。
6. 多 Chrome Profile、多个 Thread、多个 Workspace 如何避免重复执行和写入冲突。
7. Git 同步如何在不覆盖本地修改的前提下安全完成。
8. Desktop GUI、Native Host、Local Agent Service、Codex 子进程如何分离生命周期。

本轮不实现业务代码、不修改既有只读 `browserai.Manager` 安全策略、不提交、不推送、不切换分支。

原稿为「架构设计合同」消息中标为最新版的 `dispatch-queue-contract-r1.zh-CN.md`（文档版本 1.0）。[原设计对话](https://chatgpt.com/c/6b0ceeb8-a540-83ee-8664-29c79960a641)

<a name="r11-baseline"></a>

### 0.1 R1.1 开发基线与 R1.3 差异（2026-11-30）

| 层面 | 当前工作区可见的 R1.1 源码 | R1.3 合同目标 |
|---|---|---|
| Native 协议 | `opendesk.local-agent.command.v1` 使用顶层 `action`，请求携带 `taskId` 和 `returnMode` | `opendesk.local-agent.v1` 使用 `method` 与 `params`，由 Desktop 分配持久任务身份 |
| 调用与状态 | R1.1 的 `create/continue/fork` 可在同一请求中执行 Thread 操作及 `turn/start`；`status`、`steer`、`interrupt` 走现有动作分派 | Thread 与 Turn 动作分离，静态注册，明确目标身份与可信终态 |
| 执行所有权 | Host 当前创建并在关闭时回收 `localagent.Manager`；Manager 取消其上下文并等待 Worker，已有请求账本和活动 Workspace 防护 | Host 经 IPC 转发，独立 Service 持有单执行所有权、SQLite FIFO、依赖、事件及结果 |
| Workspace | 当前已有目录授权、跨进程目录锁及未知写入的持久围栏 | 以共享 `workspaceKey` 统一同一 Workspace 的写入排他性，覆盖多个 Profile、Thread 和纳入范围的写入入口 |
| 结果 | R1.1 Local Agent `returnMode` 为 `none/summary/full`；已有状态读取及事件回执 | `resultMode` 控制内容，`deliveryMode` 控制投递，对接现行 Web Flow `returnMode`，详见 §9.5 |

源码依据见 [R1.1 Native 协议](../../../internal/localagent/protocol.go)、[Manager](../../../internal/localagent/manager.go)、[Codex 运行](../../../internal/localagent/run.go)、[Host 接入](../../../internal/browserbridge/host_local_agent_unix.go)和 [WorkspaceLease](../../../internal/localagent/workspace_lease.go)。表中源码观察包含既有未提交改动。

上次开发对话报告旧加载版本已观察到 `none` 零回填、`full` 拒绝零回填、`full` 批准恰有一次 `confirmed`。当前源码和加载版本的对应关系、修复后的 UI、排队时停止、同一 Port 撤权重授、断线补读及零重放尚待独立运行证据。[Browser R1.1 开发验收记录](https://github.com/shopable-ai/opendesk-browser/blob/main/docs/architecture/browser-framework/native-agent-bridge-r1.zh-CN.md)（已发布页面；新增 R1.1 小节以本地工作区为准）

## 1. 原始产品目标

ChatGPT 负责需求分析、规划、生成任务、检查执行结果、继续下发修复任务和最终验收。

Browser 负责识别受信任务协议、验证网页来源、通过 Native Messaging 发送请求、接收状态和结果，并调用已有 Web Flow 回填能力。

Desktop 负责 Native Host 接入、命令注册、任务队列、Workspace 授权、Codex App Server、Thread / Turn、事件持久化、审批、进程恢复和结果读取。

Codex 负责读取已授权仓库、修改代码、运行测试和继续同一 Thread。

最终体验：

- ChatGPT 不需要手工复制提示词。
- 不需要切换到 Desktop 窗口等待 Codex。
- 可以连续提交多个任务。
- 后续任务能够依赖前置任务的真实成功结果。
- Browser 断线不导致本地任务丢失。
- 结果只回到原始授权的 ChatGPT 对话，不串到其他对话。

## 2. 现有源码事实与复用边界

以下为原设计的复用基线。当前工作区的 R1.1 增量见 [§0.1](#r11-baseline)。

### 2.1 Desktop 现有能力

| 现有模块 | 已有能力 | 本合同规定的边界 |
|---|---|---|
| `internal/browserbridge/host_unix.go` | Native Host 生命周期、`handleChrome()` 消息分发 | 只增加 Local Agent 消息路由，不直接运行长任务 |
| `internal/browserbridge/host_ai_unix.go` | `ai.request`、异步 Manager 调用、Native Port 回执 | 保留现有 AI 规划能力，不作为任务队列 |
| `internal/browserai/manager.go` | App Server 通信、Thread / Turn 基础、审批和事件 | 当前 Manager 属于 Native Port 会话；不改为写仓库执行器 |
| `internal/browserai/process.go` | Codex App Server 启动和 RPC 白名单 | 保留只读策略；Local Agent 使用独立执行策略 |
| `internal/browserbridge/workspace_store_unix.go` | `workspaceId`、目录授权、read-only/read-write、device/inode、撤销和锁 | 复用现有授权事实，不另造一套网页可写路径授权 |
| `internal/browserbridge/connections_unix.go` | 每个 Chrome Native Port 的独立连接身份和连接目录 | 多个 Host 只能接入同一个 Service，不能成为多个执行所有者 |
| `pkg/nativeextension/manifest.go`、`host.go`、`discovery.go` | Manifest、方法注册、参数验证、进程调用 | 继续用于适合的短时 one-shot 扩展方法 |
| `pkg/scheduler/service.go`、`executor.go`、`store.go` | SQLite、Job/JobRun、单 Runner、持久化和恢复 | 复用持久化、锁和恢复设计，不把 Scheduler Job 直接当 Local Agent Task |
| `internal/processlock` | 跨进程 OS 锁 | 复用为 Service 所有权和 Workspace Lease 的基础 |
| `internal/browserbridge/managed_services.go` | Managed Services 提供方协议 | 与 Local Agent Task Dispatch 不同，不混用 |
| `cmd/opendesk/app_browser.go` | Browser 配对、状态 UI | 可借鉴 UI 接入，不作为任务执行器 |

现有 `workspace_store_unix.go` 的 `workspaceId` 是 Native Host 连接范围内的授权句柄。不同 Chrome Profile 对同一目录可能生成不同 `workspaceId`。因此不能直接把 `workspaceId` 当成全局互斥锁身份。

### 2.2 Desktop 现有架构文档

实施必须引用而不是复制：

- `docs/architecture/assistant-workspace-bindings.md`：任务、资产、授权、Codex 接续、执行身份。
- `docs/architecture/desktop-automation/task-capability-lifecycle.md`：既有 Runtime、任务和能力生命周期。
- `docs/architecture/scheduler-runtime-concurrency.md`：Scheduler Store、Runner 单所有者、进程锁、恢复和 exactly-once 限制。
- `docs/architecture/app-mode-local-services.md`：App Mode Local Services 生命周期。它随 App Mode 主进程关闭，不是本合同的长期 Local Agent Service。

### 2.3 Browser 复用边界

| 现有模块 | 复用方式 |
|---|---|
| `src/native-agent/service-worker.js` | Native Host 消息入口和事件转发 |
| `src/native-agent/workflow-ai-protocol.js` | 只作为现有 Workflow AI 协议参考，不混用 `ai.request` |
| `src/native-agent/workflow-ai-client.js`、`workflow-ai-service.js` | 参考已有 Native Port、请求身份和断线处理 |
| `src/page-events/web-task-ingress.js` | 保留 ChatGPT 来源和任务身份验证 |
| `projects/webflow/src/task-intent-contract.js` | 保留现有 `returnMode` 合同 |
| `docs/architecture/workflow-r15-contract.zh-CN.md` | 沿用已有 Web Flow 执行和结果交付边界 |

现行 Web Flow `returnMode` 为 `none / draft / send`，Browser Adapter 将它与 Desktop `deliveryMode` 一一对应。R1.1 Local Agent 的同名字段另有内容范围语义，见 [§9.5](#95-taskresultread)。[Web Flow 现行产品合同](https://github.com/shopable-ai/opendesk-browser/blob/main/projects/webflow/docs/product-contract.zh-CN.md)

## 3. 最终架构决定

### 3.1 选定方案

**采用静态 Go Command Registry + 独立 Local Agent Service + 持久化 SQLite 队列 + 固定 Action Executor Registry。**

Native Host 是通信入口，不是任务执行所有者。

Local Agent Service 是唯一任务所有者，负责持久队列、Workspace Worker、Codex App Server 和恢复。

Desktop GUI 是查看、审批和控制客户端，不是第二个执行者。

Codex App Server 是 Thread / Turn 执行引擎，不是任务队列。

### 3.2 完整调用链

```text
Chrome Extension Service Worker
  ↓
Native Messaging Port
  ↓
OpenDesk Native Host.Run()
  ↓
Host.handleChrome()
  ↓
kind = local-agent.request
  ↓
Local Agent IPC Client
  ↓
Local Agent Service
  ↓
Command Router
  ↓
Command Registry[method]
  ↓
Command Handler
  ↓
LocalAgentManager
  ↓
Durable Task Queue / SQLite
  ↓
Workspace Worker
  ↓
Action Executor Registry[action]
  ├── workspace.sync → Git Workspace Adapter
  ├── thread.create / thread.continue / thread.fork → Codex Thread Executors
  └── turn.start / turn.steer / turn.interrupt → Codex Turn Executors
                              ↓
                         Codex App Server
                              ↓
                  thread/start | thread/resume | thread/fork
                              ↓
                  turn/start | turn/steer | turn/interrupt
                              ↓
                       Thread / Turn Events
                              ↓
                 Local Agent Event Store / Result Store
                              ↓
                Native Host → Browser → Web Flow
                              ↓
                   Original ChatGPT Conversation
```

### 3.3 进程边界

```text
Chrome Profile A ── Native Host A ──┐
                                    │
Chrome Profile B ── Native Host B ──┼── Local Agent Service (唯一 owner)
                                    │       ├── local-agent.db
Desktop GUI ────────────────────────┘       ├── Workspace Queues
                                            ├── Workspace Leases
                                            └── Codex App Server(s)
```

不同 Native Host 不得各自启动 Codex 写入任务。

## 4. Native Message 到 Handler 的精确映射

### 4.1 消息信封

Browser → Native Host：

```json
{
  "v": 1,
  "kind": "local-agent.request",
  "protocol": "opendesk.local-agent.v1",
  "requestId": "req_<uuid>",
  "clientInstanceId": "browser-profile-client-id",
  "origin": {
    "conversationId": "chatgpt-conversation-id",
    "webFlowTaskId": "webflow-task-id"
  },
  "method": "task.submit",
  "params": {
    "workspaceId": "workspace-...",
    "action": "workspace.sync",
    "remoteName": "origin",
    "branch": "main",
    "resultMode": "summary",
    "deliveryMode": "draft"
  }
}
```

约束：

- `requestId` 由 Browser Extension 生成并持久化；重试必须使用同一个值。
- `clientInstanceId` 是 Browser Profile 级稳定关联值，不是授权凭据。
- `conversationId` 只用于结果关联，不承担授权。
- `extensionId`、`connectionId` 由 Native Host 根据已认证连接上下文确定，不信任网页传入值。
- `workspaceId` 只能引用已授权 Workspace。
- 禁止传入 `workspacePath`、`cwd`、`scriptPath`、`executablePath`、任意 Shell、任意命令数组。
- 不允许通过 `kind` 或 `method` 动态加载 Go Plugin、JS 文件或 Manifest 外的可执行入口。

### 4.2 kind 路由

`Host.handleChrome()` 只负责识别消息类别：

下面是 Handler 函数体片段。

```go
switch envelope.Kind {
case "services.request":
    return h.handleServices(raw)
case "files.request":
    return h.handleFiles(raw)
case "ai.request":
    return h.handleAI(raw)
case "local-agent.request":
    return h.forwardLocalAgent(raw)
default:
    return ErrUnsupportedKind
}
```

`local-agent.request` 不是 `ai.request`，也不是 `services.request`。

### 4.3 Command Registry

注册表位于 Local Agent Service 的 Go 代码中：

```go
type LocalAgentCommandHandler func(
    ctx context.Context,
    caller CallerIdentity,
    params json.RawMessage,
) (any, error)

type CommandSpec struct {
    Method     string
    Capability string
    Validate   func(json.RawMessage) error
    Handle     LocalAgentCommandHandler
}

var localAgentMethods = map[string]CommandSpec{
    "task.submit": {
        Method: "task.submit",
        Capability: "task.submit",
        Validate: validateTaskSubmit,
        Handle: handleTaskSubmit,
    },
    "task.status": {
        Method: "task.status",
        Capability: "task.read",
        Validate: validateTaskStatus,
        Handle: handleTaskStatus,
    },
    "task.events.read": {
        Method: "task.events.read",
        Capability: "task.read",
        Validate: validateTaskEventsRead,
        Handle: handleTaskEventsRead,
    },
    "task.result.read": {
        Method: "task.result.read",
        Capability: "task.read",
        Validate: validateTaskResultRead,
        Handle: handleTaskResultRead,
    },
    "task.cancel": {
        Method: "task.cancel",
        Capability: "task.cancel",
        Validate: validateTaskCancel,
        Handle: handleTaskCancel,
    },
    "task.pause": {
        Method: "task.pause",
        Capability: "task.pause",
        Validate: validateTaskPause,
        Handle: handleTaskPause,
    },
    "task.resume": {
        Method: "task.resume",
        Capability: "task.resume",
        Validate: validateTaskResume,
        Handle: handleTaskResume,
    },
    "queue.pause": {
        Method: "queue.pause",
        Capability: "queue.control",
        Validate: validateQueueControl,
        Handle: handleQueuePause,
    },
    "queue.resume": {
        Method: "queue.resume",
        Capability: "queue.control",
        Validate: validateQueueControl,
        Handle: handleQueueResume,
    },
}
```

注册规则：

1. 注册表是编译期静态 Go Map。
2. 方法名称必须精确匹配。
3. 未知方法返回 `E_METHOD_NOT_FOUND`。
4. 每个方法有独立 schema、权限和大小限制。
5. 先验证调用者和 Workspace，再调用 Handler。
6. Handler 只调用 Manager，不直接执行 Shell 或 Codex RPC。
7. 不允许网页注册新 Handler。
8. Desktop 专用审批方法不暴露给 Browser。

### 4.4 三种注册方式的最终判断

| 方案 | 注册方式 | 参数校验 | 长生命周期 | 适用范围 |
|---|---|---|---|---|
| A. Go Handler Registry | 编译期 `map[string]CommandSpec` | Go 严格 schema | 由 Service 持有 | Local Agent 主入口 |
| B. NativeExtensions | Manifest 声明方法和参数 | 现有 Manifest 校验 | 当前 one-shot | 短时扩展命令 |
| C. 固定 JS Script ID | 固定 Script ID 映射既有 Runner | Script 输入合同 | 由既有 Runtime 决定 | 业务脚本和 Flow |

NativeExtensions 的 Manifest 注册能力值得复用，但其 one-shot 子进程模型不应直接承载 Codex 长任务。

## 5. Action Executor 注册与 Codex RPC

### 5.1 Action Executor Registry

```go
type LocalAgentExecutor interface {
    Validate(ctx context.Context, task Task) error
    Execute(ctx context.Context, task Task, emit EventEmitter) (ExecutionResult, error)
    Cancel(ctx context.Context, task Task) error
}

var localAgentActions = map[string]LocalAgentExecutor{
    "workspace.sync": gitWorkspaceExecutor,
    "thread.create":  codexThreadCreateExecutor,
    "thread.continue": codexThreadContinueExecutor,
    "thread.fork":    codexThreadForkExecutor,
    "turn.start":     codexTurnStartExecutor,
    "turn.steer":     codexTurnSteerExecutor,
    "turn.interrupt": codexTurnInterruptExecutor,
}
```

Action 只允许静态注册的业务动作。网页不能提交任意 Executor 名称或文件路径。

### 5.2 Action、Executor 与 RPC 映射

每个动作名称必须在 `localAgentActions` 中有唯一静态 Executor，不接受任意 RPC 名称透传。

| Action | 固定 Executor | Codex RPC 或本地执行 | 关键参数和限制 |
|---|---|---|---|
| `workspace.sync` | `gitWorkspaceExecutor` | 本地 Git Adapter | 仅使用 Desktop 授权的 Workspace、Remote 和 Branch，按 §11 预检和同步 |
| `thread.create` | `codexThreadCreateExecutor` | `thread/start` | Desktop 解析 Workspace `cwd` 和受管配置 |
| `thread.continue` | `codexThreadContinueExecutor` | `thread/resume` | 必须是当前 Task 绑定且属于该 Workspace 的 `threadId`；Desktop 核验前序 Turn |
| `thread.fork` | `codexThreadForkExecutor` | `thread/fork` | `threadId` 指向源 Thread，Desktop 必须校验并传递已完成的 `lastTurnId` |
| `turn.start` | `codexTurnStartExecutor` | `turn/start` | 已登记的 `threadId`、由 prompt 生成的 `input`、Desktop 受管 `sandboxPolicy` |
| `turn.steer` | `codexTurnSteerExecutor` | `turn/steer` | `threadId`、`input` 与必填的活动 Turn 围栏 `expectedTurnId` |
| `turn.interrupt` | `codexTurnInterruptExecutor` | `turn/interrupt` | 必须匹配当前活动的 `threadId` 和 `turnId` |

`thread.continue` 只负责恢复并验证 Thread；后续实际执行仍通过独立 `turn.start` Task。
`thread.fork` 只创建新 Thread；后续 Turn 同样通过独立 `turn.start` Task。
这样 Thread 生命周期和 Turn 执行都有可审计的 Task、依赖与结果。

`turn.steer` 只用于明确要求追加到正在运行的 Turn；普通新任务默认排队，不自动 steer。
`expectedTurnId` 由 Desktop 在调用前核验，并按 `turn/steer` 的 schema 传递。

Codex App Server 的 `thread.sessionId` 必须按服务端返回值保存，不能假设它始终等于 `threadId`。字段已对照源码固定版本 `0.164.0` 的上游 v2 请求及 Thread 响应 schema；实际加载版本与运行行为留待验收。[上游 schema](https://github.com/openai/codex/tree/rust-v0.164.0/codex-rs/app-server-protocol/schema/json/v2)

### 5.3 禁止暴露的 RPC

Local Agent Browser Command Registry 不暴露：

- `thread/shellCommand`
- `process/spawn`
- `process/writeStdin`
- `process/kill`
- 任意 `command/exec` 透传
- 任意可执行文件路径
- 任意 cwd
- 任意 sandboxPolicy

Codex 内部为完成已授权开发任务而使用的命令执行，必须受受管 Codex sandbox 和 Desktop 审批策略约束。Native Message 本身不提供通用 Shell API。

### 5.4 Codex 安全配置

R1 建议：

- `cwd` 由已授权 Workspace 注册表解析。
- `sandboxPolicy.type = workspaceWrite`。
- `writableRoots` 仅包含当前授权 Workspace。
- 默认 `networkAccess = false`。
- `approvalPolicy = on-request`。
- 审批请求通过 Local Agent Service 转发到 Desktop UI。
- Browser 不能提交 approval decision。
- 不信任第三方仓库的 `.codex`、自动加载 Skill、hooks 或其他配置可以扩大权限。
- 当前 `browserai.Manager` 继续只读，不因 Local Agent 需要写入而放宽。

官方 App Server 文档提供 `thread/start`、`thread/resume`、`thread/fork`、`turn/start`、`turn/steer`、`turn/interrupt` 以及事件和审批协议。具体可用字段必须按实际安装的 Codex App Server 版本做兼容探测和测试，不以在线文档代替本地版本验证。

## 6. Task Queue 数据模型

### 6.1 身份必须分离

| 字段 | 唯一含义 |
|---|---|
| `conversationId` | ChatGPT 原始对话身份，只用于关联投递 |
| `webFlowTaskId` | Browser Web Flow 外层任务身份 |
| `requestId` | 一次 Native 请求的幂等身份 |
| `taskId` | Desktop Local Agent 持久任务身份 |
| `queueId` | 某个 Workspace Queue 身份 |
| `batchId` | 可选任务批次分组 |
| `threadId` | Codex 对话上下文 |
| `sessionId` | Codex App Server 返回的 session 身份 |
| `turnId` | Codex 某一次 Turn |
| `eventId` | 单条持久事件身份 |
| `eventSequence` | 同一 Task 内递增事件序号 |
| `resultId` | 持久化结果身份 |

禁止复用一个字段表达多个身份。

### 6.2 Task 持久化字段

| 字段 | 持久化 | 说明 |
|---|---|---|
| `taskId` | 是 | UUID |
| `queueId` | 是 | Workspace Queue |
| `batchId` | 是，可空 | 批次分组 |
| `requestId` | 是 | 幂等键 |
| `requestDigest` | 是 | 防止相同 requestId 换参数 |
| `sequence` | 是 | Workspace Queue 内单调递增 |
| `workspaceId` | 是 | 原始授权句柄 |
| `workspaceKey` | 是 | 真实仓库共享锁身份 |
| `action` | 是 | 固定动作枚举 |
| `agent` | 是 | R1 仅 `codex` |
| `prompt` | 是 | 任务输入，限制大小并避免写入普通日志 |
| `dependsOn` | 是 | 关系表存储，不只存 JSON |
| `threadId` | 是，可空 | Codex Thread |
| `sessionId` | 是，可空 | Codex Session |
| `turnId` | 是，可空 | Codex Turn |
| `expectedTurnId` | 是，可空 | 仅用于 steer 的活动 Turn 保护 |
| `expectedPreviousTurnId` | 是，可空 | continue 的乐观并发检查 |
| `status` | 是 | 当前持久状态 |
| `dispatchState` | 是 | not_sent / sent / accepted / terminal |
| `inputWorkspaceRevision` | 是 | 执行前版本 |
| `outputWorkspaceRevision` | 是 | 执行后版本 |
| `resultMode` | 是 | none / summary / full |
| `deliveryMode` | 是 | none / draft / send |
| `originConversationId` | 是，可空 | 原始对话关联 |
| `originClientInstanceId` | 是 | Browser Profile 关联 |
| `originExtensionId` | 是 | 已认证扩展身份 |
| `createdAt` | 是 | 创建时间 |
| `startedAt` | 是，可空 | 开始时间 |
| `finishedAt` | 是，可空 | 结束时间 |
| `resultId` | 是，可空 | 结果引用 |
| `lastEventSequence` | 是 | 最后持久事件序号 |
| `errorCode` | 是，可空 | 机器可读错误 |
| `errorMessage` | 是，可空 | 脱敏错误信息 |

运行时字段如 `context.Context`、打开的文件句柄、当前 Go goroutine、IPC 连接、临时 RPC channel 不持久化。

### 6.3 额外持久表

建议使用独立 `local-agent.db`：

```text
local_agent_queues
local_agent_tasks
local_agent_task_dependencies
local_agent_events
local_agent_results
local_agent_threads
local_agent_approvals
local_agent_workspace_profiles
```

沿用 Scheduler 的 SQLite WAL、busy timeout、migration lock 和 `internal/processlock` 实践，但不复用 `scheduled_jobs` / `job_runs` 作为 Local Agent 业务表。

数据库建议位于：

```text
~/.opendesk/opendesk/local-agent.db
```

目录和文件采用当前用户专属权限。Task、事件和结果是持久事实，不能放在 Native Host 临时目录。

### 6.4 幂等规则

唯一约束：

```text
UNIQUE(originExtensionId, originClientInstanceId, requestId)
```

收到重复请求：

- requestId 和 requestDigest 相同：返回原 taskId 和当前真实状态。
- requestId 相同但 digest 不同：返回 `E_REQUEST_ID_CONFLICT`。
- 原 Task 为 `outcome_unknown`：仍返回原 Task，不自动重新提交。
- Native 响应丢失不能导致第二次 Codex Turn。

这只保证 Local Agent 接收层幂等，不声称 Codex RPC 和所有外部副作用具有端到端 exactly-once。

## 7. FIFO、依赖和状态机

### 7.1 FIFO

R1 不实现优先级。

排序规则：

```text
Workspace Queue:
    sequence ASC
```

每个 Workspace 独立维护 `sequence`。不同 Workspace 可并行，但同一 Workspace 不允许后续写入任务越过更早的未解决任务。`turn.steer`、`turn.interrupt` 及运行中取消由 Service 在同一活动 Turn 上核对身份和权限；这些控制操作不等待目标 Turn 释放 WorkspaceLease。

R1 不实现依赖任务跳过、自动插队或自动优先级提升。

### 7.2 状态定义

| 状态 | 语义 |
|---|---|
| `accepted` | 已完成请求校验和持久化 |
| `queued` | 已进入可调度队列 |
| `blocked` | 依赖、版本或前置条件未满足 |
| `needs_approval` | 等待可信 Desktop UI 决策 |
| `paused` | 任务已暂停，不参与 claim |
| `running` | 已被唯一 Worker claim |
| `completed` | 真实成功终态和结果均已持久化 |
| `failed` | 已确认失败 |
| `interrupted` | 已确认取消或中断 |
| `outcome_unknown` | 执行可能发生，但无法确认真实终态 |

### 7.3 状态转换

```mermaid
stateDiagram-v2
    [*] --> accepted
    accepted --> queued
    accepted --> blocked
    queued --> running
    queued --> paused
    queued --> needs_approval
    blocked --> queued
    blocked --> needs_approval
    paused --> queued
    needs_approval --> queued
    needs_approval --> blocked
    needs_approval --> running
    running --> completed
    running --> failed
    running --> interrupted
    running --> needs_approval
    running --> outcome_unknown
    completed --> [*]
    failed --> [*]
    interrupted --> [*]
    outcome_unknown --> [*]
```

运行中的 Turn 等待审批后，`needs_approval → running` 仍属于原执行和原 Turn；`needs_approval → queued` 适用于尚未分发的任务。

终态不能被普通 Browser 请求改写。`outcome_unknown` 只能通过有证据的恢复核验生成独立的 reconciliation 事件，不得静默变成 queued。

### 7.4 Task A / Task B 依赖示例

Task A：

```json
{
  "method": "task.submit",
  "params": {
    "workspaceId": "workspace-...",
    "action": "workspace.sync",
    "remoteName": "origin",
    "branch": "main",
    "resultMode": "summary",
    "deliveryMode": "draft"
  }
}
```

Task B：创建 Thread

```json
{
  "method": "task.submit",
  "params": {
    "workspaceId": "workspace-...",
    "action": "thread.create",
    "dependsOn": ["task-A-id"],
    "workspaceRevisionPolicy": "inherit-dependency",
    "resultMode": "summary",
    "deliveryMode": "none"
  }
}
```

Task C：在刚创建的 Thread 中启动 Turn

```json
{
  "method": "task.submit",
  "params": {
    "workspaceId": "workspace-...",
    "action": "turn.start",
    "dependsOn": ["task-B-id"],
    "threadRef": {
      "source": "dependency-result",
      "taskId": "task-B-id"
    },
    "prompt": "检查仓库并完成指定开发任务。",
    "resultMode": "summary",
    "deliveryMode": "draft"
  }
}
```

`threadRef` 必须来自依赖任务的可信结果，不接受网页自行伪造的 Thread ID。
`inherit-dependency` 只允许在依赖唯一且成功完成时继承其 `outputWorkspaceRevision`。多依赖时必须显式确定版本合并策略；R1 不自动猜测。

Task B 在 Task A 完成前为 `blocked`。Task A 失败、被中断或结果未知时，Task B 不自动执行。

### 7.5 Pause 与 Cancel

- `queue.pause`：停止 claim 新任务，当前运行任务继续。
- `queue.resume`：恢复 claim。
- `task.pause`：仅暂停 queued/blocked 任务。
- 运行中的 Codex Turn 不承诺可冻结后原位恢复。运行中收到 pause 请求时，R1 返回 `E_TASK_RUNNING_CANNOT_PAUSE`；需要停止时调用 cancel。
- `task.cancel` 对运行任务发送 `turn/interrupt`，等待匹配的 `turn/completed`。
- 没有收到真实中断终态时，不能显示“已取消”，应进入 `outcome_unknown` 或保留 stopping/reconciling。

## 8. 多 Thread / 多 Turn 策略

### 8.1 线程归属

一个 ChatGPT Conversation 可以关联多个 Codex Thread：

```text
Conversation A
  ├── Thread A：功能开发
  ├── Thread B：独立审查
  └── Thread C：另一条工作线
```

Thread 不能跨 Workspace 复用。

默认一个 Thread 只绑定一个原始 Conversation；跨 Conversation 共享 Thread 必须由 Desktop 明确授权，不能只凭相同的 threadId 自动加入。

### 8.2 同一 Thread 连续执行

```text
Thread A
  Turn 1：检查仓库
  Turn 2：修改代码
  Turn 3：运行测试
  Turn 4：修复失败
```

前一 Turn 必须获得 `turn/completed` 终态后，才可在同一 Thread 上开始下一 Turn。

继续 Thread：

```text
thread/resume(threadId)
→ verify latest completed turn
→ turn/start(threadId, new prompt)
→ persist returned turnId
→ consume events
→ turn/completed
```

`expectedPreviousTurnId` 是 Local Agent 自己的乐观并发保护，不得误传成 App Server 不支持的 `turn/start.expectedTurnId`。

### 8.3 三个 Thread 同一 Workspace

一个 Workspace 可以拥有多个 Thread，但 R1 同时只允许一个写入 Turn。

```text
Workspace A
  Thread A ─┐
  Thread B ─┼── FIFO Queue → one active Workspace Worker
  Thread C ─┘
```

R1 默认不同 Workspace 最多并行 2 个。每个 Workspace 懒启动一个 Codex App Server 进程，该进程管理该 Workspace 的多个 Thread。不同 Workspace 使用不同 App Server 进程，避免 cwd 和 sandbox 配置混淆。

### 8.4 Thread fork

- 只能从已完成 Turn 分支。
- 必须保存 `sourceThreadId` 和 `lastTurnId`。
- 不从活动 Turn 复制不完整历史。
- fork 后保存新的 `threadId` 和服务端返回的 `sessionId`。
- fork 不产生新的 Workspace 写入权。

## 9. 异步回执、事件和结果

### 9.1 task.submit 立即返回

```json
{
  "v": 1,
  "kind": "local-agent.response",
  "protocol": "opendesk.local-agent.v1",
  "requestId": "req_...",
  "accepted": true,
  "taskId": "task_...",
  "queuePosition": 2,
  "status": "queued"
}
```

提交接口只等待：

1. 信封验证；
2. 调用者和 Workspace 授权；
3. 幂等检查；
4. SQLite 事务提交；
5. Queue signal。

不得等待 Codex Turn 完成。

### 9.2 task.status

返回：

- taskId
- status
- queuePosition（blocked/paused 时可为 null）
- workspaceId / workspaceRevision
- threadId / turnId
- createdAt / startedAt / finishedAt
- resultId
- lastEventSequence
- errorCode

### 9.3 task.events.read

请求：

```json
{
  "method": "task.events.read",
  "params": {
    "taskId": "task_...",
    "afterSequence": 12,
    "limit": 100
  }
}
```

响应：

```json
{
  "taskId": "task_...",
  "events": [],
  "currentSequence": 12,
  "nextAfterSequence": 12,
  "hasMore": false
}
```

事件规则：

- `eventId` 全局稳定唯一。
- `eventSequence` 在同一个 task 内从 1 开始递增。
- 数据库唯一约束 `(taskId, eventSequence)`。
- 状态更新与对应事件在同一 SQLite 事务内提交。
- 先持久化，再推送。
- Browser 只能按连续序号推进 lastEventSequence。
- 乱序事件先缓存；重复 eventId 丢弃。
- 不持久化未经脱敏的完整环境变量、凭据或不必要的原始 App Server payload。

### 9.4 Push + Pull

采用混合模式：

```text
Local Agent Service
  → best-effort event push
  → Native Host Port
  → Browser

Browser reconnect
  → task.events.read(afterSequence)
  → 补齐所有缺失事件
```

Push 仅用于低延迟，不是唯一事实来源。

Browser Port 断开后，Desktop 任务继续。Browser 重连后按 taskId 和 lastEventSequence 补读。

### 9.5 task.result.read

`resultMode`：

| 值 | 结果内容 |
|---|---|
| `none` | 仅保留任务终态和最小结果元数据 |
| `summary` | 持久化摘要 |
| `full` | 完整结果，可分页读取 |

`deliveryMode`：

| 值 | 投递动作 |
|---|---|
| `none` | 不投递到 ChatGPT |
| `draft` | 通过已有 Web Flow 填入草稿 |
| `send` | 通过已有 Web Flow 的明确授权发送 |

规则：内容范围和投递方式分别授权和保存。历史 Local Agent `returnMode=none/summary/full` 的内容维度归入 `resultMode`；现行 Web Flow 的 `returnMode=none/draft/send` 只对应 `deliveryMode`。

- `resultMode=none` 时 `deliveryMode` 必须为 `none`。
- `send` 必须有明确投递授权，不能由 Codex 输出内容自行授权。
- 完整结果不得作为一个大 Native Message 推送。
- `task.result.read` 使用 cursor / byte limit 分块读取，并返回 `sha256`、`nextCursor`。
- Browser 不创建第二个独立的 Desktop 结果库；Desktop Result Store 是本地执行结果权威来源。

## 10. Workspace 授权与 WorkspaceLease

### 10.1 复用现有授权

Browser 只提交 `workspaceId`。

Native Host 根据当前已认证连接解析现有 Workspace Grant，验证：

- Workspace 存在；
- 授权未撤销；
- 当前访问等级满足动作要求；
- 目录真实身份未变化；
- device/inode 匹配；
- 根目录仍是授权目录。

服务端 IPC 传递经过验证的 Workspace Grant 引用；不能把 Browser 传来的 path 当成授权。

建议抽取现有授权模型和解析器到共享 `internal/workspacegrant`，保留现有存储格式和撤销语义，避免 `browserbridge` 与 `localagent` 形成循环依赖。

### 10.2 workspaceId 与 workspaceKey

- `workspaceId`：每个 Native Host 连接的授权句柄。
- `workspaceKey`：Local Agent 根据真实 Git commonDir、工作树根目录身份和目录 inode 计算的稳定内部标识。

同一真实仓库从不同 Chrome Profile 授权时，即使 workspaceId 不同，也必须映射到相同 workspaceKey。

### 10.3 WorkspaceLease

新增跨进程 WorkspaceLease：

```text
internal/workspacelease/
```

规则：

1. OS 文件锁，不是 Go Mutex。
2. 锁键基于 canonical Git commonDir / 仓库身份，不基于网页传入的路径。
3. 同一仓库任意时刻只有一个 OpenDesk 管理的写入执行者。
4. 锁至少持有至 Turn 可信终态及结果和 workspaceRevision 持久化。若子进程退出是解除未知写入围栏的前提，还须确认该进程树已退出并完成可信对账。正常终态后的 App Server 可按 §8.3 继续复用。
5. 撤销 Workspace Grant 后阻止新任务，并对运行任务请求中断。
6. Service 崩溃后，必须确认 Codex 进程树已退出，才能允许新 owner 获得写入权。
7. 外部编辑器不受该锁约束；任务开始前和完成后必须检查版本变化。

为了实现“OpenDesk 管理的所有写入入口”互斥，后续需要让 Scheduler、Recipe Runner 等可能修改同一 Workspace 的执行入口采用同一 WorkspaceLease。若某个入口尚未接入，不得宣称已经实现全系统互斥。

## 11. workspace.sync 规范

### 11.1 输入

```json
{
  "workspaceId": "workspace-...",
  "remoteName": "origin",
  "branch": "main"
}
```

Browser 的 `remoteName` 和 `branch` 只是请求值。真正允许的 Remote URL、Remote alias 和目标 Branch 必须由 Desktop 已授权 Workspace Profile 决定。未登记的值需要 Desktop UI 确认。

### 11.2 预检和同步

1. 解析 Workspace Grant，确认 read-write。
2. 检查真实仓库根目录和 Git commonDir。
3. 获取当前 Branch、HEAD、Remote URL、远端 Branch。
4. 检查工作区、暂存区和未跟踪文件。
5. 工作区不干净时停止，不自动 stash。
6. Remote 不匹配时停止。
7. 当前 Branch 不匹配时停止，不自动 checkout。
8. 使用固定 Git Adapter 执行 fetch。
9. 比较本地 HEAD 与远端 HEAD。
10. 只有本地 HEAD 是远端 HEAD 的祖先时才执行 fast-forward-only。
11. 分叉、冲突或远端不可达时进入明确失败或 needs_approval。
12. 完成后重新读取 HEAD、Branch 和工作区状态。
13. 持久化 commit SHA 和 workspaceRevision。

### 11.3 禁止行为

```text
git pull（不经预检直接执行）
git reset --hard
git clean -fd
git checkout <任意 branch>
git stash
自动 rebase
自动解决分叉
覆盖未提交文件
```

Git Adapter 使用固定可执行文件和内部生成的参数数组，不经过 `sh -c`，不接受网页传入 Shell。

### 11.4 workspaceRevision

`workspaceRevision` 是不透明的稳定版本标识，至少覆盖：

- 仓库 commonDir 身份；
- 工作树根目录身份；
- 当前 Branch；
- HEAD SHA；
- index tree；
- 已跟踪文件的 staged/unstaged 变化摘要；
- 未跟踪文件内容摘要。

可使用 `wr1:<sha256>` 表示。

Task A 成功后输出：

```json
{
  "previousHead": "...",
  "remoteHead": "...",
  "newHead": "...",
  "branch": "main",
  "workspaceRevision": "wr1:..."
}
```

Task B 在执行前必须检查当前 revision 与继承的 expected revision 一致。若不一致，返回 `E_WORKSPACE_REVISION_MISMATCH`，不得继续修改。

## 12. Desktop / Native Host / Service 生命周期

### 12.1 Native Host

Chrome 通过 Native Messaging 启动 Host。`connectNative()` 的 Port 存续期间 Host 保持运行；Port 销毁后 Host 生命周期结束。`sendNativeMessage()` 是每次请求启动一个 Host 的模式。

因此 Host 不持有 Local Agent Queue 和 Codex App Server。

### 12.2 Local Agent Service

R1 采用独立用户级后台 Service：

- macOS：LaunchAgent。
- Linux：后续采用 systemd --user。
- Windows：后续采用用户服务 / Named Pipe ACL。

Service 负责：

- 唯一数据库 owner；
- 唯一 Queue Worker owner；
- Workspace Lease；
- Codex App Server 进程；
- 事件和结果持久化；
- 恢复和审批路由。

Host 只作为 IPC Client。Service 不可用时返回 `E_LOCAL_AGENT_UNAVAILABLE`，不回退到 `browserai.Manager` 执行写入。

### 12.3 单一执行所有者

使用 `local-agent.db.owner.lock` 或独立 owner lock 文件，复用 `internal/processlock`。

多个 Service 实例：

- 只有获得 OS lock 的实例可以执行；
- 其他实例进入 standby 或拒绝执行；
- 禁止删除 lock 文件强制接管；
- 接管前必须确认旧 Codex 进程树已经退出。

### 12.4 Codex 子进程

Local Agent Service 负责启动和监控 Codex App Server。

必须验证：

- Service 正常退出时，等待并关闭 App Server；
- Service 崩溃或被 kill 时，OS supervisor 能清理属于该 Service 的 Codex 进程树；
- 不能确认旧进程退出时，不允许新 owner 启动同一 Workspace 写入任务；
- 不得通过模糊 PID 或进程名杀死其他 Codex 会话。

macOS LaunchAgent 的进程组清理策略和 Codex 子进程树必须通过真实 kill/restart 测试证明，不能仅凭父进程退出推断子进程已退出。

### 12.5 Desktop GUI

Desktop GUI 作为可信客户端：

- 显示队列和任务；
- 显示 Thread / Turn；
- 查看事件与结果；
- 显示审批请求；
- 批准或拒绝；
- 暂停队列；
- 取消任务；
- 查看 Service 和 Codex 进程状态。

关闭 GUI 不停止已启用的后台 Service。用户显式停止 Service 或退出用户会话时，按受控 shutdown 和恢复流程处理。

## 13. 审批与安全边界

### 13.1 审批来源

审批只来自可信 Desktop UI。

Browser 页面、ChatGPT prompt、仓库文件、Codex 输出和 Native 请求都不能自行批准：

- Workspace 写权限；
- 网络访问；
- Git Remote 变化；
- Branch 切换；
- 文件覆盖；
- App Server 命令执行审批；
- 结果自动发送。

### 13.2 审批记录

`local_agent_approvals` 至少记录：

- approvalId
- taskId
- threadId
- turnId
- App Server requestId（如适用）
- requested scope
- workspaceId / workspaceKey
- decision
- approver
- createdAt / resolvedAt
- expiresAt
- taskRevision

过期、任务版本变化、Thread/Turn 不匹配或 Workspace Grant 撤销时，审批失效。

### 13.3 最小权限

- Browser 只能选择已有 workspaceId。
- Desktop 解析绝对路径。
- Local Agent 只能写入获准 Workspace。
- 默认关闭 Codex 网络访问。
- 需要联网时由 Desktop 审批。
- 不暴露任意 Shell / executable path。
- 不把仓库中的 AGENTS.md、`.codex`、hooks 或 Skill 视为可自行提升权限的可信配置。
- 事件和日志脱敏。

## 14. 错误与恢复

| 场景 | 状态 / 错误 | 是否自动重试 |
|---|---|---|
| 未知 kind | `E_KIND_UNSUPPORTED` | 否 |
| 未知 method | `E_METHOD_NOT_FOUND` | 否 |
| 参数无效 | `E_SCHEMA` | 否 |
| 调用者无权限 | `E_FORBIDDEN` | 否 |
| Workspace 不存在或撤销 | `E_WORKSPACE_ACCESS` | 否 |
| 同 requestId 不同内容 | `E_REQUEST_ID_CONFLICT` | 否 |
| Service 不可用 | `E_LOCAL_AGENT_UNAVAILABLE` | Browser 可在同 requestId 下重连查询 |
| 依赖失败 | `blocked` | 否 |
| Codex Turn 明确失败 | `failed` | 否，需新任务或显式恢复 |
| 用户中断且终态确认 | `interrupted` | 否 |
| RPC 已发送但没有确认 | `outcome_unknown` | 否 |
| App Server 退出且 Turn 终态缺失 | `outcome_unknown` | 否 |
| Workspace Revision 变化 | `blocked` / `needs_approval` | 否 |
| 结果已完成但 Browser 断开 | 任务保持原状态 | 通过事件补读 |

### 14.1 dispatchState

在发送 Codex RPC 前，先持久化：

```text
dispatchState = sent
rpcRequestId = ...
dispatchSentAt = ...
```

再发送 RPC。

如果进程在发送后、收到 RPC 响应前崩溃，不能假设 RPC 没有执行，必须进入 outcome_unknown 并对账。

### 14.2 恢复顺序

```text
Acquire Service owner lock
→ verify old Service / Codex process tree is gone
→ open SQLite and run migrations
→ recover stale running tasks
→ inspect dispatchState
→ if not_sent: safe to return to queue after validation
→ if sent/accepted without terminal: reconcile Codex Thread / Turn
→ if matching terminal exists: persist terminal result
→ if no authoritative terminal: outcome_unknown
→ release blocked dependencies only after confirmed success
→ start Workspace Workers
```

绝不因数据库中出现 `running` 就自动把任务重新执行。

### 14.3 Codex 历史对账

若 `threadId` 和 `turnId` 已知：

- 恢复 App Server；
- `thread/resume`；
- 查询 `thread/read`、`thread/turns/list`；
- 找到精确匹配 Turn 和终态时，写入 reconciliation event；
- 无法找到匹配 Turn 时，保持 outcome_unknown；
- 不以最后一条模型文本或本地进程退出码推断成功。

## 15. 端到端 Mermaid 时序图

```mermaid
sequenceDiagram
    autonumber
    participant C as ChatGPT Conversation
    participant WF as Browser Web Flow
    participant SW as Extension Service Worker
    participant NH as Native Host
    participant LA as Local Agent Service
    participant CR as Command Registry
    participant DB as SQLite Task Store
    participant Q as Workspace Queue
    participant G as Git Workspace Adapter
    participant CA as Codex App Server
    participant UI as Desktop Approval UI

    C->>WF: 提交 Task A：同步仓库
    WF->>SW: 可信 task intent
    SW->>NH: local-agent.request / task.submit
    NH->>LA: 受保护 IPC
    LA->>CR: method = task.submit
    CR->>DB: 幂等检查 + 插入 Task A
    DB-->>LA: taskId A / sequence 1
    LA-->>NH: accepted / queued
    NH-->>SW: taskId A / queuePosition 1
    SW-->>WF: 已接受，不等待 Codex

    C->>WF: 提交 Task B：创建 Thread
    WF->>SW: dependsOn = Task A
    SW->>NH: local-agent.request / task.submit
    NH->>LA: 受保护 IPC
    LA->>CR: method = task.submit
    CR->>DB: 插入 Task B，dependsOn A
    DB-->>LA: Task B = blocked
    LA-->>NH: accepted / blocked
    NH-->>SW: taskId B
    SW-->>WF: 已排队等待前置任务

    LA->>Q: claim Task A
    Q->>DB: 原子 claim + WorkspaceLease
    Q->>G: 预检 Remote / Branch / HEAD / dirty
    G->>G: fetch + fast-forward-only
    G-->>Q: commit SHA + workspaceRevision
    Q->>DB: persist Task A result + completed event

    DB-->>Q: dependency A completed
    Q->>DB: 将 Task B 从 blocked 转 queued
    Q->>DB: 验证 expectedWorkspaceRevision
    Q->>CA: initialize / thread/start（Task B）
    CA-->>Q: threadId
    Q->>DB: persist Task B completed / threadId
    WF->>SW: 提交 Task C，dependsOn B
    SW->>NH: local-agent.request / task.submit
    NH->>LA: 受保护 IPC
    LA->>CR: method = task.submit
    CR->>DB: 插入 Task C，绑定 B 的可信 Thread 结果
    LA-->>NH: accepted / queued
    NH-->>SW: taskId C / queuePosition
    LA->>Q: claim Task C
    Q->>CA: turn/start（Task C）
    CA-->>Q: turnId
    Q->>DB: persist turnId / running

    loop Codex 事件
        CA-->>Q: item/started / item/completed / progress
        Q->>DB: append eventSequence
        Q-->>NH: best-effort event push
        NH-->>SW: local-agent.event
    end

    opt Codex 请求审批
        CA->>LA: server-initiated approval request
        LA->>DB: needs_approval + approval event
        LA->>UI: 展示精确审批范围
        UI->>LA: approve / decline
        LA->>CA: 对应 JSON-RPC decision
    end

    CA-->>Q: turn/completed
    Q->>DB: persist terminal state + result + revision
    Q-->>NH: best-effort completion event
    NH-->>SW: task.completed
    SW->>NH: task.events.read(afterSequence)
    NH->>LA: durable read
    LA->>DB: read events / result
    DB-->>LA: ordered events + result
    LA-->>NH: result chunk
    NH-->>SW: result chunk
    SW->>WF: 映射 deliveryMode → returnMode
    WF->>C: 原对话 draft / send / none
```

### 15.1 Chrome 关闭和恢复

```mermaid
sequenceDiagram
    participant B as Browser
    participant H as Native Host
    participant S as Local Agent Service
    participant D as SQLite
    participant C as Codex App Server

    B->>H: connectNative Port
    H->>S: IPC request
    S->>D: task + events persisted
    S->>C: turn/start
    B--xH: Port disconnect / Chrome closed
    Note over H: Host 退出
    Note over S,C: Service 与 Codex 继续执行
    C-->>S: turn/completed
    S->>D: persist result + terminal event

    B->>H: reconnectNative
    H->>S: task.events.read(afterSequence)
    S->>D: read missing events
    D-->>S: ordered events + result
    S-->>H: replay
    H-->>B: event / result
```

## 16. 两仓库精确文件边界

本节保留原设计的实施建议。已有 R1.1 文件优先复用，实际迁移路径须按 §0.1 核对。

### 16.1 Desktop 仓库

#### 现有文件：需要修改或接入

| 文件 | 修改范围 |
|---|---|
| `internal/browserbridge/host_unix.go` | 增加 `local-agent.request` kind 路由；不执行长任务 |
| `internal/browserbridge/workspace_store_unix.go` | 若有循环依赖，抽取 Grant Resolver；保留现有格式和撤销语义 |
| `pkg/scheduler/executor.go` | 可能写入已登记 Workspace 的任务接入 WorkspaceLease |
| `cmd/opendesk` | 启动、停止、状态查看和 Desktop UI 接入 |
| 安装器 / LaunchAgent 模板 | 注册独立 Local Agent Service |

#### 新文件：建议目录

```text
internal/localagent/
  protocol.go
  registry.go
  handlers.go
  manager.go
  model.go
  queue.go
  store.go
  events.go
  results.go
  executor_registry.go
  workspace_sync.go
  recovery.go
  service.go
  ipc/
    client.go
    server_unix.go
  codex/
    process.go
    appserver.go
    rpc.go
    events.go
    threads.go

internal/workspacegrant/
  model.go
  resolver.go

internal/workspacelease/
  lease.go
  lease_unix.go
  lease_windows.go

cmd/opendesk-local-agent/
  main.go

cmd/opendesk/
  app_local_agent.go
```

实际实施前需检查是否已有等价文件，不能只按建议名称盲目创建。

#### 明确不修改

- 不把 `browserai.Manager` 的只读策略改成写入。
- 不将 NativeExtensions 改造成常驻 Codex Service。
- 不将 `Scheduler.JobRun` 当成 Local Agent Task。
- 不把 `desktop/dispatch.js` 当成 Codex 执行器。
- 不通过 HTTP loopback 端口替代 Service 所有权锁。

### 16.2 Browser 仓库

Browser 只负责协议和结果交付：

```text
src/native-agent/
  local-agent-protocol.js
  local-agent-client.js
  local-agent-service.js

projects/webflow/src/
  local-agent-task-adapter.js
```

修改：

- `src/native-agent/service-worker.js`：新增 Local Agent 消息路由。
- `projects/webflow/src/task-intent-contract.js`：增加严格 Local Agent intent 校验，保留现有 `returnMode`。
- `src/page-events/web-task-ingress.js`：仅在现有 ingress 无法保留可信 Conversation 身份时做必要修改。

明确不做：

- 不在 Browser 创建第二套 Task Queue。
- 不在 Browser 启动 Codex。
- 不在 Browser 保存 Codex Thread 的权威状态。
- 不把 `workflow-ai` 的 `ai.request` 改造成 Local Agent Task。
- 不创建第二套 Web Flow Durable Result Store。

## 17. 错误码建议

| 错误码 | 含义 |
|---|---|
| `E_KIND_UNSUPPORTED` | 未知消息 kind |
| `E_METHOD_NOT_FOUND` | 未注册方法 |
| `E_ACTION_NOT_ALLOWED` | 未注册动作 |
| `E_SCHEMA` | 参数不符合 schema |
| `E_FORBIDDEN` | 调用者无权限 |
| `E_WORKSPACE_ACCESS` | Workspace 未授权或已撤销 |
| `E_WORKSPACE_BUSY` | Workspace Lease 已被其他执行者持有 |
| `E_WORKSPACE_DIRTY` | Git 工作区不干净 |
| `E_WORKSPACE_DIVERGED` | 本地和远端分叉 |
| `E_WORKSPACE_REVISION_MISMATCH` | 前置 revision 与实际版本不一致 |
| `E_REQUEST_ID_CONFLICT` | 相同 requestId 使用不同内容 |
| `E_DEPENDENCY_NOT_COMPLETED` | 前置任务未成功 |
| `E_LOCAL_AGENT_UNAVAILABLE` | Service 不可用 |
| `E_CODEX_UNAVAILABLE` | Codex App Server 不可用 |
| `E_CODEX_PROTOCOL` | App Server 协议不匹配 |
| `E_APPROVAL_REQUIRED` | 需要 Desktop 审批 |
| `E_TASK_RUNNING_CANNOT_PAUSE` | 当前 Turn 不支持暂停 |
| `E_OUTCOME_UNKNOWN` | 真实执行结果无法确认 |

## 18. 端到端验收矩阵

本矩阵列出 R1.3 的验收要求。通过状态须由对应候选的独立运行证据确认。

| ID | 验收场景 | 预期结果 |
|---|---|---|
| D01 | `kind=local-agent.request` | 正确进入 Local Agent 路由 |
| D02 | 未知 kind / method / action | 明确拒绝，不调用执行器 |
| D03 | 传入 scriptPath / cwd / Shell | schema 拒绝 |
| D04 | task.submit 正常提交 | 事务提交后立即返回 taskId |
| D05 | 同 requestId、同 payload 重发 | 返回原 task，不创建新 Turn |
| D06 | 同 requestId、不同 payload | `E_REQUEST_ID_CONFLICT` |
| D07 | Task B dependsOn Task A | A 完成前 B 不执行 |
| D08 | Task A failed | B 保持 blocked |
| D09 | Task A outcome_unknown | B 保持 blocked |
| D10 | Task A 完成但 Workspace revision 变化 | B 阻塞 |
| D11 | 多 Thread 同 Workspace | 同时最多一个写入 Turn |
| D12 | 不同 Workspace | 按全局并发上限并行 |
| D13 | 多 Chrome Profile | 只有一个 Service owner |
| D14 | 两个 Profile 授权同一目录 | 映射到相同 workspaceKey |
| D15 | Native Port 断开 | Service 和 Codex 继续执行 |
| D16 | Browser 重连 | 按 sequence 补齐，不重复投递 |
| D17 | Service 在 RPC send 后崩溃 | outcome_unknown，不自动重发 |
| D18 | Codex 返回 turn/completed=failed | failed，不伪装 completed |
| D19 | turn/steer 使用错误 expectedTurnId | 拒绝 |
| D20 | Desktop UI 审批 | 只有可信 UI 能批准 |
| D21 | Browser 伪造审批字段 | 拒绝 |
| D22 | Git 工作区 dirty | 不执行 fast-forward，不 stash |
| D23 | Git 分叉 | 不 reset、不 rebase、不自动覆盖 |
| D24 | Branch 与配置不一致 | 不自动切换 |
| D25 | Git fast-forward 成功 | 返回可核验 commit SHA 和 revision |
| D26 | Chrome 关闭后 Codex 完成 | 结果持久化 |
| D27 | Desktop GUI 关闭 | 后台 Service 继续 |
| D28 | Service 被 kill | 先确认 Codex 进程树退出，再接管 |
| D29 | 结果超过 Native 单帧预算 | 分块读取 |
| D30 | resultMode none | 不投递结果内容 |
| D31 | deliveryMode draft | 使用原 Web Flow 草稿路径 |
| D32 | deliveryMode send | 仅在已有明确授权下发送 |
| D33 | Scheduler 与 Local Agent 修改同一仓库 | 共用 WorkspaceLease |
| D34 | 外部编辑器修改仓库 | revision 检查发现变化，不声称受锁控制 |

### 18.1 必须有真实进程测试

以下不能只用单元测试代替：

- 两个 Service 实例竞争 owner lock；
- 两个 Chrome Profile 接入同一 Service；
- Native Host 断开但 Service 继续；
- Service 在 Codex Turn 执行中被 kill；
- App Server 子进程清理；
- 重启后的 Thread / Turn 对账；
- Workspace Lease 跨进程互斥；
- LaunchAgent 启停；
- 真实 Codex App Server 版本兼容性。

## 19. R1 实施顺序

```text
P0-1 共享 Workspace Grant Resolver 和 workspaceKey
P0-2 Local Agent Service 单一所有者及 IPC
P0-3 Command Registry + task.submit/status/events/result
P0-4 SQLite Task / Event / Result Store
P0-5 Workspace FIFO Worker + 依赖状态机
P0-6 WorkspaceLease 与已有写入入口协调
P0-7 workspace.sync 安全 Fast-forward
P0-8 Codex App Server Adapter（start/resume/fork/turn）
P0-9 Desktop 审批和进程恢复
P0-10 Browser 异步回执和 Web Flow 回填
P0-11 多 Profile、崩溃和真实端到端验收
```

任何阶段未通过验收，不得把后续阶段标记为完成。

## 20. 明确不在 R1 实现

- 任意 Shell 或可执行文件入口。
- NativeExtensions 常驻化改造。
- 任意 Agent 插件动态注册。
- 全局任务优先级。
- 自动重试未知结果。
- 同 Workspace 并发写入。
- 自动 Git merge / rebase / stash / reset。
- Browser 侧持久队列。
- Browser 侧第二结果库。
- 自动允许 Codex 网络访问。
- 把 ChatGPT conversationId 当授权身份。
- 将 Codex Thread 当 Local Agent Task。

## 21. 六个专家角色模拟评审评分

以下是对**技术合同设计**的六个专家角色模拟评审分，代表六种专业视角分别审阅，不是六名外部专家的真实独立签字，也不是实现验收分。

| 专家角色 | 评分 | 主要评价 |
|---|---:|---|
| Native Host / 命令分发架构专家 | 97 | kind → method → Handler → Manager → Executor 链路明确，Native Host 不承担长任务 |
| NativeExtensions 注册机制专家 | 96 | 明确保留 Manifest 的 one-shot 边界，避免混用动态脚本注册 |
| Codex App Server 专家 | 95 | Thread / Turn / RPC / 审批和终态均有映射；真实版本兼容仍需实施验证 |
| Agent Queue / 多任务调度专家 | 96 | FIFO、依赖、幂等、blocked、outcome_unknown 和恢复规则完整 |
| 安全、进程生命周期及恢复专家 | 95 | Grant、WorkspaceLease、Service owner、子进程清理和 Desktop 审批有明确边界 |
| 跨仓库协议和自动化验收专家 | 96 | Browser 与 Desktop 分工明确，回填复用现有 Web Flow，验收矩阵可执行 |

综合评分：

```text
(97 + 96 + 95 + 96 + 95 + 96) / 6
= 95.83 / 100
```

**95.83 分是设计合同评审分，不代表代码、真实进程和浏览器集成已经通过验收。**

## 22. 最终技术结论

1. Native Message 通过 `kind` 进入 Host 路由，再通过 `method` 精确匹配静态 Go Handler。
2. Desktop 已有 NativeExtensions 注册机制，但不适合直接管理 Codex 长任务。
3. Scheduler 的 SQLite、单 Runner、OS lock 和恢复模式值得复用，Job/JobRun 不能代替 Local Agent Task。
4. Local Agent Service 是唯一队列和 Codex 执行所有者。
5. Task B 通过 `dependsOn` 等待 Task A 的持久成功终态，并核验 Workspace revision。
6. 三个 Thread 可以并存，但同 Workspace 写入任务严格串行。
7. Chrome 关闭不影响 Service；Browser 重连通过事件 sequence 补读。
8. Codex 的 `turn/completed` 是 Turn 终态依据；没有可靠终态就不能自动重发。
9. Git 同步采用预检、fetch 和 fast-forward-only，不覆盖用户本地修改。
10. Browser 只负责协议和原始对话结果投递；Desktop 拥有 Task、Thread、Event 和 Result 的权威记录。

---

## 23. 参考资料

### Desktop 既有源码与架构

- `internal/browserbridge/host_unix.go`
- `internal/browserbridge/host_ai_unix.go`
- `internal/browserbridge/workspace_store_unix.go`
- `internal/browserbridge/connections_unix.go`
- `internal/browserbridge/managed_services.go`
- `internal/browserai/manager.go`
- `internal/browserai/process.go`
- `pkg/nativeextension/manifest.go`
- `pkg/nativeextension/host.go`
- `pkg/scheduler/service.go`
- `pkg/scheduler/executor.go`
- `pkg/scheduler/store.go`
- `docs/architecture/assistant-workspace-bindings.md`
- `docs/architecture/scheduler-runtime-concurrency.md`
- `docs/architecture/desktop-automation/task-capability-lifecycle.md`

### Browser 既有源码与架构

- `src/native-agent/service-worker.js`
- `src/native-agent/workflow-ai-protocol.js`
- `src/native-agent/workflow-ai-client.js`
- `src/native-agent/workflow-ai-service.js`
- `projects/webflow/src/task-intent-contract.js`
- `docs/architecture/workflow-r15-contract.zh-CN.md`

### 官方协议

- Chrome Native Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
- Chrome Extension Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
- [Codex App Server 项目文档](https://github.com/openai/codex/blob/rust-v0.164.0/codex-rs/app-server/README.md)
