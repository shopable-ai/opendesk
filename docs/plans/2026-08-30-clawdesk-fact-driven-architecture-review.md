# ClawDesk 最小事实驱动架构复审与续接基线

- 日期：2026-08-30
- 状态：Canonical review / 待用户审查；替代同日旧目录蓝图与旧评分结论
- 本轮范围：只读证据核对、架构推理、方案修订、重新评分
- 本轮禁止：目录迁移、资产删除、双机覆盖同步、产品功能修改、空 namespace 预建
- 评分对象：当前实际仓库、下一阶段最小方案、长期候选方案；三者不得互相替代

## 1. 执行结论

ClawDesk 不是“缺一套流行目录模板”，而是一个已经同时承载主产品、自动化平台、多个附加二进制、业务流程候选、AI 行为资产和大量运行证据的脏工作树单仓。正确路线是先固定事实边界，再按资产逐项迁移。

本轮结论如下：

| 决策 | 结论 | 原因 |
|---|---|---|
| 主产品入口 | 根 `main.go` **KEEP** | README、根包测试、HTTP/CLI/Vision、macOS 构建和 smoke 均直接依赖；位置没有造成结构错误 |
| `cmd/` | 只承接其他独立 Go `main` | 本机已有 6 个入口，`mac4g` 的入口集合还不同；不建 `cmd/clawdesk/`、`cmd/tools/` 或 `cmd/helpers/` 默认桶 |
| `apps/` | 概念成立，物理目录 **DEFER** | 千牛/拼多多/微信语义真实存在，但 owner、生产状态、风险域和回归证据未齐 |
| `automation/` | 顶层兼容面 **KEEP** | 它是当前 JS host API，不是 app 目录，也不是待批量内迁的私有实现 |
| `pkg/` / `internal/` | `pkg/` 先保留；`internal/` 逐包 gated | 当前只能证明仓内消费者，不能证明不存在仓外兼容承诺；禁止按目录对称性迁移 |
| Prompt / Schema | 当前 `prompts/`、`schemas/` **KEEP** | 已有真实资产；在稳定 ID、Eval 和 registry 落地前不为 `ai/` 搬家 |
| 测试 / 样本 / Eval | 测试代码与固定内容分离 | 包测试原位；跨层 harness 进 `tests/`；固定内容唯一进 `testdata/samples/`；Eval 只引用 sample ID |
| 运行证据 | `.runtime/` 是新运行输出唯一根 | 代码和 README 已默认写入 `.runtime/runs`；`artifacts/` 降为 legacy 待拆分根，不再接受新的 canonical run |
| 产品 / 商业知识 | `product/` **DEFER** | 先确认仓库 ACL、内容 owner 和确有独立事实源需求；敏感业务资料不能因单仓便利进入主仓 |
| 评分 | **51 / 73 / 84** | 分别对应当前实际、下一阶段最小方案、长期候选；旧 95.8 已失效，97.0 仅是测试/资产专项方案分 |

根 `main.go` 的文件厚度与入口位置是两个问题。当前约 1,886 行说明它需要逐步抽薄，但不构成迁到 `cmd/clawdesk/` 的证据，也不在目录评分中扣分。

## 2. 当前仓库定位

### 2.1 框架与平台

- 根 `main.go` 是主产品入口，负责 flag、脚本执行、HTTP、Vision CLI、启动装配和权限辅助路径（`main.go:61-89,155-285,580-783,1226-1462`）。
- `automation/` 是 Go 实现并暴露给 JavaScript 的 host API 兼容面。
- `pkg/` 是当前共享 Go 包集合；本仓可见消费者包括根入口、`cmd/clawdesk-mcp`、`cmd/visionrun`、`cmd/semantic-maintenance` 和包间依赖。
- `polyfills/`、`jslibs/`、`public/`、`types/` 是 JS runtime、应用打包、静态资源与开发者类型声明的现实支撑面；它们不是可省略的“support roots”。

### 2.2 `pkg/*` 当前仓内消费者快照

下表用当前工作树的 Go import 做只读扫描，排除包自身后统计“导入该包的 Go 文件数”。它是仓内耦合快照，不是仓外兼容性证明；`0` 也不自动授权删除或迁入 `internal/`。

| 包 | 仓内 importer files | 当前可见消费者 |
|---|---:|---|
| `pkg/benchmark` | 0 | 未发现包外 Go import；仍需确认命令、测试和仓外调用 |
| `pkg/container` | 5 | 根 `main.go`、`cmd/clawdesk-mcp`、`pkg/http`、`pkg/mcpserver` |
| `pkg/execution` | 3 | 根 `main.go`、根 script-source contract test、`pkg/http` |
| `pkg/feature` | 1 | 根 `main.go` |
| `pkg/http` | 1 | 根 `main.go` |
| `pkg/mcpserver` | 1 | `cmd/clawdesk-mcp` |
| `pkg/operator` | 1 | `cmd/semantic-maintenance` |
| `pkg/runtime` | 1 | `pkg/container` |
| `pkg/semanticexec` | 3 | `pkg/operator`、`pkg/benchmark` |
| `pkg/visionrun` | 1 | `cmd/visionrun` |

