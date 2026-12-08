# ClawDesk AI-native 目标体系与解决方案

- 状态：Strategic intent retained / 物理目录与评分已由事实驱动复审替代
- 日期：2026-08-30
- 规划周期：12 周
- 下游实施计划：`docs/plans/2026-08-30-clawdesk-ai-native-repository-restructure-plan.md`
- 现行架构基线：`docs/plans/2026-08-30-clawdesk-fact-driven-architecture-review.md`

## 1. 执行结论

本项目不应以“完成目录重构”为目标。目录只是工具，真正目标是：

> 在 12 周内，将 ClawDesk 从功能存在但事实源和证据分散的 AI-first 软件仓库，收敛为一个以能力和证据为中心、可由人类与 Agent 共同维护的 AI-native 产品工程系统。

推荐方案不是传统目录清理，也不是立即拆仓，而是：

> **在当前单仓内建立 Application Plane（业务应用装配面）与轻量 Capability Control Plane（能力控制面），保留 Go 的常规代码结构，用 app ID/capability ID 串联业务目标、千牛等应用 Workflow、行为契约、CLI/HTTP/MCP 入口、Prompt/Schema/Policy、代码、测试/Eval、运行证据和文档视图。**

前 6 周优先证明控制面能让三个核心能力形成闭环，不进行全仓大搬迁。目录迁移只处理已经通过能力映射证明有明确去向的资产。

## 2. 为什么不能只做目录规划

ClawDesk 已经同时具备 JavaScript 桌面运行时、HTTP、MCP 和视觉能力（`docs/PROJECT_CAPABILITY_BRIEF.md:5-12`），Agent 可以通过结构化执行工件读取运行结果（同文件 `:26-37`），并已经形成 `inspect -> find -> act` 的组合工具主线（同文件 `:67-79`）。因此它的问题已经超出传统代码仓整理。

当前最典型的症状是“同一个事实有多个可能入口”：

- `docs/api/runtime-api.ai.json` 被定义为适合 AI 和文档生成的结构化源数据（`docs/api/README.md:3-10,21-25`）；
- `docs-user-api/` 自称当前用户可读 API 入口，并称以源码为准（`docs-user-api/README.md:3-12`）；
- `docs-api/` 仍保留另一套推荐主入口（`docs-api/README.md:7-24`）；
- `docs-api-user/` 又是一套单独的用户接口文档（`docs-api-user/testmonkey-user-api-index.md:7-15`）。

如果只把这些目录合并，几个月后仍会重新分叉。根因是没有定义：谁是事实源、谁是生成视图、谁是历史资料，以及如何自动检查漂移。

## 3. 目标、手段与非目标

### 3.1 北极星指标

**Validated Capability Lead Time（已验证能力交付周期）**：从一个业务问题/产品需求被确认，到对应能力在受支持入口上产生可重复运行证据所需的中位时间。

Week 1 对首批三个能力建立 baseline；Week 12 将中位周期降低至少 30%，同时不能牺牲以下护栏：

- 相对 Week 1 baseline 新增功能回归数为 0；
- 稳定高风险动作无 policy/gate 的数量为 0；
- 双机资产迁移丢失数为 0；
- 访问控制不匹配的商业敏感资料进入主仓数量为 0。

### 3.2 “已验证能力”的定义

只有同时具备以下项目，能力才计入北极星指标：

1. 稳定 `capability-id`、owner 和状态；
2. 业务问题/用户价值/成功指标引用；
3. 适用的 app/workflow 引用，以及唯一行为 spec 与可执行 acceptance；
4. CLI、HTTP、MCP 等适用入口清单；
5. 输入/输出 contract 和外部依赖；
6. Prompt/Policy/Workflow 等适用 AI 资产；
7. executor、自动测试和 Eval；
8. 可重放运行证据；
9. 用户/开发者视图。

### 3.3 非目标

- 不以顶层目录数量或“看起来整齐”判断成功。
- 不在前 6 周全面重写 Go 包或把代码改成能力垂直切片。
- 不把所有商业敏感内容提交到主仓。
- 不让 LLM 在首阶段直接覆盖手写实现。
- 不以新增 YAML、文档页数或生成图数量作为成果。

