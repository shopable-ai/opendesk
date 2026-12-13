# Script App 通用 MCP 自动化框架设计与演进

> 状态：P0 架构设计基线与 P1/P2 演进规划
> 适用范围：macOS（P0 已落地）、Windows / Linux（P2 规划）
> 相关规范：[automation.app API](../api/automation-app.md)、[App Mode 与 App Shell](../api/app-shell.md)、[MCP Runtime API 集成](../integrations/mcp/runtime-api.md)

## 1. 背景与现状基线

OpenDesk 已具备本地 Script App 自动化的安全核心底座：

- **应用侧注册**：运行于 `opendesk -app <package-dir>` 的小应用通过 `automation.app.automation.register({ libraryPath, operations })` 将受控操作暴露给当前宿主。
- **原生宿主层**：`automation/app_shell_automation.go` 负责 Goja EventLoop 调度、同步 `fence()` / `commit()` 门禁与错误脱敏；`internal/appautomation/` 负责包指纹（`PackageFingerprint`）、可执行文件指纹、`ProcessStart` 防 PID 复用、`/tmp/opendesk-aa-<euid>-<homeDigest>/` 私有 Unix Domain Socket、`LOCAL_PEERCRED` / `LOCAL_PEERPID` 校验，以及 `~/.opendesk-appautomation-v1/` 下的独立授权记录。
- **CLI 与 MCP 接入层**：`internal/appcli/automation.go` 提供 `list` / `grant` / `call` / `revoke`；`pkg/mcpserver/app_automation.go` 与 `cmd/opendesk-mcp/main.go` 通过 `--app-automation-credential-file` 暴露独立的 `tm_app_automation_list` 和 `tm_app_automation_call` 两个 MCP stdio 工具。
- **已有接入实例**：`apps/codex-prompt-shortcuts/tool.js`（`prompts.*` 事务）、`apps/voice-input-receiver/`（`voiceBuffer.*`）、`apps/screen-recorder/`（`screenRecorder.*`）与 `examples/app-mode/basic/main.js`（`sample.counter.*`）。

随着多个小应用接入无界面 AI 自动化，当前基线暴露出 **5 类核心瓶颈**，决定本轮框架优化与后续演进边界。

---

## 2. 五类核心瓶颈分析

| # | 瓶颈类别 | 现状问题 | 阶段归属 |
| --- | --- | --- | --- |
| 1 | **Operation 自描述能力缺失** | `Operation` 仅包含 `name`、`version`、`inputSchema`、`outputSchema`、`scopes`。AI 调用前只能看到字段类型，缺少语义说明、副作用提示（只读/幂等/破坏性）和可直接参考的调用示例，容易误猜参数或错判副作用。 | **P0 落地** |
| 2 | **多小应用统一接入与凭据隔离受限** | `opendesk-mcp` 仅支持 `--app-automation-credential-file` 单文件单应用模式。一个 MCP 客户端会话无法同时安全调用多个已授权小应用；旧凭据文件仅含 `{clientId, secret}`，缺少 `(packageId, libraryPath)` 显式绑定，无法在客户端路由阶段阻止跨应用发送 secret。 | **P0 落地** |
| 3 | **JS 侧标准化 SDK 与公开契约缺失** | `automation.app.automation` 尚未录入 `docs/api/` 与 `types/`，导致 `tm_api_catalog` / `tm_api_read` 无法发现；各小应用重复编写 JSON Schema 构造器与 `preview -> apply -> status -> undo` 事务骨架，新应用接入成本高且易漏实现幂等/冲突/fence 约束。 | **P0 落地** |
| 4 | **生命周期管理与细粒度权限缺失** | 授权/撤权与 MCP 配置拼装仍依赖手工 CLI；未运行但已安装的小应用无法通过发现与受控唤起串联；`scopes` 仅有 `metadata.read`、`content.read`、`config.write` 三档，缺少区分“配置修改”与“动作执行”的细粒度作用域（如 `action.invoke`）。 | **P1 规划** |
| 5 | **跨平台传输与进程身份验证缺失** | `internal/appautomation` 当前 `Supported()` 仅返回 `darwin`，依赖 macOS Unix Socket + `LOCAL_PEERCRED` / `LOCAL_PEERPID` + `SysctlKinfoProc`，Windows 与 Linux 尚未建立对等的本地私有传输与进程身份隔离层。 | **P2 规划** |

---

## 3. P0 核心优化设计

### 3.1 Operation 自描述契约（100% 向后兼容）