这张表只支持“逐包审计”的结论：每个包还必须确认 package owner、仓外 import/脚本消费者、兼容承诺、API 稳定性和回归覆盖。没有这些信息时，留在 `pkg/` 是兼容成本最低的不迁移方案。

### 2.3 多可执行入口

本机当前存在：

- `cmd/clawdesk-mcp`
- `cmd/visionrun`
- `cmd/semantic-maintenance`
- `cmd/macos-permission-bootstrap`
- `cmd/annotate`
- `cmd/visualize`

`mac4g` 当前只读快照存在 `cmd/clawdesk-mcp`、`cmd/macos-permission-bootstrap`、`cmd/clawdesk-visual-runner`。两侧入口集合不同本身就是迁移阻断证据；不能先定二级分类再让一侧覆盖另一侧。

### 2.4 业务应用

- `examples/app/qianniu.js` 已含千牛窗口识别、订单状态、消息发送和发货点击等业务语义；其中发送是 R2，发货是 R3，不应继续被当成同一个风险域。
- `examples/app/pinduoduo.js` 和 `examples/mac/wechat_steps/` 含拼多多、微信窗口语义、搜索、草稿、发送 gate 和回读链。
- 这些文件证明“业务应用装配”这一概念有必要，但不能证明它们已经是生产主版本。正式进入 `apps/` 之前仍需 owner、用途、生产状态、风险级别、当前消费者和回归证据。

### 2.5 AI 行为、契约和证据

- `prompts/README.md` 已定义 `schema + gate + evidence + replay` 联合约束，并把 Prompt 映射到 detect/infer/verify/replay 工件。
- `schemas/` 已有多份机器可验证 contract。
- `pkg/visionrun`、`pkg/semanticexec`、`fixtures/semantic-exec`、`replays/` 已形成部分执行/回放/证据链。
- 尚未证明 Prompt 有稳定 ID、Schema 是唯一输出契约、Eval 只引用 canonical sample、Executor 可追踪 capability、Evidence 能自动验证 acceptance。因此当前是 **AI-first 资产基础**，不是已完成的 AI-native 控制面。

### 2.6 产品与商业知识

当前没有独立 `product/` 事实源。可共享的产品策略、架构计划和研究主要位于 `docs/`；客户、合同、真实财务、订单、聊天、NDA 和生产截图的 ACL 未确认。结论不是“缺 `product/` 所以立刻创建”，而是先确认哪些内容确实需要独立 owner 与事实源、且允许主仓全部读者访问。

## 3. 双机事实快照

两侧共同已提交基线为 `master@23b196ec709df8fc04f305809b895e570985f6f0`，但工作树不等价。

| 对象 | 本机复核 | `mac4g` 复核 | 结论 |
|---|---:|---:|---|
| tracked/index 状态条目 | 5 | 终稿复核 11（此前快照 10） | 两侧都有必须保留的未提交工作；远端仍在变化 |
| 顶层 untracked porcelain 条目 | 复核时 156 | 终稿复核 133（此前快照 130） | 顶层条目不是文件总数，不可直接比较资产量 |
| Git-visible untracked files | 初始约 3,437；终稿复核 3,440（含本轮文档） | 未生成执行级 manifest | 旧计数只用于说明规模，不是迁移分母 |
| `test/` files | 106 | 终稿复核 197（此前快照 195） | 不能整树改名或覆盖 |
| `tests/` files | 1 | 1 | 两侧都只有骨架，尚未形成正式 harness 根 |
| `fixtures/` files | 18 | 终稿复核 19（此前快照 18） | 数量已经分叉，更不能假设 hash 或内容一致 |
| `replays/` files | 2 | 2 | 仍需 hash 与引用核对 |
| `.archive/` files | 5 | 154 | 远端有大量独有历史资产 |
| `.runtime/` files | 389 | 终稿复核 724（此前快照 596） | 高 churn 且在审查期间继续变化，不能作为源码同步面 |
| `artifacts/` files | 4,615 | 1,926 | 两边组成明显不同，不能整体降级或删除 |

`mac4g` 还存在 `.staging-sync`、`docs-copy-placeholder`、`main_workdir_test.go`、`test/locateanything/**` 等本机没有的资产。任何目录迁移前都必须重新生成双机文件级 manifest；不得用本表的快照数字替代执行当日分母。

## 4. 下一阶段最小目标树

这棵树只包含现有消费者或现有资产已经证明需要的稳定根。`testdata/samples/` 是唯一例外：它只在首批已审核固定样本原子迁移时创建，绝不先建空目录。

```text
clawdesk/
├── main.go
├── cmd/
├── automation/
├── pkg/
├── polyfills/
├── jslibs/
├── public/
├── types/
├── prompts/
├── schemas/
├── examples/
├── docs/
├── scripts/
├── config/
├── tests/                         # 跨包/App/E2E/Replay harness；当前仅骨架
├── testdata/
│   └── samples/                   # gate: 与首批 approved sample 同批创建
├── .runtime/                      # 新运行输出唯一根
├── .archive/
├── third_party/
└── dist/
```