### 3.4 指标采集契约

Week 1 若确需采集该指标，先在现有 `docs/` 或仓外受控系统中保存 `capability-delivery` 记录；只有 `product/` 的 ACL、owner 与独立事实源 gate 通过后才迁入 `product/metrics/`。最小字段为 `work_item_id,capability_id,accepted_at,verified_at,total_minutes,governance_minutes,evidence_id`。时间统一使用带时区的 RFC 3339；没有采集记录的工作项不进入改善率计算，也不能用主观估计补数。

| 指标 | 起止/分母 | 数据来源 | 记录责任 | 复盘频率 |
|---|---|---|---|---|
| Validated Capability Lead Time | `accepted_at`：业务/产品 owner 接受 spec；`verified_at`：指定入口的 acceptance 与 evidence 首次通过；统计纳入周期内已验证 work item 的中位数 | capability delivery log + evidence manifest | owner 记录接受事件，CI/evidence collector 记录验证事件 | 每周，6/12 周比较同类能力 |
| Manifest 维护时间 | 从开始编辑 capability 元数据到 validator 通过的净人工分钟；分母为发生 capability manifest 变更的 work item | delivery log 的 `governance_minutes` + change record | 实施者记录，reviewer 抽查 | 每周看中位数 |
| 治理时间占比 | 同一批 work item 的 `sum(governance_minutes) / sum(total_minutes)`；不得混用未记录总工时的 work item | capability delivery log | program owner | 每两周 |
| Traceability 完整率 | validator 通过的适用必填引用数 / 适用必填引用总数；`not_applicable` 必须有 reason | capability validator JSON report | CI | 每次变更，周报聚合 |
| Roadmap 假设覆盖率 | 同一 catalog 中带 business hypothesis ID、success metric、owner 的 active roadmap 条目 / 全部 active 条目 | product catalog | product owner | 每周 |
| 生成漂移 | 从事实源重新生成后产生的未提交 diff 文件数 | CI regenerate-and-diff | CI | 每次变更，目标恒为 0 |

## 4. 六层目标体系

| 目标层 | 6 周目标 | 12 周目标 | 证明方式 |
|---|---|---|---|
| 商业 | 明确 3 个优先业务场景，每个包含目标用户、问题、价值假设、成功指标、owner、证据状态 | 活跃 roadmap 中 >=90% 条目关联业务假设与成功指标；商业材料 100% 完成准入分类 | product catalog + 评审记录 |
| 产品 | `desktop.inspect`、`desktop.find`、`desktop.act` 或最终选定的 3 个核心能力完成端到端追踪 | Top 10 能力 traceability 完整率 >=90%；所有新功能 100% 先有 ID + acceptance 再实现 | generated capability catalog + validator |
| 应用 | 先对千牛候选资产完成 owner/生产状态/风险/回归 inventory；通过 app gate 后才建立首个 manifest | 100% active app workflow 有 owner、capability、test/eval、evidence 和权限域引用；`examples/` 无生产业务主版本 | inventory；gate 后才使用 app catalog + validator + smoke/evidence |
| AI | 首批 3 条 AI 链有 Prompt/Schema/Policy/Eval/Failure Policy 索引 | Top 10 AI 链具备 Eval baseline；稳定高风险动作 100% 有 policy/gate | AI registry + eval report |
| 工程 | 双机资产基线收敛；首批 3 个能力的入口、实现、测试和运行证据可定位 | 已验证能力交付周期较 baseline 降低 >=30%；生成视图 drift 为 0 | build/test/smoke + cycle-time report |
| 治理 | 建立 catalog、classification、path policy；新增受治理资产 100% 入表 | Top 10 范围内活跃事实源 100% 入表；越界文件和悬空引用由 CI 阻断 | repository policy checks |

业务层目前只能设定“发现和决策质量”目标，不能从仓库内容推导收入、付费转化或客户数量目标。商业结果目标需要真实客户、市场和收入数据后另立商业计划。

## 5. 解决方案比较

评分范围 1–5，5 最优；权重：目标适配 30%、迁移安全 20%、Agent 可执行性 20%、治理成本 15%、未来拆分性 15%。治理成本分数越高表示负担越低。

