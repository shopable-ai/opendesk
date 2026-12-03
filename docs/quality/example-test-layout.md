---
title: Examples 与 Tests 目录及迁移规则
description: 定义 canonical examples、正式测试、诊断工具和已退休旧路径的当前归属规则。
order: 22
---

# Examples 与 Tests 目录及迁移规则

本页描述**当前有效结构**。历史迁移阶段曾保留薄兼容入口；这些 wrapper 已在目录收口时退休，不再属于当前架构。

## 归属

| 职责 | 位置 | 边界 |
| --- | --- | --- |
| 用户可运行示例 | `examples/<topic>/` | 有用途、工作目录、命令、输入输出、权限和副作用说明。 |
| Example Explorer | `apps/example-explorer/` | 消费 `examples/` 与 Catalog；本身不是 Example。 |
| Runtime 公共契约及共享断言 | `tests/runtime-api/` | 沿用现有 Runtime test runner，不复制断言。 |
| 领域黑盒测试 | `tests/<domain>/` | 按已有领域组织。 |
| Go/native 私有实现测试 | 实现同包的 `*_test.go` | 保留包内访问边界。 |
| 生成、分析、人工诊断工具 | `tests/<domain>/tools/<tool>/` | 诊断结果不等于回归通过。 |
| 版本化输入和资源 | 所属示例/测试资源目录 | fixture / asset 与入口分开。 |
| 一次性日志、截图、运行输出 | `.runtime/` | 不提交。 |
| 历史资料 | `.archive/` | 不作为活跃实现。 |

## 本地测试产物留存

- 每次运行单独建目录，分开记录证据和临时构建。OpenDesk 使用 `.runtime/tests/<domain>/`，Browser 使用 `artifacts/<domain>/`。退出时先结束并等待本次启动的子进程，再移除同一运行拥有的临时 Profile、展开的工具链和构建目录。脚本应为正常退出和失败都设清理入口。副作用未知时先把复核所需的现场留在证据目录。
- 验收完成后保留候选身份和签名指纹、源码提交与差量、锁文件摘要、可复验命令、结果回执，以及解释失败或边界场景所需的原始日志和截图。保留仍用于验收或回滚的签名包。同一输入的旧试次有完整旁证时，可以回收其重复构建和下载。已被报告链接的证据要保留在可解析的位置。
- 隔离构建使用 `git archive <commit>` 或明确列出的输入文件。将实际使用的工作区差量和必要的未跟踪输入列入同一份清单。整仓拷贝会把工作流证据、旧候选、依赖以及下一层测试快照一并复制。
- 清理旧试次先预览明确路径、占用、删除依据和恢复命令。应用前重查 Git 跟踪路径、登记及嵌套 worktree、持有该试次的进程和文档引用。可恢复性需要锁定输入、可复验的归档或逐项校验的副本。按批记录删除结果，并用 `du -x -k` 和 `df -k /System/Volumes/Data` 核对。用户录制、产品数据和配对状态保留在原处。

下面的 Bash 片段从仓库根目录运行。实际测试命令放在同一个脚本内，使用 `scratch_dir` 存放可重建输出，使用 `evidence_dir` 留存净化后的回执和必要原始证据。会启动子进程的测试先在自己的清理函数内停止并等待这些进程，再删除 `scratch_dir`。

```bash
artifact_parent=.runtime/tests/my-domain  # 在 Browser 仓库使用 artifacts/my-domain
mkdir -p -- "$artifact_parent" || exit 1
run_dir=$(mktemp -d "$artifact_parent/run.XXXXXXXX") || exit 1
evidence_dir="$run_dir/evidence"
scratch_dir="$run_dir/scratch"
mkdir -p -- "$evidence_dir" "$scratch_dir" || exit 1
trap 'rm -rf -- "$scratch_dir"' EXIT
```

## Repository / Distribution Boundary

源码仓库中的资产归属与正式发行 Payload 是两套不同边界：

```text
OpenDesk Source Repository
├─ examples/       用户 / 开发者学习与示例源码
├─ tests/          开发、CI、回归与 qualification 资产
├─ docs/           文档源码
├─ workflows/      开发工作流资产
└─ Product Source
        ↓ 显式声明运行时所需 Payload
Official OpenDesk Distribution
├─ Runtime 必需文件
├─ Desktop App 必需文件
├─ Native UI Host / platform payload
└─ 官方产品资源
```