下列现有根在最小阶段保持原地冻结，但不是长期 canonical target：

- `test/`
- `fixtures/`
- `replays/`
- `artifacts/`
- `temp/`
- `dev/`
- `docs-api/`、`docs-api-user/`、`docs-user-api/`

它们只能在双机 manifest、owner、当前消费者、目标和等价验证齐备后逐子树退出；不能为了让目标树“看起来已经完成”而隐藏它们。

## 5. 长期候选树与创建 gate

```text
clawdesk/
├── main.go                          # 默认长期保留
├── cmd/                             # 其他独立 Go main
├── apps/                            # G-APP
├── automation/
├── pkg/
├── internal/                        # G-INTERNAL；按包出现，不建空骨架
├── polyfills/
├── jslibs/
├── public/
├── types/
├── prompts/                         # 当前 Prompt 正文；是否物理迁入 ai 另立 gate
├── schemas/                         # 当前机器契约；是否拆入 specs/ai 另立 gate
├── product/                         # G-PRODUCT
├── specs/                           # G-SPECS
├── ai/                              # G-AI
├── docs/
├── tools/                           # G-TOOLS；只放非 Go main 的长期工具逻辑
├── scripts/
├── config/
│   └── governance/                  # G-GOVERNANCE
├── tests/
├── testdata/samples/
├── examples/
├── .runtime/
├── .archive/
├── .dev/                            # G-DEV
├── third_party/
└── dist/
```

| Gate | 创建条件 | 不满足时放哪里 |
|---|---|---|
| G-APP | 至少一个 workflow 已确认 owner、生产状态、R0-R3 风险、消费者、回归与 evidence policy；创建与首个迁移资产同批 | 继续在 `examples/` / `test/` 原地冻结并登记 inventory |
| G-INTERNAL | 对某一 Go 包完成仓内/仓外消费者、兼容承诺、API 稳定性与测试审计；只迁这一包 | 继续留 `pkg/`，用文档说明内部性，不预建 `internal/core/*` |
| G-PRODUCT | 主仓 ACL 已确认；至少一组 shareable 产品/商业资产需要独立 owner 与 canonical home | 继续放 `docs/`；敏感材料留仓外，只保留 ID/脱敏摘要 |
| G-SPECS | 至少一个真实 capability 有稳定 ID、owner、唯一 spec、可执行 acceptance 和 executor 引用；建议首批 3 个再评估顶层收益 | 继续用现有 Schema、代码、测试与文档，不复制正文 |
| G-AI | 稳定 asset ID、输入/输出契约、至少一个 Eval、failure policy 与 sample ID 引用链成立；registry 必须索引现有路径而非复制 | `prompts/`、`schemas/` 和现有测试路径保持 canonical |
| G-TOOLS | 已有非 Go generator/validator/migration 被多个入口复用，且把核心逻辑留在 `scripts/` 会造成测试/维护问题 | 继续放 `scripts/`；Go `main` 始终留 `cmd/<binary>/` |
| G-GOVERNANCE | machine-readable policy/enums/schema 与实际 validator 同批落地，并有 owner/CI 消费者 | 配置留 `config/`，治理规则留文档，不建空子树 |
| G-DEV | 至少一类本机环境完成可重建证明与迁移 manifest | 继续使用现有 ignored roots，不整树覆盖 |

`cmd/clawdesk/` 不在候选树中。若未来主产品真的需要独立发布/版本/装配模型，应提出一个新的二进制 ID；该 ADR 必须证明收益超过 README、脚本、测试、HTTP/Vision/CLI、macOS bundle identity 和用户习惯的兼容成本。

## 6. 顶层目录契约

Owner 列是责任角色，不代表仓库已经存在 machine-readable owner；未登记本身就是扣分项。

### 6.1 当前稳定根