| 方案 | 目标适配 | 迁移安全 | Agent 可执行性 | 治理成本 | 未来拆分 | 加权分 |
|---|---:|---:|---:|---:|---:|---:|
| A. 传统单仓清理：代码 + 大 `docs/` | 2 | 5 | 2 | 4 | 2 | 2.90 |
| B. 仅做 `product/specs/ai/docs` 分层 | 3 | 4 | 3 | 3 | 4 | 3.35 |
| C. 能力控制面 + `apps/` 应用装配 + 分层单仓 | 5 | 4 | 5 | 3 | 5 | **4.50** |
| D. 代码仓 + 知识/AI 仓 | 4 | 2 | 4 | 2 | 5 | 3.45 |
| E. core/knowledge/assets 多仓平台 | 4 | 1 | 4 | 1 | 5 | 3.10 |

### 5.1 推荐 C，而不是简单选择 B

简单分层会产生一个强反对意见：同一能力可能在 PRD、Spec、Prompt 说明和用户文档中写四遍，最后变成“YAML 与文档治理秀”。当前多套 API 文档入口已经证明这不是理论风险。

候选解决方法是：能力 gate 通过后再把 `specs/capabilities/<id>/` 定义为能力行为事实源，app gate 通过后再把 `apps/<app-id>/` 定义为业务装配事实源。在 gate 之前，现有 Schema、代码、测试、Prompt 与文档保持原位，通过 inventory 引用，不复制行为定义。

### 5.2 暂不选择双仓/多仓

当前本机和 `mac4g` 的已提交 HEAD 相同，但工作区资产未收敛；视觉增强与恢复链也仍在完善（`docs/PROJECT_CAPABILITY_BRIEF.md:122-167`）。现在拆仓会把“事实源混乱”变成“跨仓同步混乱”。只有访问控制、发布节奏、许可或大资产体量形成真实边界时才拆。

## 6. 推荐架构：能力控制面 + 六个执行面

```text
Business outcome / product decision
                 |
                 v
Application Plane (业务场景、workflow、guard、装配引用)
                 |
                 v
Capability Control Plane (唯一行为契约与引用图)
       |          |          |          |
       v          v          v          v
  Code Plane   AI Plane   Evidence   View/Docs
  Go/JS impl   prompt     test/eval   generated
  CLI/HTTP/MCP policy     run/replay  human/agent
```

### 6.1 Capability Control Plane

最小物理结构：

```text
specs/capabilities/
├── catalog.generated.yaml
└── <capability-id>/
    ├── capability.yaml
    ├── spec.md
    └── acceptance.yaml
```

`capability.yaml` 是唯一手写索引；`catalog.generated.yaml` 由 validator 扫描全部 `capability.yaml` 后生成，禁止手改。Schema version 1 的最小字段统一为：

```yaml
schema_version: 1
id: desktop.inspect
title: Inspect desktop
owner: ""
maturity: experimental
status: accepted
risk: medium
business_hypotheses: []
spec: ./spec.md
acceptance: ./acceptance.yaml
interfaces: []
contracts: []
ai_assets: []
policies: []
executors: []
tests: []
evals: []
evidence_policy: ""
docs: []
external_dependencies: []
applications: []
```

手写字段只保存 ID、owner、状态、风险和引用；行为正文只在 `spec.md`，验收断言只在 `acceptance.yaml`，Prompt/Schema/代码/文档只被引用。`resolved_refs`、`completeness`、`last_validated_at`、最近 evidence 结果和聚合 catalog 全部由工具生成，不得回写成人工事实源。

首批只建 3 个能力，不在第一天纳管全仓。

### 6.2 Product / Business Plane

保存目标用户、问题、价值假设、roadmap、成功指标和商业决策。它可以引用 capability ID，但不能重新定义行为契约。

商业资料分两级准入：

- `shareable-in-repo`：主仓全部读者可访问的研究、假设、脱敏指标和决策摘要；
- `private-outside-repo`：客户名单/合同、未脱敏财务、凭证、个人数据、NDA 材料和受限定价；主仓只保留文档 ID、owner 与脱敏摘要。

### 6.3 Application Plane