在 `internal/appautomation.Operation`、`automation/app_shell_automation.go` 与 `pkg/mcpserver/app_automation.go` 增加三个**可选**字段，缺省时与旧版本注册完全兼容：

```ts
interface OpenDeskAppAutomationOperation {
  name: string;
  version: number;
  description?: string;                     // <= 1024 UTF-8 bytes, 非空白, 无控制符
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  examples?: Array<{                        // 1..8 项, 序列化总上限 16 KiB
    name?: string;                          // <= 128 UTF-8 bytes
    description?: string;                   // <= 512 UTF-8 bytes
    input: Record<string, unknown>;         // 必须通过 ValidateOperationJSON 且匹配 inputSchema
    output?: unknown;                       // 若提供, 必须通过 ValidateOperationJSON 且匹配 outputSchema
  }>;
  inputSchema: object;
  outputSchema: object;
  scopes: ("metadata.read" | "content.read" | "config.write")[];
}
```

#### 校验与安全边界

1. **三层防线**：
   - JS 注册边界（`automation/app_shell_automation.go`）：严格检查类型，显式拒绝 `null`、非字符串 `description`、非布尔 `annotations` 字段、空 `annotations` 对象、未知 annotation key 或非法 `examples` 数组。
   - 宿主协议编译边界（`internal/appautomation/schema.go`）：`compileOperations` 调用 `ValidateOperationMetadata` 检查 UTF-8、字节上限与禁止控制字符，并**在注册时直接用编译后的 `inputSchema` / `outputSchema` 校验每个 example 的 `input` 与 `output`**，彻底杜绝文档示例与真实 schema 漂移。
   - 传输与 MCP 边界（`internal/appautomation/protocol.go`、`pkg/mcpserver/app_automation.go`）：`checkFrameFields` 与 `OperationAnnotations.UnmarshalJSON` 严格拒绝未知字段、大小写别名、重复键与 `null` 布尔提示；`tm_app_automation_list` 输出前复核 `ValidateOperationMetadata`。
2. **提示与授权分离原则**：`annotations`（`readOnlyHint` 等）仅作为 AI / MCP 客户端的**咨询性提示（advisory hints）**，绝不替代 `scopes`、`host.fence()`、`host.commit()` 与 `expectedPackagePath` 校验。即使某写操作误标 `readOnlyHint: true`，只要其注册了 `config.write` 或未获对应 grant，宿主仍会拒绝无授权或无 `expectedPackagePath` 的调用。

---

### 3.2 多小应用统一接入与凭据隔离

在保留 `--app-automation-credential-file` 单文件模式完全不变的基础上，新增 **多小应用凭据目录模式**（`--app-automation-credential-dir <dir>`；CLI `app automation call` 同步支持 `--credential-dir <dir>`）。

```text
                       ┌──────────────────────────────────────┐
                       │     opendesk-mcp (stdio server)      │
                       │ --app-automation-credential-dir <dir>│
                       └───────────────┬──────────────────────┘
                                       │
              ┌────────────────────────┴────────────────────────┐
              ▼                                                 ▼
    tm_app_automation_list                            tm_app_automation_call
  (扫描 /tmp/opendesk-aa-* 发现所有                    (根据 target Identity 匹配凭据)
   已启动且身份通过校验的实例)                                    │
                                       ┌────────────────────────┴───────────────────────┐
                                       ▼                                                ▼
                     <dir>/prompt-shortcuts.cred                        <dir>/basic.cred
                     {clientId, secret,                                 {clientId, secret,
                      packageId: "com.opendesk.prompt-shortcuts.dev",    packageId: "com.opendesk.example.basic",
                      libraryPath: "..."}                                libraryPath: "..."}
                                       │                                                │
                                       ▼ (仅发往匹配 Socket)                              ▼ (仅发往匹配 Socket)
                   Host A (authority 独立校验 +                         Host B (authority 独立校验 +
                   expectedPackagePath 防串包)                         expectedPackagePath 防串包)
```

#### 凭据格式演进与兼容策略

- `authority.issue()` 签发凭据文件时写入：
  ```json
  {
    "clientId": "mcp-agent",
    "secret": "<64-hex>",
    "packageId": "com.opendesk.prompt-shortcuts.dev",
    "libraryPath": "/Users/.../Library/Application Support/com.opendesk.prompt-shortcuts.dev"
  }
  ```