| 根 | 必要性与当前证据 | Owner | Canonical 内容 | Forbidden 内容 | 创建/迁移条件 |
|---|---|---|---|---|---|
| `main.go` | 必需；README、脚本、根测试直接依赖 | 主产品/平台 maintainer（未登记） | 主产品启动与依赖装配；允许暂存尚未抽出的根包逻辑 | app workflow、Prompt、样本、第二个事实源 | 默认 KEEP；只抽薄，不因惯例迁移 |
| `cmd/` | 必需；本机 6 个、远端 3 个独立入口 | per-binary owner（未统一登记） | Go `main`、flags、依赖装配、进程启动 | 共享运行时、业务规则、样本、Prompt 正文 | 新入口需独立用途、owner、构建/发布命令 |
| `automation/` | 必需；稳定 JS host API 与大量消费者/测试 | automation/platform owner | JS host API 兼容面 | 长期 app recipe、运行输出、产品资料 | 仅 major 版本 + 消费者审计 + shim 才考虑路径变化 |
| `pkg/` | 必需；根/cmd/包间已有消费者 | package owner | 当前共享/可复用 Go API | app-specific workflow、运行输出 | 逐包通过 G-INTERNAL 才迁出 |
| `polyfills/` | 必需；runtime 加载并随 macOS App 打包 | JS runtime owner | 版本化兼容 polyfill | app workflow、运行输出 | 消费者与打包路径同批更新才可移动 |
| `jslibs/` | 必需；运行时库并随 App 打包 | JS runtime/dependency owner | 版本化 JS 库 | 本机 cache、业务逻辑 | license/版本/加载与打包链同批验证 |
| `public/` | 必需；HTTP 页面与 sound API 使用 | runtime/UI owner | 静态资源 | 运行截图、测试输出、敏感素材 | 调整需 HTTP/声音/打包消费者清单 |
| `types/` | 必需；JS host API 的 TypeScript 声明 | API owner | 与 host API 对应的声明 | 运行输出、未发布实验 | 需与 `automation/` contract 同步变更 |
| `prompts/` | 当前必需；已有 Prompt pack 与映射 | AI behavior owner（未登记） | Prompt 正文、使用说明 | 样本、运行日志、app workflow 正文 | G-AI 前保持 canonical；物理迁移另立收益 gate |
| `schemas/` | 当前必需；已有机器 contract | schema/capability owner（未登记） | JSON Schema 等输出契约 | Prompt、运行结果、说明副本 | G-SPECS/G-AI 前保持 canonical |
| `examples/` | 必需；README 直接引用大量示例 | DX owner；业务候选另需 app owner | 教学、最小 smoke、可抛弃 probe；未分类业务候选可暂存 | 已确认生产 workflow 主版本、敏感数据 | 逐文件完成 G-APP 后才迁相应资产 |
| `docs/` | 必需；当前使用、开发、架构、研究、计划主根 | docs + domain owner | 解释、runbook、研究、计划、决策摘要 | 运行输出、密钥/PII、重复行为契约 | 新子层需真实内容与 owner；生成视图不得反向成为事实源 |
| `scripts/` | 必需；构建、运行、smoke、校验入口 | repo/tooling owner | 人类/CI 入口；现有实质脚本在 G-TOOLS 前可暂存 | Go `main`、app 主版本、运行输出 | 只有复用/测试收益明确才把核心逻辑迁 `tools/` |
| `config/` | 当前有真实无密钥示例配置 | runtime/app owner | 可提交默认/示例配置 | token、账号、真实联系人/订单、治理空骨架 | `config/governance` 需 G-GOVERNANCE |
| `tests/` | 已有测试策略骨架 | test owner（未登记） | 跨包、App、E2E、Replay harness | 固定样本正文、运行图片/log、Prompt 正文 | 新 harness 必须引用 sample ID 与 `.runtime` output root |
| `testdata/samples/` | 真实需求已由 semantic fixtures 等证明；尚未创建 | sample/Eval owner + security reviewer | 审核后的固定 input/expected/golden/replay 内容唯一源 | runtime 输出、生产数据、无 provenance 内容 | 首个 approved sample 原子迁移时创建，不先建空目录 |
| `.runtime/` | 必需；代码/README 已默认使用 | runtime/evidence tooling owner | 所有新 raw run、截图、OCR、log、diff、临时 report | 唯一手写源、固定样本、产品知识 | 立即作为新写入 canonical；旧路径只读兼容待迁移 |
| `.archive/` | 两侧都有历史资产 | 原领域 owner + archive owner | 已完成、冻结、无需执行的历史材料 | active source、当前 run、样本正文 | 两侧 manifest 合并后逐项 KEEP/ARCHIVE；禁止整树覆盖 |
| `third_party/` | 已有 vendored/第三方内容 | dependency owner | 经许可审计的 vendor 内容与 notice | 可重建 clone、运行输出、仓内业务代码 | 增加前需来源、commit、license 与更新策略 |
| `dist/` | 构建脚本直接使用 | release owner | 可重建二进制与 App bundle | 唯一源文件、测试样本、日志 | 始终非事实源；构建/identity 由脚本验证 |

### 6.2 过渡根与未来根