未来 `apps/` 保存具体业务应用如何装配共享能力，而不是再造框架。首个候选可以来自千牛资产，并分别建模自动回复和发货；但只有 owner、生产状态、风险、消费者与回归证据齐备后才创建目录。

唯一边界：

- `apps/<app-id>/app.yaml` 只索引 owner、业务假设、capability、AI 资产、workflow、risk/data classification、test/eval、evidence 和文档；不复制 capability spec。app validator 扫描全部 `app.yaml` 生成 `apps/catalog.generated.yaml`，漏登、悬空或双向引用不一致即失败。
- gate 后的 `apps/` 保存业务 Workflow、app-specific Guard、声明式窗口语义/选择器、无密钥配置与 app runbook；通用截图、OCR、输入和执行引擎不进入应用目录。若未来确有 app-specific Go glue，需另做包级消费者审计，不预设 `internal/adapters/app/*` 空骨架。
- app workflow 的 canonical 形态固定为 `workflows/<workflow-id>/workflow.yaml` 加可选唯一 `run.js`；YAML 定义业务顺序和引用，JS 只实现，不允许 README/Prompt/多份脚本再定义同一流程。
- 共享 Prompt/Policy/Eval 留在顶层 `ai/`；`ai-overlays/` 只允许 schema-validated 的 `*.patch.yaml|json` 参数差异，禁止 Prompt 正文、脚本和 dataset；一旦被两个应用复用就上提。
- 应用跨层测试代码位于 `tests/apps/<app-id>/`；所有版本化 fixture/golden/replay 内容唯一存于 `testdata/samples/<sample-id>/`。`ai/evals/` 只存 manifest/label/rubric 并引用 sample ID，禁止复制原样本。
- `cmd/` 仍只放可执行入口。只有某应用成为独立发布的二进制，才新增 `cmd/<binary>/`。

不创建顶层 `framework/` 或顶层 `core/`。ClawDesk 仓本身就是框架；当前共享 Go API 留在 `pkg/`，只有具体包被证明为仓内私有时才进入 `internal/<package>`。不预建 `internal/core/`、`internal/platform/` 或 adapter 骨架。`automation/` 作为现有 JS host API 的兼容面保留。

### 6.4 Code Plane

保持当前 Go 契约和兼容面。根 `main.go` 是主产品稳定入口，`cmd/` 承接其他独立 Go 入口；`automation/` 本轮保持稳定，`pkg/` 与未来 `internal/<package>` 按逐包消费者和兼容承诺决策。前 6 周不为了目录蓝图移动代码。

### 6.5 AI Behavior Plane

未来 `ai/` 只保存声明式模型行为的 registry、Policy、Eval metadata 与共享 Workflow；在 G-AI 通过前不创建目录，现有 Prompt/Schema 继续以 `prompts/`、`schemas/` 为 canonical。能力是什么由经过 gate 的 spec 定义；AI 层只定义模型如何参与该能力。

AI 资产进入主线的最低条件：

- owner；
- 输入/输出 Schema；
- 至少一个 Eval case；
- failure policy；
- 对高风险动作提供 policy/gate；
- 被 capability traceability 引用。

现有 Prompt 已经强调 `schema + gate + evidence + replay` 联合判定（`prompts/README.md:5-9`），因此这是对现有方向的收口，不是另起炉灶。

### 6.6 Evidence Plane

- `.runtime/apps/<app-id>/runs/<run-id>/` 保存应用运行证据，不提交高频输出；
- `testdata/samples/<sample-id>/` 是经过评审、许可清晰、脱敏且可复用固定内容的唯一事实源；测试和 Eval 只引用 sample ID；
- capability manifest 引用 evidence manifest/run-id，不复制日志和截图；
- 外部 OCR provider、macOS 权限和硬件环境必须进入 evidence metadata。

### 6.7 View / Docs Plane

`docs/` 只承担 how-to、runbook、架构解释和生成视图，不成为行为契约源。首批生成：

1. capability matrix；
2. CLI/HTTP/MCP surface view；
3. Prompt -> Schema -> Executor -> Eval 追踪图；
4. evidence readiness report；
5. Agent context pack。

给定 capability ID，应能用一条命令生成 Agent context pack，只包含完成该能力任务所需的事实源和引用，避免让 Agent 扫描整个仓库。