- **向后兼容**：
  - Wire 协议中的 `request.Credential` 保持 `{ clientId, secret }` 不变（目标身份已由 `request.Target` 严格携带），旧版宿主或内存单元测试不受影响。
  - `--app-automation-credential-file` 单文件模式同时兼容旧版 `{ clientId, secret }` 凭据与新版带 `(packageId, libraryPath)` 凭据；当单文件凭据包含 `(packageId, libraryPath)` 时，客户端在发送前预先比对目标实例，若不匹配直接拒绝 `PERMISSION_DENIED`，避免把 App A 的 secret 发往 App B 的 socket。

#### 多应用目录模式的 6 条隔离不变量

1. **目录与文件权限门禁**：凭据目录必须为非符号链接且权限为 `0700`、属主为当前有效 UID（目录尚不存在时允许 MCP 启动并正常执行 `tm_app_automation_list`，但任何 `tm_app_automation_call` 必须 fail-closed 返回 `PERMISSION_DENIED`）。目录内仅读取权限为 `0600` 的普通文件，跳过隐藏文件（`.` 开头）、目录、符号链接与权限不安全的条目。
2. **强制 `(packageId, libraryPath)` 绑定**：目录模式拒绝任何缺少 `packageId` 或 `libraryPath` 的未绑定旧凭据，杜绝客户端向无关实例“试探/广播” secret。
3. **唯一凭据约束（防隐式提权）**：每个 `(packageId, libraryPath)` 在同一个 `--app-automation-credential-dir` 中至多允许存在一份有效凭据；若发现多份冲突凭据，立即 fail-closed 返回 `PERMISSION_DENIED`，防止在同一目录中混用只读凭据与写凭据导致意外回退或提权。
4. **未授权实例严格拒绝**：`tm_app_automation_list` 可列出所有本地已运行实例的公开 schema 与描述，但未在凭据目录中拥有匹配凭据的实例在 `tm_app_automation_call` 时一律返回 `PERMISSION_DENIED`。
5. **`expectedPackagePath` 防串包不变**：所有含 `config.write` 的操作继续强制校验 `expectedPackagePath`（绝对路径 + `EvalSymlinks` 后必须等于实例真实的 `PackagePath`），跨目录调用（如源码包 vs 安装包）立即返回 `TARGET_MISMATCH`。
6. **独立撤权与零泄露**：针对某一 `(packageId, libraryPath, clientId)` 执行 `opendesk app automation revoke` 仅删除 `~/.opendesk-appautomation-v1/` 中对应应用的授权记录，该应用立即返回 `PERMISSION_DENIED`，其余小应用保持正常。CLI 与 MCP 错误输出均不回显凭据路径或 secret 内容。

---

### 3.3 JS 侧标准化 SDK、公开文档与类型声明

1. **Canonical 文档与类型声明**：
   - 将 `automation.app.automation` 及其方法正式纳入 [automation.app API](../api/automation-app.md)（遵循 [docs/api/.rules.md](../api/.rules.md) 的单一 Canonical Reference、独立 H2、主业务链路优先于诊断接口等规则）与 [automation-app.d.ts](../../types/automation-app.d.ts)。
   - 在 `scripts/api-docs-map.js` 中注册 `automation.app.automation` 映射，并通过 `node scripts/api-docs.js generate` 更新 `docs/api/agent/presentation.md`，使 Coding Agent 可通过 `tm_api_catalog(group="presentation")` 与 `tm_api_read(doc="automation-app", selector="automation.app.automation.*", withTypes=true)` 发现并校验完整契约。