| 根 | 当前必要性/证据 | Owner | Canonical 内容 | Forbidden 内容 | 退出/创建条件 |
|---|---|---|---|---|---|
| `test/` | 过渡保留；终稿复核两侧 106/197 files，混合 package/tool/report/output | test/app owners 待认领 | 仅现有冻结资产；不再新增长期类别 | 新 canonical sample/run、正式 app 主版本 | 文件级 taxonomy + owner + 回归后逐项 MOVE/ARCHIVE |
| `fixtures/` | 过渡保留；semantic suite 有明确消费者 | semantic maintenance owner | 当前 semantic input/expected，迁移前仍是事实源 | 新无关 fixture、runtime output | 与消费者同批迁 `testdata/samples` 后退出 |
| `replays/` | 过渡保留；case 同时引用两种 run root | replay owner | 当前 replay 定义 | raw run、本体样本副本 | 先统一 runtime contract，再决定 harness/metadata 目标 |
| `artifacts/` | legacy 混合根；README 与新 runtime contract 冲突 | evidence owner | 迁移前遗留 runs/golden/bootstrap/external；不得新增 canonical run | 新 raw run、未审核样本、第二套长期事实源 | 逐子树分到 `.runtime` / `testdata` / `docs` / `.archive` / `.dev` / `third_party` |
| `docs-api*` | 过渡文档门户；存在 Editme/生成依赖 | API docs owner | 在 source/generated/archive 判定前原地保留 | 新的独立 API 事实源 | 完成生成依赖和消费者审计后逐门户决定 |
| `temp/` | legacy local/runtime/external 混合根，含 nested repo | 各资产 owner | 仅迁移前冻结资产 | 新手写唯一源 | manifest + 可重建证明后分流；不得整体搬 `.runtime` |
| `dev/` | 仅有历史 `dev/api.md` 等支撑资产 | docs/repo owner | 迁移前既有内容 | 新本机环境或新的 canonical docs | 先确认引用，再 KEEP/ARCHIVE/MOVE |
| `apps/` | 未来根；业务语义已有但资格未证实 | app owner | manifest、workflow、guard、semantics、无密钥配置、app runbook | Go main、共享平台实现、Prompt 正文、样本、生产数据 | G-APP |
| `internal/` | 未来按包根 | package owner | 已证明仓内私有的 Go 实现 | 公共兼容 API、空 `core/*` 骨架 | G-INTERNAL |
| `product/` | 未来知识根 | product/business owner | shareable roadmap/requirements/metrics/business knowledge | 客户/合同/真实财务/订单/聊天/NDA/生产截图 | G-PRODUCT |
| `specs/` | 未来能力契约根 | capability owner | 稳定 capability spec/acceptance/contracts | 实现、Prompt、样本、运行日志 | G-SPECS |
| `ai/` | 未来注册/评测根 | AI asset/Eval owner | registry、policy、Eval metadata、共享 AI workflow；可先引用现有 Prompt/Schema 路径 | 普通业务代码、样本正文、运行输出、重复 Prompt | G-AI |
| `tools/` | 未来非 Go 工具逻辑根 | tooling owner | generator/validator/migration library | Go `main`、业务 workflow、thin shell entry | G-TOOLS |
| `config/governance/` | 未来机检配置根 | governance owner | validator 真正消费的 enums/policy/schema | 仅文档设想、业务配置 | G-GOVERNANCE |
| `.dev/` | 未来本机环境收口根 | developer experience owner | 可重建 venv/profile/cache/reference clone | 唯一源、样本、正式文档 | G-DEV；不能靠创建空目录宣称完成 |

## 7. 不重叠边界

| 问题 | 唯一结论 |
|---|---|
| 主产品 Go `main` 放哪 | 根 `main.go`；`cmd/` 不需要再镜像一个 `clawdesk` |
| 其他 Go `main` 放哪 | `cmd/<binary>/main.go`，即使它是开发/维护工具；`tools/` 不能取代 `cmd/` |
| 业务应用装配放哪 | gate 后的 `apps/<app-id>/`；不放 Go main、共享运行时、Prompt 正文或样本 |
| JS host API 放哪 | `automation/`；不直接并入 `apps/` 或宽泛 `framework/` |
| 稳定/复用 Go API 放哪 | `pkg/`；没有仓外消费者证据不等于自动私有，兼容承诺仍需 owner 确认 |
| 仓内私有 Go 实现放哪 | 只有具体包通过 G-INTERNAL 后才进入 `internal/<package>`；不预建 `internal/core/execution/...` |
| 非 Go generator/validator/migration 放哪 | 核心逻辑达到 G-TOOLS 后进 `tools/`，薄入口仍在 `scripts/` |
| Prompt / Schema 放哪 | 现在继续 `prompts/` / `schemas/`；未来 `ai/` / `specs/` 先引用，物理迁移必须另证收益 |
| 固定测试内容放哪 | 唯一 `testdata/samples/<sample-id>/`；tests/apps/evals 只引用 ID |
| raw run 放哪 | 唯一 `.runtime/<scope>/<run-id>/`；`artifacts/runs` 只读 legacy |
| 历史材料放哪 | `.archive/`；不能与 raw run 或 active docs 混用 |

顶层 `framework/` 与顶层 `core/` 均不创建：ClawDesk 整仓已是框架/平台产品，这两个名字会与 `automation/pkg/internal` 重叠。

## 8. 当前路径动作表

动作是规划结论，不授权本轮执行。`MOVE` 表示目标与收益已经足够明确，但仍受双机 manifest、owner 和同批引用更新 gate 约束。