正式 Runtime、Desktop App 和 Installed App Builder 产物必须遵守以下规则：

- `examples/` 是 repository-side 学习资产，不属于正式 Runtime / Desktop App payload。
- `tests/` 是 repository-side 开发、CI、回归和 qualification 资产，不属于普通用户安装包。
- `docs/`、`workflows/`、`research/` 等 repository-only 资产不会因为存在于源码仓库而自动进入发行包。
- Distribution / App Builder 必须显式选择真正运行所需的 Runtime、App、Native UI、platform payload 和官方产品资源；优先使用 allowlist 或等价的显式资源选择机制。
- 仓库未来新增 `examples/new-feature/`、`tests/new-feature/`、`benchmarks/`、`research/`、`tools/` 等目录，不应自动改变正式发行内容。
- 某个 repository-side 文件被构建或测试流程显式用作**构建期输入**，不等于其源码目录成为 Distribution Payload；真正需要发行的是构建结果时，应由对应 Distribution owner 显式声明该结果。
- Examples 的 canonical source 是 `https://github.com/shopable-ai/opendesk/tree/master/examples`。正式 OpenDesk 的「示例代码…」通过既有 Official Shell / 外部 HTTPS URL 机制打开该在线来源，不依赖安装包内存在 `examples/`。
- 公开 Example 可以帮助理解和组合 API，但不承担 Tests / Qualification 职责，也不能替代正式 contract、回归或真机验收。
- 不因为用户需要查看 Examples 而恢复 Built-in Examples Distribution；未来若需要单文件下载、Example Pack 或缓存，应作为独立产品能力设计。

因此核心约束是：

```text
Repository Source Tree != Distribution Payload
```

运行时确实需要的新资源，必须在对应 Distribution / App Builder 中显式声明；不能通过“复制整个仓库，再持续增加 exclude”来隐式扩大产品 Payload。

## Canonical-only 规则

完成迁移后只保留 canonical 实现。**不再为了旧命令在 `examples/` 中保留 wrapper。**

当前审计清单中的旧路径必须不存在，对应 canonical 路径必须存在且非空。旧名字如仍有识别价值，可以留在 `examples/catalog.json` 的 `legacyNames` 中作为历史名称/搜索元数据，但 alias 不代表磁盘上存在第二个文件。

已退休的第一、二批路径：

| 已退休路径 | Canonical 位置 |
| --- | --- |
| `examples/api-quickstart.js` | `examples/runtime/api-quickstart.js` |
| `examples/environment.js` | `examples/runtime/environment.js` |
| `examples/path.js` | `examples/runtime/path.js` |
| `examples/file-json.js` | `examples/runtime/file-json.js` |
| `examples/sqlite/smoke-cases.js` | `tests/runtime-api/support/sqlite-smoke-cases.js` |
| `examples/sqlite/smoke.test.js` | `tests/runtime-api/sqlite-smoke.js` |
| `examples/analyze_progressive_tests.js` | `tests/automation/tools/image-layout-lab/analyze-progressive.js` |
| `examples/file.js` | `examples/runtime/file.js` |
| `examples/command.js` | `examples/runtime/command.js` |
| `examples/http.js` | `examples/runtime/http.js` |
| `examples/clipboard.js` | `examples/clipboard/text.js` |
| `examples/keyboard.js` | `examples/desktop/keyboard.js` |
| `examples/window.js` | `examples/desktop/window-inspect.js` |
| `examples/window-more.js` | `examples/desktop/window-controls.js` |
| `examples/clipboard.test.js` | `tests/runtime-api/clipboard-stress.js` |

后续为 Example Explorer 做的领域整理同样采用 canonical-only：Runtime、Desktop、Vision、Audio、Dialog、Notifications、Applications 的旧根入口均已退休。

## Examples 根目录规则

`examples/` 根目录用于 README、Catalog 和领域目录，不再作为新脚本投放区。

新增 public example：

```text
需求/API
  ↓
examples/<domain>/kebab-case.js
  ↓
<domain>/README.md
  ↓
examples/catalog.json
  ↓
safe / manual
  ↓
apps/example-explorer/
```

多文件示例应有明确主入口；`support/`、`assets/`、`fixtures/` 不进入普通 Explorer 列表。

## 测试与 smoke 的边界

