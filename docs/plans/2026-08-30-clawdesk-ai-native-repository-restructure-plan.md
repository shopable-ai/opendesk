# ClawDesk AI-native 单仓目录重构计划

- 状态：Superseded blueprint / 不再是实施基线；只保留历史迁移思路
- 日期：2026-08-30
- 范围：仓库结构、知识资产治理、AI 资产治理、文档驱动生成链；本计划不改变产品行为
- 战略上游：`docs/plans/2026-08-30-clawdesk-ai-native-goals-and-solution-strategy.md`
- 当前策略：先用能力控制面验证事实边界，再按证据调整单仓目录；达到拆分条件后再考虑多仓
- 现行架构基线：`docs/plans/2026-08-30-clawdesk-fact-driven-architecture-review.md`

> 本文件中的完整目录蓝图和历史评分已被事实驱动复审替代，不得据此创建目录或迁移资产。根 `main.go` 继续保留；现阶段不创建 `cmd/clawdesk/`。若未来入口模型变化，必须重新立 ADR，而不是恢复本文件的旧假设。

## 1. 需求摘要

ClawDesk 已经从纯桌面自动化软件演进为“可复用自动化框架 + AI 能力平台 + 业务桌面应用”的复合项目。现有能力包括 JavaScript 运行时、HTTP、MCP、OCR/UI 检测，以及结构化运行工件（`docs/PROJECT_CAPABILITY_BRIEF.md:5-12,26-49,67-89`）；同时，`examples/app/qianniu.js`、`examples/app/pinduoduo.js` 已包含千牛/拼多多窗口语义、自动回复、发货等业务流程，不再只是教学示例。目录结构尚未给这些应用资产正式归属，新增的 Prompt、Schema、回放、生成视图、研究资料、阶段计划和运行产物也缺少统一边界。

本次重构需要同时满足：

1. 保留 Go 工程的常规结构和现有构建路径，不因追求“AI-native”而制造新的抽象层。
2. 把商业分析、产品方向、路线图和开发计划作为版本化知识资产管理。
3. 让需求、规格、Prompt、Schema、执行器、评测、运行证据和用户文档之间可追踪。
4. 明确手写源、生成源、生成视图、运行输出、本地环境和历史资料的生命周期。
5. 当前采用单仓；目录边界必须允许未来低成本拆成代码仓、知识/AI 仓和大资产仓。
6. 先锁定现有行为和两台机器上的资产，再做迁移；不能把目录搬迁与功能重写混在同一批次。
7. 正式区分业务应用与通用框架：`apps/` 只有在 app gate 通过后才接住应用装配；`cmd/` 保留其他独立 Go 入口；`pkg/` 与未来 `internal/` 必须逐包审计，不预设 `internal/core/`。

## 2. 现状证据与判断

### 2.1 仓库已经具备 AI-first 雏形

- Prompt 已明确要求结构化输出，并以 `schema + gate + evidence + replay` 共同约束准确性（`prompts/README.md:5-9`）。
- Prompt 已经映射到 detect/infer/verify/replay 等运行工件（`prompts/README.md:46-58`）。
- `schemas/semantic-model.schema.json:1-15` 已提供版本化、机器可验证的语义模型契约。
- `pkg/visionrun` 已按 run-id 创建结构化执行包，并支持 preflight 阻断（`pkg/README.md:92-113`）。
- 当前更高层视觉恢复链仍不完全稳定，不能在目录迁移时假定所有 AI 链已经成熟（`docs/PROJECT_CAPABILITY_BRIEF.md:122-167`）。

### 2.2 现有布局治理只覆盖“文件生命周期”，尚未覆盖知识链

现有计划已经正确区分 source、reusable asset、runtime output、local environment 和 historical material（`docs/maintenance/repo-layout-refactor-plan.md:70-115`），并提出统一 docs/test/runtime 目录（同文件 `:117-229`）。本计划不推翻它，而是在其上增加：

- 商业与产品知识的正式位置；
- 可执行规格与能力追踪；
- Prompt/Schema/Policy/Eval/Workflow 的 AI 资产边界；
- 文档、代码视图和生成代码的单向生成规则；
- 单仓到多仓的拆分触发条件。

### 2.3 两台机器不能直接做批量搬迁

2026-08-30 只读盘点结果：

| 项目 | 本机 | `mac4g` |
|---|---|---|
| 路径 | `/Users/a0000/Documents/workspace/clawdesk` | `/Users/mac/Documents/workspace/clawdesk` |
| 分支 | `master` | `master` |
| HEAD | `23b196ec709df8fc04f305809b895e570985f6f0` | 同左 |
| 工作区状态 | 初次盘点发现大量未提交/未跟踪资产，数量会随工作继续变化 | 同左；不得沿用初次计数作为执行输入 |
| 特殊情况 | `temp/WeChatWeb/.git` 嵌套仓库 | 无该嵌套仓库 |

两端已提交基线相同，但未提交/未跟踪资产不同。初次盘点数字只是发现证据，不是执行基线；每次执行 Stage 0 都必须实时记录 `sampled_at`、host、repo path、branch、HEAD、porcelain count、untracked count 和 asset manifest SHA-256。迁移前必须逐项确定权威来源、去向和保留策略，否则会在同步时静默丢失资产。

### 2.4 业务语义已经存在，但正式业务应用尚未验证

- `examples/app/qianniu.js` 已编码千牛窗口识别、订单状态判断、接待中心定位和发货动作；这是 app-specific workflow/guard，不是通用桌面原语。
- `examples/app/pinduoduo.js` 与 `examples/mac/wechat_steps/` 也包含平台语义，证明后续还会出现更多应用装配。
- `examples/` 的长期边界仍应是教学、最小 smoke 和可抛弃演示；但现有脚本在 owner、生产状态、风险和回归证据确认前只能作为 app candidate 原地冻结，不能整批迁入 `apps/`。
- 自动回复和发货的风险不同。面向客户的外部写入、订单/地址/电话等数据、生产日志和浏览器配置不得因为迁入 `apps/` 就默认可提交。