2. **Owner 分层与纯 JS SDK（`polyfills/014-app-automation-sdk.js`）**：
   - **Native Owner（`automation/app_shell_automation.go`）**：独占宿主 socket 生命周期、包指纹校验、并发限制、`Dispatch` EventLoop 队列与同步 `fence()` / `commit()`。
   - **Polyfill SDK（`polyfills/014-app-automation-sdk.js`）**：在 `registerAppShell` 挂载 `automation.app` 后，向 `automation.app.automation` 补充纯 JS 组合助手（非 App Mode 时保持 `available: false` 与 fail-closed `register()`）：
     - `schema(properties?, requiredOrOptions?)` 及类型构建器 `schema.empty()`、`schema.string()`、`schema.id()`、`schema.integer()`、`schema.number()`、`schema.boolean()`、`schema.array()`、`schema.nullable()`、`schema.enumOf()`、`schema.okOrError()`：统一严格 `additionalProperties: false` 契约，消除各小应用重复胶水代码。
     - `readOperation(spec)`：为只读/状态查询操作自动填充 `version: 1`、默认 `metadata.read` scope、`readOnlyHint: true, idempotentHint: true` 注解与默认 `host.fence()` 包装（拒绝误传 `config.write`）。
     - `writeOperation(spec)`：为写操作标准化声明 `config.write`、默认非只读注解及输入/输出 schema 校验。
     - `createTransactionOperations(config)`：开箱即用的 `preview -> apply -> status -> undo` 事务骨架工厂，内置：
       - `expectedRevision` 乐观并发检查与 `CONFLICT` 返回；
       - 基于 `(packageId, libraryPath, clientId, grantId)` 的 principal 隔离（禁止跨客户端接管他人 preview 或读取他人回执）；
       - `previewId + requestId` 强绑定与有界 TTL / FIFO 淘汰；
       - `host.commit(...)` 同步原子替换 + 可选异步 `afterCommit` UI 投影钩子；
       - `status` 幂等回执查询与 `undo` 逆向预览生成（仅当当前版本仍等于 `savedRevision` 时允许生成回滚预览，否则返回 `CONFLICT`）。
   - 对于已有强持久化/崩溃恢复语义的小应用（如 `apps/codex-prompt-shortcuts` 的 `browser-library.js` 磁盘 `pending.json` 协调器），保留其现有事务内核并叠加 P0 自描述元数据；对于新建中轻量小应用，可直接复用 `createTransactionOperations`。

---

## 4. P1 / P2 演进规划与边界

### 4.1 P1：「管理小应用」UI 一键授权 / 撤权与 MCP 配置生成

- **依托底座**：复用 `apps/opendesk/link-app-install/` 与 `internal/linkapp/store.go` 现有的受管小应用安装目录与信任确认链路（`linked-apps`）。
- **设计方案**：
  1. 在「管理小应用」每个已安装应用行内增加“MCP 自动化”状态摘要（未运行 / 运行中待授权 / 已授权客户端列表）。
  2. 点击「授权给 MCP」时，用户明确勾选允许的作用域（默认仅 `metadata.read`，勾选写入时明确提示风险并展示受管包路径 `packagePath`），后台调用 `app automation grant` 将绑定凭据原子写入固定目录 `~/.opendesk/mcp-credentials/<packageId>-<hash>.cred`（目录 `0700`，文件 `0600`）。
  3. 点击「撤销」时，对运行中实例调用 `app automation revoke`，并同步清理本地凭据目录下对应文件，使 `tm_app_automation_call` 立即失效。
  4. 提供「复制 MCP 配置」按钮，生成如下标准片段（仅含绝对二进制路径与 `--app-automation-credential-dir` 路径，**绝不读取或回显任何 `secret`**）：
     ```json
     {
       "mcpServers": {
         "opendesk-apps": {
           "command": "/Applications/OpenDesk.app/Contents/Helpers/opendesk-mcp",
           "args": ["--app-automation-credential-dir", "/Users/<name>/.opendesk/mcp-credentials"]
         }
       }
     }
     ```

### 4.2 P1：未运行已安装小应用的发现与受控唤起

- **边界原则**：`tm_app_automation_list` 当前仅发现已运行实例。不能由 `opendesk-mcp` 在无用户交互或未授权的情况下静默拉起任意 `.app` 或执行未知脚本。
- **规划设计**：
  1. 在 Manifest schema（未来可选扩展字段，需同步更新 `schemas/app-package/opendesk.app.schema.json` 与 `pkg/appshell/validation.go`）或受管安装元数据中，允许声明静态能力摘要（如 `automationSummary` / 是否支持 App Automation），供只读目录查询展示“已安装但未运行”的候选。
  2. 提供受控唤起策略：仅针对 `internal/linkapp/store.go` 中**已通过信任签名校验且用户已显式授予自动化启动权限**的受管小应用，经由 OpenDesk 主产品（或专门的启动确认通道）唤起，等待其进入主窗口就绪并注册 `appautomation.Host` 后，再交由 `tm_app_automation_list` 发现其动态 `instanceRef` 与实时 schema。
  3. 启动后仍强制核对 `packageId`、`packagePath` 与 `packageFingerprint`，防止冷启动路径与预期受管副本不一致。

### 4.3 P1：更细粒度 Scope（如 `action.invoke`）