| 当前路径 | 动作 | 目标/理由 | 执行前置 |
|---|---|---|---|
| `main.go`、`main_http_test.go`、`main_script_source_test.go` | KEEP | 主产品入口与根包 contract | 只允许在原地抽薄；未来分拆需新 ADR |
| 本机现有 `cmd/*` | KEEP | 都是独立 Go main；业务分类不改变物理入口规则 | 登记 per-binary owner、用途、构建命令 |
| `automation/` | KEEP | JS host API 兼容面 | major/shim gate 前不搬 |
| `pkg/*` | KEEP | 当前共享 API；外部兼容状态未知 | 逐包 G-INTERNAL；禁止批量改名 |
| `polyfills/`、`jslibs/`、`public/`、`types/` | KEEP | runtime/打包/API 声明有直接消费者 | 任何移动同批更新加载、打包和 docs |
| `prompts/`、`schemas/` | KEEP | 当前 AI 行为与 contract 事实源 | `ai/specs` 先引用不复制 |
| 教学/smoke `examples/**` | KEEP | README 与用户工作流仍直接使用 | 业务候选另行分类 |
| `examples/app/qianniu.js`、`pinduoduo.js`、`examples/mac/wechat_steps/**` | DEFER | 可能是正式 workflow、原型、测试探针或教学 | owner、生产状态、R0-R3、消费者、回归/evidence 后决定 G-APP |
| `test/wechat/**` | DEFER | 混合 JS/Go/shell/docs/output 和 mixed package | 文件级 taxonomy，不能整树改名 |
| `mac4g:test/locateanything/**` | DEFER | 远端独有实验套件 | 纳入 manifest；不能由本机缺失推导删除 |
| `fixtures/semantic-exec/**` | MOVE | 固定内容目标为 `testdata/samples/semantic-exec-*` | provenance/license/hash/owner；同批更新 command/operator/benchmark/docs |
| `replays/round-01-minimal-loop.json` | DEFER | 先判它是 replay metadata 还是含样本定义；当前仍引用双 run root | 先统一 `.runtime` contract，再决定留 `replays`、迁 `tests/replay` 或拆 sample |
| `pkg/http/.runtime/**`、`pkg/http/artifacts/**` | MOVE | raw HTTP run 应进入根 `.runtime/tests/http/` | manifest 证明无固定样本/唯一源码；同批更新 producer |
| `artifacts/tests/**`、确认是 raw run 的 `artifacts/runs/**` | MOVE | `.runtime/` 是新 raw run 唯一根 | content 分类、PII/secret、引用与兼容期 |
| `artifacts/fixtures/golden-samples/**` | DEFER | sample/input/expected/output 混合，不能整树晋升 | 逐文件 provenance/hash/PII；approved 内容才进 `testdata` |
| 根 `test_images_output/**` | MOVE | 当前截图是测试运行输出，目标为 `.runtime/tests/<run-id>/` | 双机 manifest、引用与输入/输出判定；确认是固定输入的文件改走 sample gate |
| `artifacts/bootstrap-round-*` | DEFER | 决策正文、计划和日志需拆分 | active/completed 判断后分别进 docs/.archive/.runtime |
| `artifacts/external/**`、`temp/WeChatWeb` nested repos | DEFER | 需判 reconstructible clone、vendor 或不可重建 reference | remote/HEAD/license/dirty/owner；不得删除 `.git` |
| `docs-api/`、`docs-api-user/`、`docs-user-api/` | DEFER | source/generated/archive 关系未定 | Editme/发布/引用审计 |
| `.hermes/`、`.omx/` | DEFER | agent/plan/runtime 状态，不是产品架构事实源 | 先核对 ignored 规则、唯一计划内容与工具消费者，再决定迁 docs、留本机或归档 |
| `.playwright-cli/`、`.playwright-mcp/`、`.venv-paddle-ocr/` | DEFER | 明显偏本机环境/运行状态，但尚未完成可重建与唯一资产证明 | G-DEV + 双机 manifest；不得整树直接改名或删除 |
| 空 `server/`、空 `.claude/` | DELETE-CANDIDATE | 当前本机快照无文件，空目录不能作为未来 namespace 证据 | 双机均为空、无引用、owner 确认；本轮不删 |
| 根 `config.ini`、`tm.config.js`、`launch.json` | DEFER | 配置用途、敏感性和消费者尚未形成清单 | 消费者/owner/secret 审计后 KEEP、MOVE 或外置 |
| 根 `*.png`、`*.txt`、`coverage.out`、`wechat_analysis_output.txt` | DEFER | 可能混合输入、运行输出和手写说明，不能按扩展名批量处置 | 逐文件判 canonicality/provenance/PII；raw output 才 MOVE `.runtime` |
| 根 `floatmenu.go`、`getProduct.js` | DEFER | 可能是独立源码、probe 或过期实验 | 消费者、owner、生产使用和测试证据确认后再定 KEEP/MOVE/ARCHIVE |
| 已由 owner 确认完成的根 `*_SUMMARY.md` / `*_RESULTS.md` | ARCHIVE | 从 active root 导航退出，保留历史 | 逐文件 owner/引用确认；未确认者仍 DEFER |
| 根 `__debug_bin*`、`annotate`、`visualize`、`testMonkey-go` 等构建残留 | DELETE-CANDIDATE | 可重建 build/debug output，不应成为事实源 | 双机存在性、引用、hash、owner、可重建证明；本轮不删 |
| `.staging-sync/` | DEFER | 远端独有同步状态，非 canonical 不等于可删除 | 先确认是否含唯一 manifest/手写内容和 owner |
| `.archive/**` | KEEP | 两侧历史资产均需保留 | 同路径异 hash 进入 conflict，禁止整树覆盖 |