## 3. 目录设计原则

1. **Why / What / Contract / How / Evidence 分层**：商业与产品回答 why/what，规格定义可验收 contract，AI 资产定义模型行为，代码负责实现，运行工件提供 evidence。
2. **人类与 Agent 读取同一事实源**：每项能力有稳定 ID 和追踪清单，不依赖 Agent 猜文件路径。
3. **生成链单向**：规范可以生成代码骨架、代码视图和文档；生成物不得反向成为人工编辑的事实源。
4. **Go 结构服从当前契约**：主产品入口保留根 `main.go`，其他独立程序入口放 `cmd/`；只有具体包被证明为仓内私有时才进入 `internal/`，当前 `pkg/` 不批量改名。
5. **按生命周期管理文件**：高频运行输出不进入源码树；可复现、受控的 golden/fixture 才版本化。
6. **目录名必须表达职责**：不创建泛化的 `misc/`、`temp2/`、`new/` 或包罗万象的 `ai/code/`。
7. **应用装配与框架原语分开**：`apps/` 定义“千牛等业务如何组合能力”，通用截图、OCR、输入、执行引擎和证据框架不得复制进应用目录。
8. **不创建顶层 `framework/` 或 `core/`**：ClawDesk 本身就是框架仓；公共/共享 API 继续用 `pkg/`，未来私有实现按已证明的包进入 `internal/<package>`，不预建 `internal/core/*` 骨架。

## 4. 方案比较与决策

### 方案 A：传统代码仓 + 一个大 `docs/`

优点是迁移成本最低；缺点是商业、规格、AI 契约和工程文档继续混杂，Agent 很难判断权威级别。不能满足文档驱动和可追踪要求。

### 方案 B：按能力垂直切片，每个能力目录内同时放代码、Prompt、文档和测试

优点是能力内聚；缺点是破坏 Go 包惯例，跨能力的 Prompt、Schema、Policy 和基础运行时容易复制，重构范围过大。

### 方案 C：混合式 AI-native 单仓（长期候选，非当前实施基线）

代码保留现有契约；`apps/`、`product/`、`specs/`、`ai/` 只有在 canonical 复审稿规定的创建 gate 通过后才出现；通过稳定引用串联，而不是先用物理目录假设事实已经成立。

选择原因：它最适合当前“代码已存在、AI 资产快速增长、知识治理刚起步、两台工作区尚未收敛”的状态，同时为未来拆仓保留边界。

## 5. 历史候选目录蓝图（非 authoritative）

> 下树仅保存旧方案语境，不能作为创建清单。最小树、长期 gated 树与目录契约以现行架构基线为准。

```text
clawdesk/
├── README.md
├── AGENTS.md                         # Agent 工作边界与仓库读取顺序
├── main.go                           # 主程序稳定入口，继续保留
├── cmd/
│   ├── clawdesk-mcp/
│   ├── macos-permission-bootstrap/
│   ├── semantic-maintenance/
│   ├── visionrun/
│   ├── visualize/
│   └── annotate/
├── apps/                              # 业务应用装配；不是 Go main 入口
│   ├── README.md
│   ├── catalog.generated.yaml         # 扫描 app.yaml 生成，禁止手改
│   └── qianniu/                       # 示例：淘宝/千牛商家桌面应用
│       ├── README.md
│       ├── app.yaml                   # owner、风险、capability/AI/test 引用
│       ├── prd/                       # 仅该 app 的用户与业务需求
│       ├── workflows/                 # auto-reply、fulfillment 等业务编排
│       ├── guards/                    # app-specific 高风险动作规则
│       ├── semantics/                 # 选择器、窗口语义、声明式映射
│       ├── configs/                   # 无密钥的版本化默认配置
│       ├── ai-overlays/               # 仅 app 差异；共享资产仍在顶层 ai/
│       └── docs/                      # app runbook 与操作说明
├── automation/                       # 当前 major version 的稳定公共 JS host API
├── internal/                         # 不承诺仓外复用的 Go 实现
│   ├── core/                          # app-agnostic 私有核心
│   │   ├── execution/
│   │   ├── session/
│   │   ├── queue/
│   │   ├── security/
│   │   └── observability/
│   ├── agent/
│   ├── vision/
│   ├── platform/
│   └── adapters/
│       ├── app/                       # 唯一的 app-specific Go glue 位置
│       └── provider/                  # 外部 provider 协议适配
├── pkg/                              # 明确承诺复用/稳定 API 的 Go 包
├── product/                          # Why / What
│   ├── README.md
│   ├── catalog.yaml                  # active 产品/商业文档的权威清单
│   ├── vision/
│   ├── business/
│   │   ├── market/
│   │   ├── model/
│   │   └── go-to-market/
│   ├── roadmap/
│   ├── requirements/                 # PRD
│   └── metrics/
├── specs/                            # 可执行的 What / Contract
│   ├── README.md
│   ├── capabilities/
│   │   ├── catalog.generated.yaml    # 由 capability.yaml 生成，禁止手改
│   │   └── <capability-id>/
│   │       ├── capability.yaml       # 唯一手写索引与引用
│   │       ├── spec.md               # 唯一行为正文
│   │       ├── acceptance.yaml       # 可机检验收断言
│   │       └── contracts/
│   └── decisions/                    # 跨实现的产品/规格决策
├── ai/                               # 声明式 AI 资产，不放普通业务代码
│   ├── README.md
│   ├── registry.yaml
│   ├── prompts/
│   ├── workflows/
│   ├── policies/
│   └── evals/
│       ├── cases/
│       ├── datasets/
│       └── rubrics/
├── docs/                             # How / 使用与维护知识
│   ├── user/
│   ├── developer/
│   ├── architecture/
│   │   └── decisions/                # ADR
│   ├── api/
│   ├── runbooks/
│   ├── research/
│   ├── plans/
│   │   ├── active/
│   │   └── completed/
│   ├── catalog.yaml                  # active 文档/计划的权威清单
│   └── generated/
│       ├── code-views/
│       └── api/
├── tools/
│   ├── generators/
│   ├── linters/
│   └── migrations/
├── scripts/                          # 人类/CI 的薄入口，不承载核心逻辑
├── tests/
│   ├── apps/                          # 按 app-id 组织跨层测试
│   ├── integration/
│   └── e2e/
├── testdata/
│   └── samples/                       # 所有版本化 fixture/golden/replay 的唯一内容源
│       └── <sample-id>/
│           ├── sample.yaml            # provenance、许可、脱敏、app/capability tags
│           └── ...                    # input/expected；一个 ID 只允许一个目录
├── examples/
├── config/
│   └── governance/                   # 状态枚举、目录白名单、元数据 Schema
├── third_party/
├── .archive/                         # 只读历史资料，不参与当前文档导航
├── .runtime/                         # 忽略：运行日志、截图、临时生成物
├── .dev/                             # 忽略：本机工具、venv、浏览器状态
└── dist/                             # 忽略：构建/发布产物
```