- **现状局限**：当前仅有 `metadata.read`、`content.read`、`config.write`。例如 `screenRecorder` 或 `voiceBuffer` 若未来开放“触发一次无配置变更的操作”（如触发导出、刷新、播放提示音、清空临时缓存），映射到 `config.write` 既过宽又强制要求 `expectedPackagePath` 的配置文件语义，而映射到 `content.read` 又语义不符。
- **演进设计**：
  - 扩展 `internal/appautomation.Scope`：
    - `action.invoke`：允许执行非持久化配置更改的受控动作（如触发一次动作、导出或UI交互），支持显式 `expectedPackagePath` 绑定校验与独立确认策略；
    - 视需要可再细化 `ui.read`（仅读取窗口/状态投影，不读取业务正文）或按 `prefix.*` 做命名空间级约束。
  - `Operation.annotations` 与 `Scope` 协同：`action.invoke` 可搭配 `destructiveHint` / `idempotentHint` 向 AI 传达是否需要前置确认与是否可安全重试，但安全边界仍由 `authority` 与 `Host` 强制执行。

### 4.4 P2：跨平台传输与进程身份校验（Windows / Linux）

为使 `internal/appautomation` 从 macOS-only 演进为全平台统一底座，P2 保持上层 `Operation` 协议（4 字节大端长度 + 严格 JSON 帧）、`authority` 凭据模型及 `tm_app_automation_*` MCP 工具契约不变，仅替换平台传输与身份探针实现：

| 维度 | macOS（当前 P0） | Windows（P2 规划） | Linux（P2 规划） |
| --- | --- | --- | --- |
| **私有端点** | `/tmp/opendesk-aa-<euid>-<homeDigest>/<ref>.sock`（`0700`/`0600`） | Named Pipe `\\.\pipe\opendesk-aa-<sidHash>-<ref>`（`FILE_FLAG_FIRST_PIPE_INSTANCE` + 当前用户 SID DACL） | `$XDG_RUNTIME_DIR/opendesk-aa/<ref>.sock`（`0700`/`0600`，校验属主与非符号链接） |
| **发现注册表** | `/tmp/opendesk-aa-<euid>-<homeDigest>/<ref>.json` | `%LOCALAPPDATA%\OpenDesk\appautomation-v1\runtime\<ref>.json`（当前用户专属 ACL） | `$XDG_RUNTIME_DIR/opendesk-aa/<ref>.json` |
| **授权存储目录** | `~/.opendesk-appautomation-v1/` | `%LOCALAPPDATA%\OpenDesk\appautomation-v1\grants\` | `${XDG_STATE_HOME:-~/.local/state}/opendesk/appautomation-v1/grants/` |
| **Peer 身份校验** | `LOCAL_PEERCRED` + `LOCAL_PEERPID` | `GetNamedPipeClientProcessId` + `OpenProcessToken` SID 比对 | `SO_PEERCRED`（`ucred.uid == euid && ucred.pid == targetPID`） |
| **防 PID 复用** | `SysctlKinfoProc` 核对 `P_starttime` | `GetProcessTimes` 核对进程创建时间戳（FILETIME） | 读取 `/proc/<pid>/stat` 第 22 字段（`starttime` jiffies）+ `/proc/<pid>/exe` 核对 |
| **凭据目录隔离** | `~/.opendesk/` 或指定 `0700` 目录 | 受当前用户 SID DACL 保护的本地目录，禁止 BUILTIN\Users 写入 | `0700` 用户私有目录 + `0600` 凭据文件 |

---

## 5. 演进路线与验收矩阵

| 阶段 | 核心交付 | 关键验收标准 |
| --- | --- | --- |
| **P0（本轮已落地）** | `Operation` 自描述（`description`/`annotations`/`examples`）透传与校验；`--app-automation-credential-dir` 多应用隔离；`docs/api/automation-app.md` + `types/automation-app.d.ts` + `polyfills/014-app-automation-sdk.js` | Go 单测与 `go vet` 全绿；`check_api_docs_contract.js` 与 `tm_api_read` 通过；单进程 `opendesk-mcp` 实窗并发控制双应用（`codex-prompt-shortcuts` + `examples/app-mode/basic`）并通过越权/防串包负例。 |
| **P1** | 「管理小应用」UI 一键授权/撤权与配置导出；受管未运行应用发现与受控唤起；`action.invoke` 作用域 | UI 视觉与实窗交互验收；授权/撤权状态与 `opendesk-mcp` 实时一致；不泄露 secret 到日志或网页 DOM。 |
| **P2** | Windows Named Pipe + DACL 与 Linux `XDG_RUNTIME_DIR` + `SO_PEERCRED` 实现 | 同账号隔离会话下双平台各自真实进程身份校验、防 PID 复用与双应用隔离通过端到端验证。 |