## 9. 迁移建议必须带的原因链

| 建议 | 当前消费者 | 收益 | 兼容成本 | 不迁移方案 |
|---|---|---|---|---|
| 根 `main.go` 保留并抽薄 | README、根测试、CLI/HTTP/Vision、3 个运行/构建脚本、macOS 用户路径 | 降低文件改动半径，不改变入口契约 | 低；若迁路径则成本高且涉及 bundle/文档/测试 | 在根包把可测试逻辑逐函数抽到现有/新包，`main.go` 继续装配 |
| 不建 `cmd/tools` | 每个现有 `cmd/<binary>` 的构建路径与文档 | 避免低价值 rename 和双机路径分叉 | 分层会改构建/文档且无共享收益证据 | 保持一层；用命令清单标注 product/maintenance/dev 属性 |
| `pkg` 逐包评估 `internal` | 根、cmd、pkg 间消费者；仓外未知 | 真正私有包可减少兼容面 | imports、测试、可能仓外调用方 | 保留 `pkg` 并记录 stability/owner；没有证据不迁 |
| 业务候选晋升 `apps` | README/脚本/人工流程可能直接运行 examples | owner、风险、回归与 app 语义可集中 | 脚本路径、配置、行为基线和用户习惯 | 原地冻结 + inventory + 只加分类元数据，直到 G-APP |
| semantic fixtures 迁 `testdata` | semantic-maintenance、operator、benchmark | 固定内容单一源，可被 test/eval 统一引用 | 硬编码路径与 18 个文件的 provenance 转换 | 暂留 `fixtures/semantic-exec`，禁止新增第二份副本 |
| raw runs 收口 `.runtime` | execution 默认代码、README、新脚本；旧 replay/docs 仍用 artifacts | 消除双 run root，源码树不再接收 churn | 大量旧引用、长期证据保留策略未选 | 立即禁止新 canonical `artifacts/runs`，旧根只读兼容直到 manifest |
| 三套 API 门户收口 | Editme、用户与维护文档引用 | 消除文档事实源竞争 | 生成、路由、外部链接可能断裂 | 先声明 source/generated/archive 状态，不先移动路径 |

## 10. 测试、样本、Eval 与证据的唯一来源

| 内容 | Canonical 位置 | 说明 |
|---|---|---|
| 包内 unit/contract test code | 被测包旁 `*_test.go` | 根入口测试继续留根；不随假想 `cmd/clawdesk` 移动 |
| 跨包/App/E2E/Replay harness | `tests/` | 只放代码、断言、操作说明和 sample ID，不放固定内容或本次输出 |
| 固定 fixture/golden/replay input/expected | `testdata/samples/<sample-id>/` | 唯一版本化内容源；需 owner/provenance/license/hash/sanitization/review |
| AI Eval case/dataset/rubric | 未来 `ai/evals/`；G-AI 前保持现有位置并登记 inventory | 只存 metadata、阈值、label、sample ID；不得复制样本正文 |
| 本次运行截图/OCR/log/diff/report/run bundle | `.runtime/<scope>/<run-id>/` | 唯一 raw runtime root；默认忽略、按 retention 管理 |
| 可复现且长期需要的测试基线 | 经审核晋升 `testdata/samples/` | 不是把 run bundle 整包提交，而是提炼 input/expected/assertion |
| 决策/验收摘要 | `docs/` 中对应计划、决策或 runbook | 只保存结论、evidence ID、输入/政策 hash 与必要脱敏摘要，不复制日志 |
| 长期 raw evidence 后端 | **未决定** | `.runtime` 是本地 canonical path，但长期保留需 CI/object storage/受控仓外系统；该事实未解决前 `artifacts` 不能无损退场 |

因此不存在两个 canonical run root：从现在起 `.runtime/` 是新写入规则；`artifacts/` 只是尚待拆分的 legacy 输入。当前物理冲突仍存在，所以仓库实际分不能因此提前上升。

## 11. 根入口命令与验证修正

默认主产品命令继续以根包为准：

```bash
go run main.go -script <file.js>
go run . -http -port 60844
go build -o <temporary-or-dist-path> .
go test .
```

附加入口按本机实际存在性分别验证：

```bash
go build -o <temporary-path> ./cmd/clawdesk-mcp
go build -o <temporary-path> ./cmd/visionrun
go build -o <temporary-path> ./cmd/semantic-maintenance
go build -o <temporary-path> ./cmd/macos-permission-bootstrap
go build -o <temporary-path> ./cmd/annotate
go build -o <temporary-path> ./cmd/visualize
```

不再使用 `go build ./cmd/clawdesk`。文档验证时必须显式 `-o` 到临时/产物路径，避免像默认 `go build .` 一样在脏工作树根生成未跟踪二进制。`mac4g` 只能验证其 manifest 中实际存在的入口，不能套用本机命令矩阵。

## 12. 重评分

沿用 100 分十维框架以便与旧评分比较，但只给当前证据和已明确 gate 加分。未实现的 validator、registry、catalog、CI、生成视图和空目录均为 0 分贡献。