### 5.1 `apps/`、`cmd/`、`pkg/`、`internal/` 的唯一边界

| 目录 | 只放什么 | 明确不放什么 |
|---|---|---|
| `cmd/` | main、参数解析、依赖装配和进程启动 | 业务流程、千牛语义、Prompt 正文 |
| `apps/<app-id>/` | app manifest、PRD、业务 Workflow、业务 Guard、声明式 semantics、无密钥配置、app 文档 | Go 源码；通用 OCR/截图/输入原语；生产数据；共享 AI 正文/样本 |
| `internal/<package>/` | 仅在具体包完成仓内/仓外消费者、兼容承诺与测试审计后，承接该包已证明的仓内私有实现 | 对仓外承诺兼容的 API；空 `core/platform/adapters` 骨架；仅因未来推演产生的分层 |
| `pkg/` | 当前共享 Go API；只有具体包通过 internal gate 后才逐包迁出 | app workflow、运行输出；未经审计不得因“看起来私有”而批量迁移 |
| `automation/` | 当前 major version 的稳定公共 JS host API；路径和 API 受兼容承诺保护 | 新增 app-specific 长期业务脚本；私有平台实现 |
| `examples/` | 教学示例、最小 smoke、演示片段 | 生产 Recipe、长期维护的 app workflow |

每个 `apps/<app-id>/app.yaml` 至少引用 `app_id`、owner、业务假设、capability IDs、共享 AI asset IDs、workflow、risk/data classification、test/eval IDs、evidence policy 和可选 executable。它只做装配索引，不复制 capability 行为正文。若某应用需要独立发布二进制，才新增 `cmd/<binary>/`；否则不得为目录对称性创建空入口。

应用测试、样本和 Eval 使用一个 canonical 位置：跨层测试代码放 `tests/apps/<app-id>/`；所有版本化 fixture/golden/replay 内容只允许位于 `testdata/samples/<sample-id>/`；`ai/evals/` 只放 dataset manifest、label、rubric 和 sample ID 引用，不复制输入文件。`apps/` 与测试同样只引用 sample ID。validator 必须阻断重复 sample ID、相同内容 hash 的未声明副本、悬空引用和 eval 内嵌原样本。

### 5.2 `apps/` 的允许/禁止/晋升矩阵

| 子目录 | Canonical 形态 | 允许 | 禁止 |
|---|---|---|---|
| 根 | `app.yaml` | ID、owner、风险/数据分类及各层引用 | 行为正文、密钥、运行输出 |
| `prd/` | Markdown | 仅该 app 的用户、场景、业务规则 | 共享 capability 契约、平台 roadmap |
| `workflows/<workflow-id>/` | 必需 `workflow.yaml`；可选且唯一的 `run.js` | 业务步骤图、executor/capability/policy/sample 引用；app-specific JS 实现 | Prompt 正文、Go 源码、fixture、多个并行实现 |
| `guards/` | `*.policy.yaml` | app-specific 风险条件和审批级别 | 通用 policy 复制、可执行脚本 |
| `semantics/` | `*.yaml|*.json` | 窗口身份、选择器、词汇和声明式映射 | Go/JS 执行逻辑 |
| `configs/` | `*.example.yaml|*.json` | 无密钥默认值 | `.env*`、token、账号/profile |
| `ai-overlays/` | `*.patch.yaml|*.patch.json` | 对顶层 AI asset 的 schema-validated 参数差异 | `.md/.txt` Prompt 正文、脚本、dataset |
| `docs/` | Markdown | app runbook 与非契约解释 | 重新定义 workflow/capability |

`workflow.yaml` 是 app 业务顺序和引用的唯一事实源；`run.js` 只实现该 manifest，不再以注释或 README 维护另一份流程。顶层 `ai/workflows/` 只保存可跨 app 复用的模型编排，不能保存千牛发货等业务步骤。任何资产被第二个 app 复用时必须晋升：行为契约进入 `specs/`，AI 资产进入 `ai/`，Go/JS 通用实现进入 `pkg/`、`internal/` 或 `automation/`，样本内容进入 `testdata/samples/`；原 app 仅保留稳定 ID 引用。

`config/governance/app-path-policy.yaml` 将上表转成 allowed glob、forbidden glob、extension、size 和 promotion 检查；CI 对新增违规 blocking，存量只允许在有 owner/expiry 的 allowlist 中暂存。