## 7. 唯一事实源规则

| 信息 | 唯一事实源 | 其他位置允许的内容 |
|---|---|---|
| 目标客户、问题、价值与商业指标 | `product/` | capability 中只保存 ID/链接 |
| 应用组成、业务 Workflow 与 app-specific Guard | `apps/<app-id>/` | product/spec/ai 只通过 app/capability ID 引用 |
| 能力行为和验收 | `specs/capabilities/<id>/` | docs 只能解释，不得重定义 |
| API/数据结构 | Schema 或源码中明确选定的一处 | Markdown 由生成器派生 |
| 模型行为 | `ai/` 注册资产 | spec 只声明何时使用 |
| 实现 | Go/JS 源码 | 代码视图只读生成 |
| 测试/Eval 结果 | CI report/evidence manifest | 文档只引用结果 |
| 用户说明 | `docs/user/` | 可从事实源生成并补充非契约示例 |
| 运行日志/截图 | `.runtime/` | 受控 golden 需评审后晋升 |

规则优先级：如果信息可以从源码、Schema 或 manifest 确定，就生成视图，不人工维护第二份。

## 8. 12 周推进方案

### Stage 0：目标与资产基线（Week 1–2）

任务：

1. 收敛本机与 `mac4g` 的 asset manifest，确定唯一权威工作区。
2. 建立当前 build/test/smoke baseline，已知失败只记录、不夹带修复。
3. 选出 3 个优先业务场景及其目标用户、问题、价值假设和成功指标。
4. 选出首个业务应用样板；默认以现有千牛自动回复/发货资产形成 `apps/qianniu` inventory，但不在 G0 搬文件。
5. 选出首批 3 个核心 capability；默认候选是 `desktop.inspect/find/act`，最终以业务场景为准。
6. 验证主仓 ACL，完成商业资料与应用数据准入规则。

Gate G0：资产 100% 有归类；首批业务场景、app 和 capability 有 owner；无目录迁移。

### Stage 1：能力控制面 MVP（Week 3–4）

任务：

1. 创建首个最小 `app.yaml`、三个 `capability.yaml`、对应 spec/acceptance，并分别扫描生成 `apps/catalog.generated.yaml` 和 capability catalog。
2. 建立 machine-readable 状态枚举与引用校验器。
3. 索引现有 `examples/app/*.js`、CLI/HTTP/MCP、Schema、Prompt、代码、测试和证据，不要求先搬文件。
4. 生成首版 capability matrix 和断链报告。
5. 记录维护 manifest 所需时间，验证治理开销。

Gate G1：首个 app 与三个 capability 无悬空/重复引用；app path policy、sample ID/hash uniqueness、PII/provenance 和 secret scan 对新增违规 blocking；按 3.4 口径采集的 manifest 维护时间中位数不超过 15 分钟；现有构建和回归不退化。

### Stage 2：首个端到端闭环（Week 5–6）

任务：

1. 从千牛自动回复或 dry-run 发货中选一个可安全验证的场景，串起业务假设 -> app workflow -> 3 个 capability -> AI 资产 -> executor -> test/eval -> evidence -> docs view。
2. 为 CLI/HTTP/MCP 中适用入口建立契约快照。
3. 生成 Agent context pack、能力矩阵和 evidence readiness report。
4. 将新增资产准入检查设为 blocking，存量问题保持分阶段 warning。

Gate G2：一条真实 app 链路可重复运行；首阶段自动回复停在 R1（草稿）、发货为 R3（逐单人工确认），高风险写入默认 deny；context pack 一条命令生成、exit code 为 0、通过 Schema 校验且无悬空引用；生成视图可从零重建；新增越界资产数为 0。

### Stage 3：扩展并按证据迁移（Week 7–9）

任务：

1. 扩展到 Top 10 capability 和主要 AI 链。
2. 只迁移 Top 10 范围内已经确定事实源的 app Recipe、文档、Prompt、Schema 和固定样本；`examples/` 不再保留生产业务主版本。
3. 收敛多套 API 文档为 source -> generated view -> archive；先验证生成依赖。
4. 按下游目录计划逐批处理 `.runtime/.dev/.archive` 与测试数据边界。
5. 代码目录只有在阻碍构建、定位或 ownership 时才逐子树调整。