`*.test.js`、`*smoke*`、fixture generator、诊断脚本如果目的是证明正确性或制造测试输入，应进入 `tests/` 或对应测试领域，而不是通过 compatibility wrapper 留在公开 Example 根目录。

公开 Example 可以包含最小结果检查，但不能因此替代正式 Runtime API contract、真实原生 UI 验收或跨平台 evidence。

### R16 Browser Codex Provider 测试归属

`internal/browserai/manager_test.go`、`process_test.go` 和 `internal/browserbridge/host_ai_unix_test.go` 保留同包：它们测试私有 Native/App Server 协议、进程、并发和权限状态，不新增公开 Runtime API。逐文件分类已登记在 [Go 测试分类账本](go-test-file-classification.md) 的唯一增量登记段。

默认测试使用明确的内存或真实 stdio fixture；实际 Codex Probe、合成连续推理、取消和工作流输出由 `OPENDESK_TEST_REAL_CODEX*` 显式启用，各自单列证据。macOS/Chrome/Browser RunHost 真机闭环仍由原 Browser 测试 owner 验证，不能以这些 Go 白盒替代。命令、已观察失败和 NOT_TESTED 项见 [R16 实施记录](../integrations/browser/workflow-codex-app-server-r16-implementation.zh-CN.md)。临时 schema、日志和合成输出归 `.runtime/tests/browserai/`，不进入 `examples/` 或发行 payload。

## 审计

统一入口仍为：

```bash
node scripts/audit_test_architecture.js
```

`scripts/lib/test-architecture-layout.js` 对已审核迁移执行两类检查：

1. canonical 文件存在且非空；
2. retired 旧路径不存在。

因此以后如果有人重新加入 `examples/file.js`、`examples/window.js` 等 wrapper，架构审计应直接失败，而不是要求它保持“足够薄”。

相关宿主侧测试：

```bash
node --test tests/test-architecture/layout.test.js
node --test tests/test-architecture/examples-safety.test.js
node --test tests/test-architecture/example-explorer-catalog.test.js
```

这些测试不代替真实 OpenDesk Runtime、桌面输入、原生 UI 或目标平台验证。

## 保护范围

目录整理不得为了“更整齐”破坏以下已有边界：

- Native Extension 构建/manifest/types 映射；
- `tests/runtime-api/framework.js`、`manifest.js`、`unit.js`；
- `examples/desktop/support/target-window.js` 等共享 support；
- `examples/app/qianniu-window.js` 等仍有明确公开用途的 canonical 示例；
- `.runtime/` 中正在使用的运行证据。

不确定用途的历史脚本应先分类，再决定迁移到 canonical example、tests/tool、archive 或删除；不要重新用 root wrapper 作为拖延分类的方式。

## R2 Mac 安全配对增量登记（2026-10-10）

- `internal/browserbridge/pairing_test.go`：不可信 URL 字段、期限与格式。
- `internal/browserbridge/pairing_unix_test.go`：原生确认回调、拒绝、重放、冲突与过期；组件测试，不等于真实 GUI。
- `internal/browserbridge/project_origin_test.go`：与 Chrome URL.origin 一致的精确网站身份。
- `internal/browserbridge/install_transaction_unix_test.go`：安装取消回滚、中断恢复、外来修改保留、安装锁和写入失败。
- `internal/browserbridge/admission_digest_test.go` 与 `testdata/admission-digest.json`：实际 Browser canonical/digest 生成的十条跨语言恢复身份向量。
- `internal/browsercli/admission_unix_test.go`：真实 Go CLI 本地 IPC EOF 路径、自动 ID、恢复身份输出与禁止重放；不是 Chrome 模拟验收。
- `cmd/opendesk/app_browser_test.go`：产品启动保留已认证 executable/credential。

- `internal/browserbridge/socket_recovery_unix_test.go`：本地精确 orphan socket 恢复、旧启动方静止前置条件、活动/未握手 Host 拒绝、实例生命周期互斥、并发只退役一次、目录/inode/符号链接/journal 保护及安装/grants 原字节保留；仅 Go 内部白盒，不表示 AI 原请求终态。
- `internal/browsercli/socket_recovery_test.go`：`browser socket recover` 封闭参数、真实临时 Unix orphan 的 dry-run/apply、错误输入零变更；组件 CLI，不等于用户 Chrome 安装或原 AI 请求对账。