### 5.3 四类计划的固定位置

| 内容 | 位置 | 生命周期 |
|---|---|---|
| 商业分析、商业模式、市场/竞品、GTM | `product/business/` | 只存满足主仓 ACL 的版本；其余仅存外部文档 ID/链接 |
| 产品路线图、PRD、成功指标 | `product/roadmap/`、`product/requirements/`、`product/metrics/` | 产品事实源 |
| 工程开发/迁移计划 | `docs/plans/active/` | 完成后移入 `completed/`，保留结果链接 |
| 架构决策 | `docs/architecture/decisions/` | 不覆盖旧记录，用 supersedes 关联 |

### 5.4 生成物规则

| 生成物 | 位置 | 是否提交 |
|---|---|---|
| 构建必需的生成源码 | 使用方附近的 `generated/` 子目录 | 提交；文件头含 generator、source、hash、DO NOT EDIT |
| 代码视图/API 文档 | `docs/generated/` | 只有供人/Agent 浏览且 CI 可复现时提交 |
| AI/应用运行结果、截图、日志 | `.runtime/apps/<app-id>/runs/<run-id>/` | 不提交 |
| Fixture/Golden/Replay/Eval 输入 | 仅 `testdata/samples/<sample-id>/` | 评审后提交；`sample.yaml` 必须记录许可、provenance、脱敏审核和内容 hash |
| 发布二进制 | `dist/` | 不提交，由 release 流水线产出 |

### 5.5 商业资料与应用数据准入边界

目录分类不能代替访问控制。商业资料按以下硬规则处理：

- `shareable-in-repo`：允许当前主仓全部读者访问的市场研究、公开竞品分析、产品假设、脱敏指标和决策摘要，可以进入 `product/business/`。
- `private-outside-repo`：客户名单/合同、未脱敏收入成本、凭证、个人数据、受 NDA 约束材料、董事会/融资资料、仅少数人可见的定价与谈判信息，不进入主仓；主仓只保存稳定文档 ID、owner、访问方式和可公开摘要。
- 若主仓 ACL 已严格等于商业资料授权范围，可通过单独 ADR 将特定 `confidential` 文档纳入；`restricted` 永远不得仅靠 Markdown 元数据保护。
- `classification` 是审计字段，不是安全机制；ACL 不匹配属于 Phase 8 的硬拆仓条件。
- 密钥只进入 secrets manager 或被忽略的 `.env.local`；CI 对变更执行 blocking secret scan，pre-commit 仅作快速反馈。泄漏时必须立即冻结凭证、通知 security owner、轮换/吊销、评估历史清理并留下 incident ID；不得只删除当前文件。
- 客户对话、真实订单号、姓名、地址、电话、生产截图/OCR、回放/CSV、浏览器 profile 和本地缓存不得提交。可入仓 sample 必须使用合成内容或不可逆脱敏：姓名/账号用稳定假名，订单号用非生产格式，电话仅保留虚构测试号，地址全部合成，对话重写，截图不得来自生产账号；`sample.yaml` 记录 `source_type,license,sanitization_method,sanitized_by,reviewed_by,reviewed_at,content_sha256`。缺字段、PII scanner 命中或人工复核未通过时禁止晋升。
- 风险级别固定为：R0 只读；R1 生成草稿不发送；R2 发送客户消息；R3 发货/订单状态等不可逆写入。默认 deny。Workflow owner 定义 policy，security owner 批准 policy，指定业务 operator 批准执行；evidence 记录 approver、时间、输入 hash、policy/version 和结果。
- 首阶段自动回复默认停在 R1，R2 每次人工确认；发货为 R3，每个订单逐单人工确认，必须先 dry-run、二次读取订单/商品/状态、使用幂等键并在动作后验证。批量放行禁止，除非独立 ADR、红队/Eval 和回滚/补偿方案通过评审。

### 5.6 可机检的权威清单与枚举

- `config/governance/enums.yaml` 定义唯一枚举。文档状态：`draft|active|completed|deprecated|archived`；能力交付状态：`proposed|accepted|implementing|verified|deprecated`；能力成熟度：`experimental|stable`；分类：`public|internal|confidential|restricted`。
- validator 扫描有效 `specs/capabilities/*/capability.yaml` 得到 capability 分母，并生成 `catalog.generated.yaml`；生成 catalog 不是第二份人工事实源。
- app validator 扫描全部 `apps/*/app.yaml` 得到 app 分母，并生成 `apps/catalog.generated.yaml`；它必须校验 workflow canonical 形态、目录允许矩阵、app/capability/AI/policy/test/eval/sample 双向引用与风险等级，任何手写 catalog 或漏登 app 都失败。
- `product/catalog.yaml` 与 `docs/catalog.yaml` 是 active 商业/产品/工程文档的分母；受治理目录下除 `README.md`、`generated/`、`.archive/` 外的 Markdown 必须入表，否则 CI 失败。
- `config/governance/path-policy.yaml` 定义顶层白名单、忽略区、生成区和禁止区；检查器不得在代码里复制另一套枚举。

## 6. 文档驱动与 AI-native 闭环

每项能力使用稳定 `capability-id`，例如 `desktop.inspect`、`desktop.act`、`vision.detect-ui`。`specs/capabilities/<id>/capability.yaml` 使用战略计划定义的 schema version 1，至少记录：

```yaml
schema_version: 1
id: vision.detect-ui
title: Detect UI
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

建议的数据流为：

```text
product requirement
  -> app manifest/workflow
  -> capability spec + acceptance
  -> schema/policy/prompt/workflow
  -> implementation + tests
  -> eval/replay evidence
  -> generated code view/API reference
  -> user/developer documentation