Gate G3：Top 10 traceability 完整率 >=80%；存量多入口文档有唯一 source；目录移动没有新增测试失败。

### Stage 4：固化与拆分决策（Week 10–12）

任务：

1. 对新增 capability、AI 资产、受治理文档和生成漂移启用 CI blocking。
2. 计算已验证能力交付周期、治理时间占比、Agent context 命中率和回归情况。
3. 只有模板稳定、自动测试可生成、人工扩展点明确时，试点生成代码骨架；不覆盖手写实现。
4. 根据 ACL、独立发布、许可和大资产体量决定是否拆仓。

Gate G4：按 3.4 同口径采集的交付周期中位数较 baseline 降低 >=30%；Top 10 traceability 完整率 >=90%；稳定高风险动作 gate 覆盖率 100%；生成 drift 为 0；有完整工时记录的同批 work item 中治理时间占比 <=10%。

## 9. 解决方案组件与对应目标

| 目标 | 解决方案 | 主要产物 | 验证 |
|---|---|---|---|
| 业务决策可追踪 | product catalog + business hypothesis ID | 场景/假设/指标清单 | roadmap link coverage |
| 业务应用不再散落 | app manifest + application plane | `apps/qianniu` 样板、workflow/guard 索引 | app validator + dry-run/smoke |
| 能力唯一事实源 | capability catalog + spec/acceptance | Top 3 -> Top 10 manifests | traceability validator |
| Agent 快速接手 | context-pack generator | 最小能力上下文包 | 无悬空引用、生成时间/大小基线 |
| AI 资产可控 | AI registry + Eval + policy gate | Prompt/Schema/Eval 索引 | eval/gate report |
| 文档不漂移 | source-to-view generator | API/能力/证据视图 | regenerate + clean diff |
| 双机可重现 | environment/evidence manifest | build/test/smoke baseline | 本机与 `mac4g` 对比 |
| 目录不再失控 | path policy + lifecycle zones | layout audit | 新增违规为 0 |
| 未来可拆仓 | 稳定 ID + versioned references | split-readiness report | 无相邻目录/绝对路径依赖 |

## 10. 对现有设想的判断

### 保留

- 现阶段优先单仓，但把边界设计成未来可拆。
- 商业分析、产品计划和开发计划必须成为持久、可索引的资产。
- 文档、代码视图、AI 资产和代码之间需要自动化关系。
- 当前仓库需要正式的应用边界；物理 `apps/` 只有在首个业务候选通过 owner/风险/生产状态/回归 gate 后才创建，现有脚本在此之前原地冻结。

### 推翻

- “AI 比重增加，所以围绕 `ai/` 重组整个代码仓”：AI-native 的核心是可追踪、可评测和可复现，不是 AI 目录占比。
- “商业分析都应直接进当前仓库”：只允许 ACL 匹配且可共享的版本进入。
- “先确定完整目录树，再把所有文件搬过去”：应先用 Top 3/Top 10 能力验证事实边界。
- “另建顶层 `framework/` 或 `core/` 才像框架项目”：当前共享 API 使用 `pkg/`；只有被证明为私有的具体包才使用 `internal/<package>`，避免重叠和空骨架。

### 延后

- 创建第二个配套仓库；
- 大规模移动 `automation/` 和 `pkg/`；
- 全仓能力垂直切片；
- 直接从文档生成完整业务实现。

## 11. 失败预演与纠偏

### 失败 1：Capability manifest 成为额外文书工作

信号：维护时间超过功能工作量 10%，或者字段长期为空。纠偏：删除可从源码/Schema 推导的字段，只保存稳定 ID、状态和引用；生成而不是手填。

### 失败 2：四个事实层仍重复描述同一能力

信号：同一行为变化需要人工修改三个以上正文。纠偏：保留 capability spec 作为行为事实源，其他位置改成引用或生成视图；CI 检查生成漂移。

### 失败 3：重构消耗功能交付却没有改善可验证性

信号：Week 6 仍没有一条真实端到端链路，或交付周期无 baseline。纠偏：暂停目录移动，只完成 Top 3 闭环；未服务能力交付的目录工作不进入下一阶段。