| 维度 | 权重 | 当前实际 | 下一阶段最小方案 | 长期候选 | 核心证据/扣分 |
|---|---:|---:|---:|---:|---|
| 目标分层 / 唯一事实源 | 15 | 6 | 10 | 12 | 当前 docs/API portals/run roots 竞争；候选目录仍未成为事实源 |
| Go / 应用代码边界 | 12 | 9 | 11 | 11 | 根入口位置不扣分；app 与 `pkg/internal` 边界尚未实证 |
| AI-native 可追踪性 | 15 | 8 | 10 | 12 | Prompt/Schema/evidence 已有，稳定 ID/Eval/acceptance 闭环未证实 |
| 产品与商业知识治理 | 10 | 2 | 5 | 8 | 无独立 owner/ACL 事实；`product/` 只在 gate 后加有限分 |
| 文件生命周期 | 10 | 5 | 8 | 9 | `.runtime` 方向明确，但 artifacts/temp/package output 仍未迁 |
| 测试、Eval 与证据 | 10 | 6 | 8 | 9 | 专项计划成熟但未实施；testdata/ai-evals 仍不存在或未收口 |
| 安全与 ACL | 8 | 3 | 5 | 7 | 有 R0-R3 方案，无 repo ACL、PII/secret enforcement 实施证据 |
| 生成与 CI 漂移控制 | 8 | 3 | 5 | 6 | 不能给未实现 validator/registry/CI 加满分 |
| 迁移可逆性 | 7 | 5 | 6 | 6 | 同 HEAD 和专项计划加分；双机 manifest 未完成封顶 |
| 未来拆分准备度 | 5 | 4 | 5 | 4 | 最小方案避免虚构边界；长期候选因 namespace 仍需实证反而受限 |
| **合计** | **100** | **51** | **73** | **84** | 三个对象独立评分 |

### 12.1 惩罚规则

| 风险 | 计分处理 |
|---|---|
| 未实施机制 | 不因“计划会有 validator/registry/CI/catalog”加分；只按当前存在性和明确 gate 评分 |
| 无真实资产支撑的 namespace | 目录在 gate 通过前不进入最小树；长期候选每个未实证边界限制相关维度上限 |
| 重命名收益不足 | `main.go -> cmd/clawdesk`、`cmd/* -> cmd/tools/*` 不得以行业惯例加分，反而计兼容成本 |
| 兼容面迁移 | `automation`、`pkg`、API portals、macOS identity 缺消费者清单时限制代码边界/可逆性得分 |
| 双机未收敛 | 迁移可逆性最多 6/7，且任何方案不得获得“已可执行迁移”加分 |
| 用户纠正基础假设 | 所有依赖该假设的旧目标分失效，不能通过文字改名继承 |

旧 `95.8` 是建立在默认迁根入口、预建多个 namespace、以及给未实现机制加设计分的蓝图评分，已失效，不参与现行比较。测试/资产专项的 `97.0` 仍可保留为该专项计划质量分，但不提升当前仓库或整体框架分。

## 13. 阻止 95+ 的事实问题

1. 双机文件级 manifest、owner、hash、canonicality 和冲突裁决尚未完成。
2. `test/`、`fixtures/`、`replays/`、`artifacts/`、package-local outputs 仍未按唯一测试/样本/runtime 边界实施。
3. `.runtime/` 已选为新 run root，但长期 raw evidence 后端、retention 与旧 `artifacts/runs` 兼容期尚未决定。
4. 业务候选没有正式 owner、生产状态、R0-R3、消费者与回归证据，`apps/` 不能创建。
5. `pkg/*` 只有本仓消费者快照，仓外兼容承诺和 package owner 未确认，`internal/` 不能批量创建。
6. Prompt / Schema / Eval / sample / executor / acceptance / evidence 没有稳定 ID 闭环，`ai/`、`specs/`、`docs/generated/` 不能加实现分。
7. 产品/商业资料的 repo ACL 和外部受控存储边界未确认，`product/` 不能创建。
8. `docs-api/`、`docs-api-user/`、`docs-user-api/` 的 source/generated/archive 关系和发布消费者未核实。
9. 本机与远端 `cmd/` 集合、测试树、archive、runtime 和 artifacts 都不同，不能共享一份静态迁移命令。
10. 当前 full-tree 回归有 mixed package、多 `main` 等既有阻断；必须先记录 baseline，不能把未来目录方案当成测试通过证据。

在这些事实完成前，不应把任何整体方案评为 95+。

## 14. 防复发与续接 gate

每个迁移建议必须同时提交：

1. 当前消费者；
2. 明确收益；
3. 兼容成本；
4. 不迁移方案；
5. 双机 source/target manifest；
6. 回归与回退证据。

“行业常见”只能生成候选，不能替代上述证据。任何基础假设被纠正后，其依赖计划、命令和评分立即失效并重算。

本轮到此为止：只交付评审与文档修订。下一阶段仍不是目录迁移，而是经用户审查通过后，生成两侧只读 manifest、确认 owner/ACL/消费者并锁定 baseline；只有单个资产批次通过 gate，才允许创建目标目录并迁移同一资产。