```

关键规则：

- `product/` 和 `specs/` 是人工维护的事实源。
- `apps/` 是业务应用装配事实源：引用能力和共享 AI 资产，但不重写能力契约。
- `ai/registry.yaml` 只做索引，不复制正文。
- 生成器首先生成“视图和校验报告”，第二阶段才考虑生成代码；未经测试保护，不让 LLM 直接覆盖手写源码。
- 所有 AI 资产必须有版本、输入/输出契约、失败策略、评测用例和责任人。
- 高风险动作继续使用独立 policy/gate；这与现有 `send_message` 安全约束保持一致（`prompts/README.md:8-9`）。

## 7. 分阶段执行计划

### Phase 0：冻结行为并收敛双机资产（1–3 天）

目标：建立不丢文件的迁移基线；不搬目录。

任务：

1. 在本机和 `mac4g` 导出 `git status --porcelain=v2`、未跟踪文件清单和 SHA-256 manifest。
2. 对执行当日实时 manifest 中的全部差异逐项标注：`canonical`、`duplicate`、`runtime`、`experiment`、`archive`、`private/do-not-commit`。
3. 单独处理 `temp/WeChatWeb/.git`：记录所属仓库、remote、HEAD 和保留策略，不删除、不扁平化。
4. 确定一个迁移权威工作区；另一个只用于验证和之后的同步。
5. 运行并记录当前回归：`go test ./...`、可构建命令、关键 macOS smoke；已知失败单独形成 baseline，不在本阶段修复。

双机最小验证矩阵按各自主机 manifest 中实际存在的入口生成，不再假定两侧 `cmd/` 相同。主产品使用 `go build -o <temporary-path> .`，避免在仓库根生成未跟踪二进制；其他入口逐项指定 `-o`。其余矩阵包括 `go test ./...` baseline、CLI flag、HTTP route、MCP tool list、JS host API contract、一个 R0 inspect smoke 和一个 R1 draft dry-run。每格记录 `pass|fail|skipped`、原因、命令/环境和 evidence ID。

验收：

- 执行当日两台机器 manifest 中 100% 的工作区资产有归类和去向；无“待猜测”条目。
- 两台机器的已提交 HEAD、基线测试结果和资产 manifest 都被记录。
- 任一后续移动都能从 manifest 还原来源。

### Phase 1：建立治理骨架（2–4 天）

目标：先定义“新文件放哪里”，再迁移旧文件。

任务：

1. 仅为已确认存在真实资产与 owner 的 namespace 准备索引；未被当前资产支撑的目录不预建空骨架。
2. 创建仓库布局规范、文件生命周期规范、文档元数据规范和 ADR。
3. 扩展 `scripts/audit_repo_layout.sh`；当前脚本只审计噪声目录、根 Markdown 和命名重复（`scripts/audit_repo_layout.sh:37-112`），后续增加顶层白名单、禁止区和索引完整性检查。
4. 只有对应 namespace 的真实资产、owner 与 validator 消费者同时存在时，才在同批创建治理配置、catalog 或 Schema；不得先建 `config/governance/`、`product/catalog.yaml`、app/capability 空骨架。
5. 给文档模板增加 `status`、`owner`、`last_reviewed`、`classification`、`supersedes`。
6. 在根 `README.md` 增加最短导航；当前 README 主要是命令清单和运行说明（`README.md:1-67`），不能承担整个知识架构。

验收：

- 新文件可通过一张 “Where does this file go?” 决策表确定唯一位置。
- 顶层目录白名单可由 CI 检查，未知顶层目录使检查失败。
- 受治理文档和 capability 的状态只能使用 `config/governance/enums.yaml` 中的枚举，catalog 与实际文件双向一致。
- 商业文档必须通过 `shareable-in-repo` 准入；ACL 不匹配的内容不得因单仓策略默认暴露。
- app validator 能阻止 app 重复定义 capability、引用不存在的 AI/test/eval/sample 资产、违反 allowed/forbidden matrix、保存 Prompt/样本副本或声明越权数据路径。
- blocking secret scan、sample PII/provenance 校验与 R0–R3 风险枚举有明确 owner、失败输出和 incident/allowlist 规则。

### Phase 2：迁移商业、产品和工程知识（3–6 天）

目标：先整理高价值文本资产，建立项目事实源。

前置：`product/` 的 ACL、owner 与独立事实源 gate 已通过；否则产品/商业内容继续留在 `docs/` 或仓外受控系统，本阶段不创建 `product/`。

任务：

1. 把商业分析、产品定位、市场/竞品、商业模式迁入 `product/business/`，拆分事实、假设和待验证结论。
2. 把路线图和 PRD 迁入 `product/roadmap/`、`product/requirements/`；把实现计划迁入 `docs/plans/active/`。
3. 统一 `docs-api/`、`docs-api-user/`、`docs-user-api/` 前先检查 Editme/生成依赖；现有计划已明确这一约束（`docs/maintenance/repo-layout-refactor-plan.md:197-215`）。
4. 把阶段总结、过期交接 Prompt、一次性报告移入 `.archive/`，每份保留原路径映射；不再创建第二个 `archive/`。
5. 生成产品/文档索引和断链报告。

验收：

- 所有 active 商业、产品、工程计划都能从各层 README 索引到。
- 根目录不再出现新的阶段总结或临时分析 Markdown。
- 文档链接检查通过；外部文档生成链没有因路径迁移失效。

### Phase 3：建立 AI 资产注册与能力追踪（5–8 天）

目标：把现有 AI-first 资产升级为可测试、可追踪的 AI-native 资产。

前置：至少一个真实 capability 与 AI asset 已满足稳定 ID、owner、contract、Eval 和 sample 引用 gate；否则只在现有 `prompts/`、`schemas/`、测试和文档路径中建立 inventory，不创建 `ai/` 或 `specs/` 空骨架。

任务：

1. 将现有 `prompts/`、`schemas/` 按能力 ID 建立索引，第一批不强制搬文件，先用 registry 消除隐式关系。
2. 为核心链 `inspect -> find -> act`、视觉 detect/infer/verify/replay 建 capability manifest。
3. 建 `ai/policies/` 和 `ai/evals/`；将高风险动作 gate、失败分类、红队用例纳入评测。
4. 编写校验器：registry 引用的 spec/schema/prompt/executor/eval/docs 必须存在且版本兼容。
5. 把可复用 sample 与运行日志分开；运行日志留 `.runtime/`，唯一受控内容源进入 `testdata/samples/<sample-id>/`，`ai/evals/` 只保存 manifest/label/rubric 和 sample ID 引用。

验收：

- 每个标记为 `stable` 的 capability 都有 spec、acceptance、contract、executor、test/eval 和 docs。
- registry 无悬空引用；Schema 校验和 eval 最小集在 CI 通过。
- Prompt 变更必须同时给出适用 eval 结果，不允许只凭文本评审升级为 stable。

### Phase 4：业务应用正式归位（4–8 天）

目标：先建立 app 边界，再迁移现有千牛/拼多多/微信业务脚本；不改业务行为。

前置：某个 workflow 已确认 owner、生产状态、风险、消费者、回归与 evidence policy。未通过时，本阶段只做原地分类，不创建 `apps/<app-id>/`。

任务：

1. 以 `apps/qianniu/` 为首个样板，创建 `app.yaml`，把“自动回复”和“发货”登记为独立 workflow/risk domain。
2. 将 `examples/app/*.js` 逐个分类为 `teaching-example`、`app-recipe` 或 `archive`；只有已锁回归的 `app-recipe` 才迁为 `workflows/<workflow-id>/workflow.yaml` + 可选唯一 `run.js`，禁止 `.js/.md/.yaml` 并行定义业务顺序。
3. 把 app-specific 窗口语义、选择器和 Guard 与通用截图/OCR/输入原语拆开；通过 app gate 后，声明式语义可进 `apps/<id>/semantics/`。Go glue 继续留在当前已证明的 `pkg/` / `automation/` 边界，只有具体包另行通过 internal gate 才逐包迁入 `internal/<package>/`。
4. 为每个迁移 workflow 建入口快照、canonical 脱敏 sample ID、dry-run 和 R0–R3 gate；生产账号数据不进入 Git。
5. `examples/` 改为引用正式 app recipe 的最小教学示例，不再承载生产业务主版本。

验收：

- `apps/qianniu/app.yaml` 可从业务假设追踪到 capability、AI 资产、测试/Eval、evidence policy 和文档，无重复行为正文。
- 自动回复与发货权限隔离；首阶段自动回复停在 R1、发货为 R3 逐单人工确认，gate 未满足时不能产生外部写入。
- 原路径迁移映射完整，已有测试与 smoke 不退化，通用框架不依赖 `apps/` 中的业务规则。

### Phase 5：非行为代码边界重排（1–2 周）

目标：在回归保护下整理 Go 程序入口和内部/公共 API。

任务：

1. 保留根 `main.go`，只拆职责，不迁入口；若未来出现独立发布模型，再另立 ADR 评估是否需要 `cmd/<binary>/`。
2. `annotate`、`visualize`、`semantic-maintenance`、permission bootstrap 继续作为独立 `cmd/*` 入口，是否收束为工具目录取决于后续 owner 与发布语义，不预建 `cmd/tools/`。
3. 逐包判断当前 `pkg/`：先记录仓内/仓外消费者、兼容承诺、API 稳定性与测试；只有某个包明确通过 internal gate 时才迁入 `internal/<package>/`。未知状态继续留 `pkg/`，不预建 `internal/core/`、`internal/platform/` 或 `internal/adapters/`。
4. 保持 CLI/HTTP/MCP 外部契约与 macOS bundle identity 稳定，避免目录移动引起权限绑定漂移。
5. 每次只迁一个子树，并在同一提交更新 imports、脚本和文档路径。

迁移矩阵：

| 子树 | 本轮决策 | 进入迁移批次的前置条件 | 阻断验收 |
|---|---|---|---|
| 根 `main.go` | 继续保留根入口；不以目录美化为理由迁到 `cmd/clawdesk/` | CLI/HTTP/vision flags 与启动模式有回归测试 | `go build -o <temporary-or-dist-path> .`、flag snapshot、HTTP route、关键 CLI smoke 均与 baseline 一致 |
| `automation/` | **当前 major version 保留顶层公共 JS API**；实现拆分必须逐包通过 internal gate，且不改变 JS contract | 仅当仓外消费者为 0，或新 major release 有迁移说明与兼容 shim，才允许另立 ADR 移动 | 消费者清单、JS API contract 和兼容测试缺一即禁止移动 |
| `cmd/*` | 产品二进制保留一级目录；维护工具先按独立命令处理 | 每个命令的用途、owner、构建命令已登记 | 逐命令 build/test 通过；一次只迁一个命令；无默认 `cmd/tools/` |
| `pkg/*` | 按包判断：稳定仓外 API 留 `pkg/`，私有实现才进 `internal/` | 仓外/仓内消费者、API 稳定性和测试覆盖已记录 | 一次只迁一个包；消费者编译与包测试通过 |
| `examples/` | 用户可运行示例保留；一次性 probe 后续移出 | README/docs 引用图和可运行清单已建立 | 用户示例 smoke 与链接检查通过 |
| `test/`、`tests/`、`fixtures/`、`replays/` | 不在 Phase 5 搬；留给 Phase 7 | 测试类型、sample ID 和数据生命周期已分类 | 不得在代码入口批次顺手迁移 |

每个迁移批次在 manifest 中只能声明一个 `source_subtree`。若 diff 同时移动两个矩阵行的源目录，CI/评审直接阻断并拆分提交。

验收：

- `go test ./...` 不比 Phase 0 baseline 多出失败。
- 主产品使用 `go build -o <temporary-or-dist-path> .`；附加入口只按执行机 manifest 中实际存在的 `cmd/<binary>` 逐一执行 `go build -o <temporary-path> ./cmd/<binary>`。不得在两台机器入口集合尚未收敛时套用同一静态命令清单。
- 关键 CLI 参数、HTTP route、MCP tool 清单与迁移前一致。
- `mac4g` 上稳定二进制和至少一条无破坏 smoke 通过。

### Phase 6：文档驱动生成与代码视图（5–10 天）

目标：形成可重放的 spec-to-view 流水线，先生成视图，再谨慎生成代码。

前置：真实 generator/validator 已出现复用与测试需求并通过 `tools/` 创建 gate；否则继续使用现有 `scripts/`，不创建 `tools/generators/` 空骨架。

任务：

1. 在 `tools/generators/` 建统一生成入口和 manifest，输入只允许来自已版本化 spec/schema/源码。
2. 首批生成：能力矩阵、依赖图、CLI/HTTP/MCP 接口参考、Prompt-to-Schema-to-Executor 追踪图。
3. 输出到 `docs/generated/`，文件头记录 generator 版本、输入 hash、生成时间策略和 `DO NOT EDIT`。
4. CI 执行重新生成并检查 `git diff --exit-code`，杜绝视图漂移。
5. 只有当模板稳定、测试可自动生成且人工扩展点明确时，才试点生成 Go/JS 骨架；不得覆盖手写业务逻辑。

验收：

- 在本机与 `mac4g` 使用相同输入可得到字节稳定或语义稳定的输出。
- 删除 `docs/generated/` 后可以一条命令完整重建。
- 任一生成视图都能追溯到输入文件和版本。

### Phase 7：产物、测试和根目录收口（3–6 天）

目标：完成现有文件生命周期计划并把规则固化到 CI。

任务：

1. 按现有计划迁移 `temp/`、高频 artifacts 和本地环境到 `.runtime/`、`.dev/`（`docs/maintenance/repo-layout-refactor-plan.md:132-181`）。
2. Go 单元测试继续靠近包；integration/e2e 统一到 `tests/`；所有版本化固定内容统一为 `testdata/samples/<sample-id>/`，迁移时按 content hash 查重。
3. 更新 `.gitignore`；当前已忽略 `.runtime/`、`dist/` 和本地 Agent 工具状态（`.gitignore:7-18`），补齐新的本地/生成策略。
4. CI 增加 layout、links、registry、schema、app/capability/ref graph、sample ID/hash uniqueness、PII/provenance、secret scan、generate-drift、unit、integration 分层任务。

验收：

- 仓库根目录只保留白名单入口和配置。
- `.runtime/`、`.dev/` 不含唯一副本的手写源文件。
- 目录审计、链接、registry、schema、生成漂移和代码回归均通过。
- `apps/` 不含 Go、Prompt 正文、样本、密钥或生产数据；app/test/eval 对 canonical sample 的引用一致。

### Phase 8：评估拆仓，不默认拆仓（每个里程碑复审）

出现下列任一硬条件时立即评估拆仓：

- 商业资料需要与代码贡献者不同的访问控制；
- 第三方数据许可禁止随主代码仓分发；
- 代码和知识/AI 资产需要独立发布、版本或合规审计。

发现 ACL 不匹配时不是“等下个里程碑”：repository owner 立即冻结新增敏感提交，security owner 在 1 个工作日内确认影响面和临时外部存储，product owner 决定保留的脱敏摘要；三者共同在 2 个工作日内批准拆分记录。最小切分边界优先为商业私密材料和受限 dataset，主仓只保留稳定 ID/owner/脱敏摘要；密钥按泄漏流程轮换。历史清理涉及共享 Git 历史时另行取得破坏性操作授权。

出现下列软条件中的至少两个时评估拆仓：

- 大型 eval/golden 资产让常规 clone/CI 明显变慢；
- 至少两个长期团队拥有独立发布节奏和 CODEOWNERS；
- AI 资产需要服务多个不依赖 ClawDesk 的产品；
- 文档站/知识库有独立部署和变更审批流程。

未来推荐映射，而不是现在创建：

- `clawdesk-core`：`cmd/`、`internal/`、`pkg/`、工程测试；
- `clawdesk-knowledge`：`product/`、`specs/`、`ai/`、`docs/`；
- 对象存储或 `clawdesk-eval-assets`：大型、许可清晰的 datasets/golden/replays。

拆仓后使用版本化 manifest/发布包关联，禁止依赖相邻目录或机器绝对路径。

## 8. 迁移批次与提交策略

每个批次只包含一种意图：

1. regression baseline；
2. governance skeleton；
3. business/product docs；
4. engineering docs；
5. AI registry；
6. one code subtree；
7. generated views；
8. runtime/test cleanup。

移动文件使用 `git mv`，批次开始前搜索旧路径，批次完成后检查新旧路径、链接和测试。不要在目录移动提交中顺便重写内容或修功能；功能修复使用独立提交。

## 9. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 双机未跟踪资产互相覆盖 | Phase 0 manifest + 唯一权威工作区 + 逐项归类，未收敛前不批量同步 |
| 嵌套仓库被误删/误并入 | 单独记录 `temp/WeChatWeb/.git` 的 remote/HEAD/license；明确选择 submodule、外部仓或归档 |
| Go import、脚本和文档硬编码路径断裂 | 一次迁一个子树；迁移前 `rg`；同批更新引用；执行 targeted + full tests |
| macOS 权限随二进制/bundle identity 漂移 | 保持产物路径、bundle id 和签名策略；在 `mac4g` 做稳定二进制 smoke |
| `ai/` 变成新的杂物箱 | 只允许注册的声明式资产；普通 Go/JS 实现仍归 `internal/`、`pkg/`、`examples/` |
| `apps/` 变成新的杂物箱 | app path policy + canonical workflow + generated app catalog；Go/Prompt/sample/生产数据在 app 路径直接阻断 |
| 商业分析泄露 | 文档分类元数据 + 仓库 ACL 复核；访问边界不同即触发知识仓拆分 |
| 密钥或 PII 进入 Git | blocking secret/PII/provenance scan + incident/轮换流程；生产截图/订单/对话禁止作为 fixture |
| 生成文档过期或不可复现 | 生成 manifest + 输入 hash + CI regenerate-and-diff |
| 旧计划与新计划并行冲突 | 本计划作为上层信息架构；旧计划继续负责 runtime/dev/archive 迁移，并在 ADR 中声明关系 |

## 10. 总体验收标准

1. 本机与 `mac4g` 的所有迁移前资产都有 manifest、归类和可追溯去向。
2. 根目录无白名单外新增目录，布局审计在 CI 自动执行。
3. `apps/catalog.generated.yaml`、`product/catalog.yaml` 与 `docs/catalog.yaml` 覆盖 100% active 条目；app/capability/document 分母均来自扫描或唯一手写 catalog，不存在漏登。
4. validator 发现的 100% stable `app.yaml`/`capability.yaml` 具备 workflow/spec、acceptance、policy、executor、test/eval、sample、evidence、docs 追踪链，生成 catalog 与扫描结果一致。
5. app allowed/forbidden matrix、AI registry、JSON Schema、sample ID/hash/ref graph、PII/provenance、secret scan、文档链接和生成漂移检查全部通过。
6. `go test ./...`、核心命令构建、CLI/HTTP/MCP 契约回归不弱于 Phase 0 baseline。
7. `docs/generated/` 可以从零重建且无人工编辑内容。
8. `.runtime/`、`.dev/`、`dist/` 中不存在唯一副本的手写源或业务知识。
9. R2/R3 动作 evidence 包含 approver、输入 hash、policy/version 和结果；首阶段 R3 发货只能逐单确认。
10. 在达到明确拆仓条件前，不新增互相依赖的“配套仓库”。

## 11. 第一批可执行清单（建议下一轮）

第一批严格限定为“盘点与治理”，不移动现有代码：

1. 生成双机 asset manifest 和差异报告。
2. 建立迁移分类表并逐项覆盖执行当日两台机器 manifest 的全部状态。
3. 记录 `temp/WeChatWeb` 嵌套仓库归属。
4. 固化测试/构建 baseline。
5. 新增目录 ADR、app/capability schema、文档元数据模板和 Where-to-put 决策表。
6. 定义 app allowed/forbidden matrix、canonical workflow/sample、R0–R3 gate 与数据/密钥 incident owner。
7. 扩展 layout audit；存量按有 expiry 的 allowlist warning，新文件违反安全/密钥/PII 红线立即 blocking。

## 12. ADR：当前采用 AI-native 单仓

- **Decision**：当前保留单仓，采用 conventional code + apps/product/specs/ai/docs 分层，通过 app/capability manifest 连接各层。
- **Drivers**：双机工作区尚未收敛；现有 Go 工程需要稳定；商业/产品/AI/文档资产需要同提交追踪。
- **Alternatives considered**：传统代码仓 + 大 docs；按能力完全垂直切片；立即拆成代码/知识/资产多仓。
- **Why chosen**：迁移风险最低，同时建立未来拆分的真实边界，不用跨仓协调掩盖当前资产混乱。
- **Consequences**：初期仓库内容类型更多，必须依靠索引、元数据、CODEOWNERS 和 CI 维持边界；商业资料的 ACL 是硬约束。
- **Follow-ups**：Phase 0 后确认权威工作区；Phase 1 建正式 ADR；每个里程碑根据 Phase 8 触发条件复审拆仓。

## 13. 尚未验证与剩余风险

- 本轮没有执行测试或构建；测试状态引用现有能力说明，Phase 0 必须重新取得当前证据。
- 尚未确认 `docs-api*` 的外部发布/Editme 依赖图。
- 尚未确认商业资料的实际保密级别和当前 Git remote 的访问控制。
- 尚未决定 `temp/WeChatWeb` 应成为 submodule、外部仓、vendor 快照还是归档；必须先检查所有权和许可。

## 14. 计划评审修订记录

- 统一沿用既有 `.archive/`，避免产生第二个历史资料区。
- 明确 `automation/` 是当前 major version 的稳定公共 JS API；只有消费者为 0 或新 major + shim 时才可移动，禁止与 `main.go` 迁移捆绑。
- 增加商业资料 `shareable-in-repo` / `private-outside-repo` 准入规则。
- 增加 machine-readable 枚举、catalog 分母和目录策略来源。
- 增加 Phase 4 逐子树迁移矩阵及单子树阻断条件。
- 根据第三轮盲审删除无依据的 `cmd/clawdesk-server/` 与重复 `internal/apps/`；将声明式 app semantics 和可执行 Go glue 固定到唯一位置。
- 增加 generated app catalog、app allowed/forbidden matrix、canonical workflow/sample、sample hash/ref graph、R0–R3 审批、secret/PII incident 与 ACL 拆分流程。
- 历史第四轮曾给出 95.8，但其默认迁移根入口并给未实施 namespace/机制提前加分；该评分及“实施基线通过”结论已失效。现行三对象评分为 51 / 73 / 84，详见 canonical 复审稿。