### 失败 4：`apps/` 变成新的杂物箱

信号：通用 OCR/截图/输入原语被复制进应用，或者 app 目录提交 Prompt 正文、样本、生产对话、订单、地址和运行截图。纠偏：`app-path-policy` 按 allowed/forbidden matrix 阻断；共享实现上提 `pkg/`/`internal/`，AI 正文上提 `ai/`，运行数据只进入 `.runtime/apps/<app-id>/`，测试内容只进入唯一 `testdata/samples/<sample-id>/` 且必须脱敏并有 provenance。

## 12. 与目录重构计划的关系

`docs/plans/2026-08-30-clawdesk-ai-native-repository-restructure-plan.md` 已降级为历史候选蓝图；现行目录与评分由事实驱动复审稿定义：

- 经用户审查通过后，才可把双机 manifest 作为下一阶段；当前仍不进入迁移；
- 治理骨架必须以 capability control plane 为中心，而不是一次性创建所有目标目录；
- 知识、AI、代码和生成视图的迁移只在 G1/G2 通过后逐批执行；
- 任何未来目录都是带创建 gate 的假设，不是必须完成的终态承诺。

## 13. 第一批解决方案（只做 Week 1–2）

1. 生成双机资产 manifest 和差异归类表。
2. 取得 build/test/smoke baseline。
3. 从现有能力和 `examples/app/*.js` 形成业务场景/app inventory。
4. 选定首个 app 样板与首批三个 capability 及 owner。
5. 定义 Validated Capability Lead Time 的起止事件与采集方式。
6. 核对 GitHub 主仓读者 ACL，确定商业资料和应用数据准入边界。
7. 输出 G0 决策记录；未通过 G0 不搬 app/代码目录。

## 14. ADR

- **Decision**：使用“应用装配面 + 能力控制面”驱动的分层单仓；目录重构作为下游、按证据发生。
- **Drivers**：需要唯一事实源；需要 Agent 可执行上下文；需要保持 Go/CLI/HTTP/MCP 稳定；双机资产尚未收敛。
- **Alternatives considered**：传统单仓清理、简单四层单仓、能力垂直切片、代码/知识双仓、多仓平台。
- **Why chosen**：它以最低迁移风险建立业务到证据的闭环，并保留未来拆仓能力。
- **Consequences**：需要维护轻量 manifest 和校验器；必须控制治理开销；前 6 周不会获得“全仓目录已经整齐”的视觉结果。
- **Follow-ups**：G0 选定场景与能力；G1 评估 manifest 成本；G2 证明端到端闭环；G4 决定拆仓或继续单仓。

## 15. 尚待业务确认但不阻塞 Stage 0 的事项

- 未来 12 周最重要的三个真实业务场景；当前 `inspect/find/act` 只是基于现有能力的默认技术候选。
- 商业北极星（收入、付费用户、任务成功率或自动化节省时间）需要真实业务数据后确定。
- 主仓实际读者和商业资料授权范围。
- 哪些 AI 动作应被定义为高风险；默认把发送消息、支付/下单、删除、权限变更和不可逆外部写入列为高风险。

## 16. 独立评审修订记录

- 将双机计数从静态目标改为执行当日实时采样，要求记录时间、HEAD、状态统计和 manifest hash。
- 为交付周期、manifest 维护时间、治理占比、traceability、roadmap 覆盖率和生成漂移补齐采集口径。
- 将 capability control plane 统一为 `capability.yaml + spec.md + acceptance.yaml`；聚合 catalog 由 validator 生成，禁止人工维护第二份事实源。
- 根据事实驱动复审，根 `main.go` 保留，`cmd` 只承接其他独立入口；`apps`、`internal` 均改为按真实资产 gate 创建，不再预设 `internal/core`。
- 根据第三轮反方审查删除预设 server/双重 app namespace，增加 generated app catalog、canonical workflow/sample、allowed/forbidden matrix、R0–R3 gate、secret/PII enforcement 与 ACL 拆分流程。
- 历史第四轮 95.8 依赖已被纠正的入口假设和未实施 namespace/机制，现已失效。现行三对象评分为当前 51、最小方案 73、长期候选 84。
