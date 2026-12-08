# ClawDesk 双机未提交资产与测试分类计划

- 日期：2026-08-30
- 状态：Final reviewed / 测试与资产分类子问题评分 97.0，尚未实施迁移；这不是整个仓库框架评分
- 当前基线：本机 `master@23b196ec709d`；`mac4g` 为同提交基线上的另一棵脏工作树
- 上游战略：`docs/plans/2026-08-30-clawdesk-ai-native-goals-and-solution-strategy.md`
- 上游目录方案：`docs/plans/2026-08-30-clawdesk-ai-native-repository-restructure-plan.md`
- 上游评分卡：`docs/plans/2026-08-30-clawdesk-directory-scorecard-and-95-target.md`

## 1. 结论先行

当前不能把 `test/` 简单改名为 `tests/`，也不能把 `artifacts/`、`temp/` 整体搬进 `.runtime/`。本机和 `mac4g` 只是共享同一已提交 HEAD，未提交资产并不一致；目录里同时混有手写源码、测试代码、固定样本、AI Eval、回放定义、运行证据、外部参考仓、阶段报告和本机工具状态。先做美化式移动会静默丢失唯一资产。

本计划采用一条固定规则：

> 测试代码留在被测包附近或 `tests/`；版本化样本只在 `testdata/samples/`；Eval 只保存引用与评分规则；运行输出只在 `.runtime/`；历史材料只在 `.archive/`；本机环境只在 `.dev/`；无法判断的资产原地冻结并进入有期限的 manifest，不靠猜测移动。

这一规则现在受事实驱动复审约束：跨层测试代码目标为 `tests/`，固定 fixture/golden/replay 内容只位于 `testdata/samples/`，新运行结果只位于 `.runtime/`。本计划把“双机资产分类”和“测试/生命周期收口”拆成可逐项执行的批次；它不自行创建 `apps/`、`internal/`、`ai/` 或其他未来目录，也不决定 `cmd/automation/pkg` 之外尚未通过 gate 的边界。整体架构以 `docs/plans/2026-08-30-clawdesk-fact-driven-architecture-review.md` 为准。

## 2. 本轮范围与非目标

### 2.1 范围

1. 本机与 `mac4g` 的 tracked-modified、untracked、ignored、nested-repository 资产。
2. 包内 `*_test.go`、根 `test/`、根 `tests/`、`fixtures/`、`replays/`、测试生成器和人工验证脚本。
3. `artifacts/`、`.runtime/`、`temp/`、`pkg/http/.runtime/`、`pkg/http/artifacts/` 和测试输出目录。
4. 固定图片/JSON、golden、replay、AI Eval、OCR/截图/日志等数据治理。
5. 双机去重、来源追踪、迁移顺序和回归门禁。

### 2.2 非目标

- 本轮不移动、不删除、不提交现有资产。
- 本轮不把一台机器的工作区覆盖到另一台。
- 本轮不移动根 `main.go`，不调整 `cmd/`，不新建宽泛的 `framework/`。
- 本轮不判断真实业务数据“看起来已经脱敏”；没有 provenance 和人工复核即按不可提交处理。
- 本轮不把临时实验永久化为新的顶层命名空间。

## 3. 只读盘点快照

盘点时间为 2026-08-30。数量用于确定规模，不作为永久常量；执行迁移当天必须重新生成 manifest。

### 3.1 本机工作树

| 指标 | 快照 | 判断 |
|---|---:|---|
| 已修改的 tracked 路径 | 4 | 属于现有工作，不在本计划中覆盖 |
| untracked 路径 | 3,437 | 必须逐项进入 manifest，不能只按目录处理 |
| `artifacts/` Git 可见 untracked 条目 | 3,067 | 最大未纳管区；内部还包含 nested repo |
| `test/` | 106 files；1 tracked / 103 untracked / 2 ignored | 几乎整棵专项测试树都未纳管 |
| `tests/` | 1 untracked file | 目前只是测试分层说明，未成为真正 harness 根 |
| `fixtures/semantic-exec/` | 18 untracked files | 9 个 scenario + 9 个 expected，实际是结构化 Eval/contract 数据集 |
| `replays/` | 2 untracked files | 回放定义仍混用 `.runtime` 与 `artifacts/runs` |
| `artifacts/tests/` | 105 untracked files | stdout/stderr/script snapshot/summary 等运行证据，不是测试源码 |
| `automation/test_images_output/` | 21 ignored files | 同时包含生成输入、ground truth、HTML 和可视化输出 |
| `pkg/http/.runtime/` + `pkg/http/artifacts/` | 约 1,694 ignored files | 运行产物位于包目录，是明确的生命周期污染 |
| `.runtime/` / `temp/` / `dist/` / `.venv-paddle-ocr/` | 约 36 MiB / 228 MiB / 193 MiB / 546 MiB | 已忽略；分别属于 runtime/local/build/local-env |
| `artifacts/` 实际文件 | 约 4,615 files / 747 MiB | 含运行包、fixed samples、外部参考和报告，不能整体删除 |

当前 `.gitignore` 已覆盖 `.runtime/`、`dist/`、本地 Agent 状态和两个生成图片目录，但没有解决已经落在 `artifacts/`、`pkg/http/*runtime*` 和 `test/wechat/output/` 的生命周期混放（`.gitignore:4-29`）。

### 3.2 `mac4g` 工作树

`mac4g:/Users/mac/Documents/workspace/clawdesk` 的只读元数据快照显示：

| 对象 | 本机 | `mac4g` | 处理原则 |
|---|---:|---:|---|
| `test/` | 106 files | 195 files | 不能以任一侧覆盖另一侧 |
| `tests/` | 1 file | 1 file | 两侧都尚未形成正式测试根 |
| `fixtures/` | 18 files | 18 files | 仍需按 hash 确认是否同内容 |
| `replays/` | 2 files | 2 files | 仍需按 hash 确认是否同内容 |
| `.archive/` | 5 files | 154 files | 远端存在大量独有历史材料，禁止覆盖 |
| `.runtime/` | 389 files | 478 files | 都是高 churn 运行证据，不能作为源码同步面 |
| `artifacts/` | 约 4,615 files | 约 1,927 files | 两边组成不同，必须先语义分类 |
| `temp/` | 219 files | 36 files | 本机更大，但不能据此认定远端更权威 |

上表保留专项计划最初取样值。终稿只读复核时，`mac4g` 已变为 tracked/index 11 条、顶层 untracked status 133 条、`test/` 197 files、`fixtures/` 19 files、`.runtime/` 724 files、`artifacts/` 1,926 files；本机 Git-visible untracked 也因本轮文档增加到 3,440。变化本身证明快照不是迁移分母，执行时必须重新生成 manifest。

远端独有资产至少包括 `.staging-sync`、`Makefile`、`docs-copy-placeholder`、`main_workdir_test.go` 和 `test/locateanything/**`。本机独有环境/残留至少包括 `.playwright-cli/`、`.playwright-mcp/`、`.venv-paddle-ocr/`、`coverage.out`、`__debug_bin*.exe`、`info.md` 和 `testMonkey-go`。

其中 `test/locateanything/` 还出现 `test/test/locateanything/output`，并混合 config、plan、prompts、manifests、scripts、reports 与 output。它首先是“待归类实验套件”，不是可直接改名的普通测试目录。

### 3.3 嵌套仓库

当前至少存在三处子 `.git`：

- `artifacts/external/peekaboo-ref-20260519/repo/.git`
- `artifacts/external/wechatweb-ref-20260405/repo/.git`
- `temp/WeChatWeb/.git`

对这些路径只能记录 remote、HEAD、license、用途和保留策略；不得在父仓迁移中删除 `.git`、扁平化内容或把其全量文件误计为普通 fixture。长期推荐把可重建外部参考保留在被忽略的 `.dev/references/<reference-id>/`，主仓只保存来源 commit、license 和研究结论；只有正式 vendoring 才进入 `third_party/`。

### 3.4 Governed roots 与盘点分母

G0 的“100% 覆盖”只引用本表，不允许执行者临时缩小分母。快照数量只用于估算规模，不参与 gate；gate 使用执行当日 manifest 的 entry 数和状态。

| Root / pattern | 覆盖模式 | 必须记录 |
|---|---|---|
| tracked-modified 与所有 untracked path | `file` | 每个文件/目录 entry 的 path、state、hash/metadata、owner、action |
| `test/`、`tests/`、`fixtures/`、`replays/`、`testdata/` | `file` | 全部测试、样本、报告和 output，不因 ignored 而省略 |
| `automation/test_images_output/`、根 `test_images_output/` | `file` | ignored 输入、expected、图片和生成报告 |
| `artifacts/`、`pkg/http/.runtime/`、`pkg/http/artifacts/`、`.archive/` | `file` | 全部候选资产；nested repo 本体改用下述 metadata 模式 |
| `.runtime/`、`temp/` | `file`，或经 repository owner 批准的 `subtree` | file 模式优先；subtree 必须记录文件数、总大小、tree hash、生成命令/来源、无唯一手写源证明 |
| `.dev/`、`.venv-*`、`.playwright-*`、`.hermes/`、`.omx/`、`dist/`、debug binaries | `subtree` | 可重建依据、文件数、总大小、tree hash、owner、retention；发现手写源立即改为 file 模式 |
| 根目录 ignored loose files / root whitelist violations | `file` | 图片、文本、日志、二进制和未知 loose entry 均逐文件分类，不因 `.gitignore` 命中而漏出分母 |
| 任意子 `.git` | `nested-repo` | relative path、remote URL（去凭据）、HEAD、dirty flag、license、reference mode、owner |
| `mac4g` 独有 `.staging-sync`、`Makefile`、`docs-copy-placeholder`、`main_workdir_test.go`、`test/locateanything/**` | `file` | 不允许用本机缺失作为删除依据 |

`subtree` 不是跳过分类：它只允许把已证明可重建的 local-env/build/runtime 作为一个审计单元。source、test、sample、knowledge、archive 和不确定内容永远使用 file 模式。tree hash 固定为 SHA-256：按 UTF-8 repo-relative path 字节升序遍历，逐项拼接 `path NUL type NUL size NUL content_sha256 NUL`；symlink 记录 link target 而不跟随，子 `.git` 只记录 metadata hash。这样两台机器不会因文件系统遍历顺序得到不同结果。

## 4. 已确认的结构性问题

### 4.1 `test/wechat/` 不是一个可直接搬动的测试包

该目录同时包含：

- 37 个 JS 脚本、8 个 Go 文件、3 个 shell、17 个 Markdown 和大量 output；
- `package main` 的生成/可视化工具；
- `package automation` 的 `wechat_visualization_test.go`；
- live WeChat 截图、布局分析、参数调优、报告和历史总结。

同目录混合 `package main` 与 `package automation` 已使 `go build ./...` / `go test ./...` 存在已知 mixed-package 阻断。该测试还依赖预先生成的 `wechat_original.png`，不存在时直接 skip（`test/wechat/wechat_visualization_test.go:1-30`），因此不能当作稳定的自动回归。

多个脚本把输入和输出硬编码到 `test/wechat/output/`（`test/wechat/wechat_simple_test.js:7-53`、`test/wechat/wechat_complete_test.js:9-16`、`test/wechat/visualize_regions.js:14-65`）。仅改目录名会让这些脚本和说明同时失效。

### 4.2 包内测试会把生成物写回源码树

`automation/image_layout_visualize_test.go` 直接读写相对目录 `test_images_output/`，创建 `visualized/` 并写 PNG（`automation/image_layout_visualize_test.go:13-20,30-35,81-89,145-154`）。这说明当前 ignored 目录里既有测试输入，也有执行输出。迁移时必须先把“可重建输入”和“需要版本化的 expected”分开；不能把整个目录原样晋升到 `testdata/`。

### 4.3 `fixtures/semantic-exec` 是稳定数据集，但路径耦合很强

`cmd/semantic-maintenance` 默认读取 `fixtures/semantic-exec`（`cmd/semantic-maintenance/main.go:11-18`）；`pkg/operator` 和 `pkg/benchmark` 测试硬编码 `../../fixtures/semantic-exec`，并断言 9 个 scenario 与 9 个 expected（`pkg/operator/semantic_maintenance_test.go:9-18`、`pkg/benchmark/semantic_smoke_test.go:7-40`）。它适合迁为 canonical sample，但必须在同一批次更新入口、测试、runbook 和 Prompt 引用。

### 4.4 replay 与运行产物根已经漂移

`replays/round-01-minimal-loop.json` 的 preflight 使用 `.runtime/`，其余 capture/detect/mirror/compare/decision 仍使用 `artifacts/runs/<run-id>`（`replays/round-01-minimal-loop.json:13-53`）。另一方面，新执行框架和 README 已把 `.runtime/runs/<executionID>` 作为默认产物根（`pkg/execution/artifacts.go:11-31`、`README.md:154-161`）。迁移前必须先确定单一 runtime root 和兼容期限。

### 4.5 `artifacts/` 的名字掩盖了四种生命周期

现有说明把 golden、preflight、bootstrap、正式 run 和 external snapshot 都放进 `artifacts/`，并主张追加保留（`artifacts/README.md:1-17`）。这与目标方案“sample 进 `testdata`、run 进 `.runtime`、文档证据进 docs/archive、外部 clone 进 local reference”的生命周期边界冲突。不能删除该说明来假装冲突不存在，必须按子树逐批迁移并留下旧路径映射。

## 5. 目标分类模型

### 5.1 十类资产

| `kind` | 判定 | Canonical 位置 | Git 策略 |
|---|---|---|---|
| `source` | 产品/平台/app 的手写实现、schema、正式配置 | `automation/`、`cmd/`、`pkg/`、`internal/`、`apps/`、`schemas/` 等既定源目录 | 必须版本化 |
| `package-test` | 单包 unit/contract/integration，能随包运行 | 被测包旁的 `*_test.go` | 必须版本化 |
| `cross-test` | 跨包/app/system 的 smoke、e2e、replay harness | `tests/apps/`、`tests/integration/`、`tests/e2e/`、`tests/replay/` | 必须版本化 |
| `sample-content` | 固定 input/expected/golden/replay 内容 | `testdata/samples/<sample-id>/` | 审核后版本化；必须有 `sample.yaml`；golden/replay 只是 sample 类型，不另建内容根 |
| `eval-metadata` | dataset manifest、label、rubric、threshold，引用 sample ID | `ai/evals/` | 必须版本化；禁止复制样本正文；app 也只能引用 eval/sample ID |
| `runtime-output` | screenshot、OCR、log、diff、report、run bundle、stdout/stderr | `.runtime/<scope>/<run-id>/` | 忽略；有保留期 |
| `knowledge` | active plan/runbook/research/产品与商业分析 | `docs/` 或 `product/` | 按 catalog 版本化；商业/产品资料必须由 product/business approval owner 判定仓库 ACL 是否匹配 |
| `archive` | 不再 active、无需执行的历史材料 | `.archive/` | 可版本化，只读、不参与 active 导航 |
| `local-env/build` | venv、browser profile、cache、tool state、binary、app bundle | `.dev/`、`dist/` 或现有 ignored cache | 忽略；可重建 |
| `external-reference` | 外部仓 clone、镜像、许可资料 | reconstructible clone 在 `.dev/references/`；必要的 versioned snapshot 按内容进入 `testdata` 或经 ADR 进入 `third_party/`；来源记录在 `docs/research/` | clone 忽略；metadata 版本化；snapshot 先过 license/security gate |

`experiment` 和 `quarantine` 不是永久目录，而是正式 lifecycle 状态。任何 `experiment` 必须有 owner、hypothesis、created_at、expires_at、promotion_target；任何 `quarantine` 必须有 owner、reason、sensitivity、expires_at。默认 30 天内由资产 owner 处理，governance owner 负责催办与超期阻断：晋升到上述十类之一、归档或形成删除候选。这样可以处理 `test/locateanything`，而不再增加一个含义宽泛的顶层 `experiments/`。

### 5.2 测试与证据目标树

```text
tests/
├── README.md                       # 测试分层、命令与平台矩阵
├── apps/<app-id>/
│   ├── smoke/                      # 可重复、短时、默认安全
│   ├── e2e/                        # 跨层业务闭环；显式风险等级
│   ├── manual/                     # 人工步骤/探针，不保存运行输出
│   └── tools/<tool-name>/          # 每个 Go CLI 独立子目录；禁止多个 main 平铺
├── integration/                    # 跨包但非 app-specific
├── e2e/                            # 平台级端到端
└── replay/                         # harness；只引用 sample ID

testdata/samples/<sample-id>/
├── sample.yaml                     # owner/provenance/license/sanitization/hash/tags
├── input/                          # 固定输入
└── expected/                       # 固定预期；不得放本次运行结果

ai/evals/
├── cases/                          # sample ID + capability/app + assertions
├── datasets/                       # sample ID 集合；不复制内容
└── rubrics/                        # 评分规则与阈值

.runtime/tests/<scope>/<run-id>/    # 每次运行的图片、log、diff、report
```

包内 unit/contract 测试不搬进 `tests/`。`tests/` 也不再保存 golden 图片、OCR JSON、真实截图或日志。`testdata/` 是版本化内容的唯一源，但不是“所有测试文件的垃圾桶”。

`apps/<app-id>/` 只能在 `app.yaml`、workflow 或 app 文档中引用 eval ID 与 sample ID，不得保存 app-local sample 正文、golden 副本或第二套 dataset manifest。app-specific Eval case 仍进入顶层 `ai/evals/cases/`，通过 `app_ids` 归属；样本内容始终只在 `testdata/samples/`。

### 5.3 `sample.yaml` 最小字段

```yaml
schema_version: 1
sample_id: semantic-exec-browser-backoffice-happy-path
owner: <team-or-person>
status: active # 受 config/governance/enums.yaml 约束
source_type: synthetic | sanitized | external-reference
provenance_ref: <source-record-or-generation-recipe>
license: <spdx-or-internal-policy-id>
license_evidence_ref: <reviewable-license-or-policy-record>
classification: public | internal | confidential | restricted
classification_owner: <stable-owner-id>
review_status: pending | approved | rejected
approved_for_repo: true
approval_owner: <stable-owner-id>
retention_class: transient | debug | golden | regulated
sanitization_method: <required-for-sanitized>
sanitized_by: <required-for-sanitized>
reviewed_by: <required>
reviewed_at: <rfc3339>
content_sha256: <canonical-content-hash>
contains_pii: false
contains_credentials: false
app_ids: []
capability_ids: []
```

只有 `review_status=approved`、`approved_for_repo=true`、`retention_class=golden`、`classification in {public,internal}`、`provenance_ref` 与 license evidence 可解析、`contains_pii=false` 且 `contains_credentials=false` 的 sample 才允许进入 `testdata/samples/`。`confidential|restricted`、未完成 provenance/license 证据、review pending 或 transient/debug 内容必须留在 ignored quarantine/runtime 或仓外受控系统。生产聊天、订单号、姓名、地址、电话、真实账号截图/OCR、cookie/profile 和 token 默认禁止晋升。`classification` 元数据不能替代仓库 ACL；不适合当前主仓读者的商业材料只保存外部文档 ID 和脱敏摘要（`docs/plans/2026-08-30-clawdesk-ai-native-repository-restructure-plan.md:254-265`）。

Owner 的默认责任链固定为：平台源码/包测试 -> package CODEOWNER 或 repository maintainer；app workflow/test -> `app.yaml` owner；sample/eval -> AI Eval owner，晋升另需 security reviewer；产品/商业 knowledge -> product/business owner；历史文档 -> 原领域 owner 或 docs owner。没有 owner 的普通资产由 repository owner 先分派，不得直接批准删除；owner 不明且疑似敏感的资产保持 `CONFLICT + quarantine`，在明确 owner 前阻断移动与提交。`classification_owner` 负责判密，`approval_owner` 负责入仓批准，两者对 confidential/restricted 资产不得由同一人自批。

## 6. 当前路径到目标路径的分类映射

| 当前路径 | 当前判断 | 目标 | 动作 | 必须先满足 |
|---|---|---|---|---|
| 根与 `automation/pkg/**/_test.go` | package-test | 原位 | `KEEP` | 不写固定源码目录；可用 `t.TempDir()` 的输出改为临时根 |
| `main_http_test.go`、`main_script_source_test.go` | 根入口 contract | 随主入口包走 | `KEEP` | root `main.go` 继续保留；若未来入口分拆，必须另立 ADR，不在本计划中移动 |
| `tests/README.md` | 测试策略骨架 | `tests/README.md` | `KEEP` | 补 owner、测试矩阵、平台要求；当前仅定义 unit/golden/replay/gate（`tests/README.md:1-33`） |
| `test/floatmenu.go` | 孤立 prototype，不是测试 | owner 决定 `examples/` 或 `.archive/` | `CONFLICT` | 确认是否仍被使用；无 owner/引用再转 `DELETE_CANDIDATE` |
| `test/wechat/*.js` 与 shell harness | app smoke/e2e/manual 混合 | `tests/apps/wechat/{smoke,e2e,manual}/` | `MOVE` | 逐文件分类，不按 `*test*` 文件名批处理；标注风险 R0-R3、live app、assertion 和输出根 |
| `test/wechat/*.go` 生成/可视化器 | test-only Go main 候选 | 独立保留的二进制 -> `cmd/<binary>/`；非入口测试 helper -> 对应测试 package | `CONFLICT` | 逐文件确认是否仍需独立进程、owner 和消费者；Go `main` 不进入 `tests/apps/**/tools`，多个入口不得平铺同目录 |
| `test/wechat/wechat_visualization_test.go` | 不稳定 cross/app test | package contract -> `automation/`/`automation_test`；黑盒 app test -> 重写到 `tests/apps/wechat/` | `CONFLICT` | 禁止保留 `package automation` 原样搬到另一 import path；输入用 sample ID，输出用临时根 |
| `test/wechat/*.md` | active guide 与历史报告混合 | active -> `docs/research/wechat-vision/`；历史 -> `.archive/reports/wechat-vision/` | `CONFLICT` | 先由 owner 判断 active/历史，再逐文件转 `MOVE`；根测试目录不存阶段总结 |
| `test/wechat/output/**` | input/expected/runtime 混合 | 固定内容 -> `testdata/samples/`；本次输出 -> `.runtime/tests/apps/wechat/` | `CONFLICT` | 默认先 quarantine；完成 provenance/PII/hash 审计后逐文件转 `PROMOTE` 或 `MOVE` |
| `automation/test_images_output/**` | 生成输入、ground truth、HTML、可视化输出混合 | 必要固定内容 -> `testdata/samples/`；其余 `.runtime/tests/automation-layout/` | `CONFLICT` | 默认先 quarantine；证明不可重建后才 `PROMOTE`；同步改测试输出路径 |
| 根 `test_images_output/**` | live app 截图候选 | `.runtime/tests/manual-captures/` | `CONFLICT` | lifecycle=`quarantine`；人工 PII 审核；除非合成且有 provenance，否则不得进 `testdata` |
| `fixtures/semantic-exec/**` | 9 组 Eval/contract cases | `testdata/samples/semantic-exec-<case-id>/` | `MOVE` | 原子批次内更新 command、operator、benchmark、runbook、Prompt 与默认 root |
| `replays/round-01-minimal-loop.json` | replay metadata / sample 定义混合候选 + 旧路径契约 | metadata 可留 `replays/` 或进 `tests/replay/`；固定内容才进 `testdata/samples/` | `CONFLICT` | 先统一 `.runtime` 产物契约并拆清 metadata 与 sample；不得把整文件未经分类直接晋升为 sample |
| `artifacts/tests/**` | direct execution run bundles | `.runtime/tests/execution/<run-id>/` | `MOVE` | 提炼稳定 schema assertions 到测试代码；日志不版本化 |
| `artifacts/browser-stack-*`、`artifacts/playwright/**` | smoke/runtime evidence | `.runtime/tests/browser/<run-id>/` | `MOVE` | secret/PII 扫描；必要的脱敏 golden 另按 `PROMOTE` 审批 |
| `artifacts/fixtures/golden-samples/**` | golden 候选 | `testdata/samples/<sample-id>/` | `PROMOTE` | provenance、license、sanitization、hash、owner 全部通过 |
| `artifacts/dev-html-samples/**` | sample/研究镜像混合 | curated sample -> `testdata/`；研究说明 -> `docs/research/` | `CONFLICT` | 逐文件转 `PROMOTE` 或 `MOVE`；先判断是否持续被测试/CI 使用 |
| `artifacts/bootstrap-round-*` | 决策文档 + test logs | 当前流程仍引用的 completed plan -> `docs/plans/completed/`；一次性报告 -> `.archive/reports/`；log -> `.runtime/` | `CONFLICT` | 逐文件转 `MOVE`；保留结论与 evidence ID，不保留重复日志副本 |
| `artifacts/external/**/repo/.git` | external-reference clone | reconstructible -> `.dev/references/<id>/`；不可重建且需版本化 -> `testdata` 或 `third_party` ADR | `CONFLICT` | 记录 remote/HEAD/license/reference_mode；子 `.git` 默认禁止作为 sample |
| `pkg/http/.runtime/**`、`pkg/http/artifacts/**` | package-local runtime pollution | `.runtime/tests/http/<run-id>/` | `MOVE` | 更新输出根并添加 forbidden-path gate |
| `mac4g:test/locateanything/**` | 独有 experiment suite | 原地冻结；之后按 component 规则拆分 | `CONFLICT` | owner、用途、hash、active/expired、内容分类全部确定 |
| `.archive/**` | 两侧不一致的历史资产 | `.archive/**` | `CONFLICT` | 同路径异 hash 必须人工决定；一致项再 `KEEP`；禁止整树覆盖 |
| 根 `WECHAT_*`、`*_SUMMARY.md`、`*_ANALYSIS.md` | 阶段报告 | active -> `docs/`；历史 -> `.archive/reports/` | `CONFLICT` | owner 决定后转 `MOVE`；root Markdown whitelist 与 docs catalog |
| `.venv-*`、`.playwright-*`、`.hermes/`、`.omx/` | local-env/tool state | `.dev/` 或继续现有 ignored root | `IGNORE` | 无唯一手写源文件 |
| `dist/`、根 binary、`__debug_bin*` | build/debug output | `dist/` 或删除候选 | `IGNORE` | 先证明可重建；debug 残留之后可转 `DELETE_CANDIDATE`；不改变 macOS identity |

## 7. 文件级 manifest：先分类，后移动

两台机器各生成一份独立 manifest。manifest 本身只记录元数据与 hash，不复制敏感内容。

### 7.1 Canonical 存放、格式与脱敏

| 资产 | Canonical 路径 | 是否提交 | 规则 |
|---|---|---|---|
| 原始 host manifest | `.runtime/inventory/<sampled-at>/<host>/manifest.json` | 否 | 可含本机绝对 repo path 和 ignored/local 路径；目录本身 0700；禁止收集文件正文、OCR、env value、remote credential |
| 可提交 host summary | `docs/plans/inventory/<yyyy-mm-dd>/<host>.summary.yaml` | 是 | 只含 repo-relative path、hash、Git 状态、分类、owner、target、decision；路径/用户名/remote URL 必须脱敏 |
| 双机 canonical decisions | `docs/plans/inventory/<yyyy-mm-dd>/canonical-decisions.yaml` | 是 | 逐资产记录 canonical/duplicate/conflict/unique 与批准人；不复制 raw manifest |
| Schema | `config/governance/inventory-manifest.schema.json` | 是 | raw 与 summary 都必须通过 schema；summary 另受 redaction policy 校验 |

Remote URL 必须移除 username、token 和 query；绝对路径只存在 raw manifest。对疑似 secret/PII 的文件只保存 repo-relative path、size、hash 和 scanner verdict，不保存匹配文本。raw manifest 按 runtime retention 处理，committed summary 按计划记录长期保留。

### 7.2 Manifest Schema v1

必填字段固定为：

| 字段 | 类型/枚举 | 条件 |
|---|---|---|
| `schema_version` | integer，固定 `1` | 总是必填 |
| `host`, `head`, `sampled_at` | string；`sampled_at` 为 RFC3339 | 总是必填；summary 不含绝对 `repo_path` |
| `path`, `size`, `sha256`, `git_state` | repo-relative string / integer / 64 hex / enum | file entry 必填；subtree/nested-repo 用 `tree_sha256` 或 metadata hash |
| `kind` | `source|package-test|cross-test|sample-content|eval-metadata|runtime-output|knowledge|archive|local-env-build|external-reference` | 总是必填 |
| `lifecycle` | `active|experiment|quarantine|deprecated|archived|transient` | 总是必填 |
| `canonicality` | `canonical|duplicate|unique|conflict|noncanonical` | 总是必填 |
| `sensitivity` | `public|internal|confidential|restricted|unknown` | 总是必填；`unknown` 阻断提交/移动 |
| `contains_pii`, `contains_credentials` | boolean | file entry 必填 |
| `license_status` | `approved|rejected|pending|not-applicable` | sample/external-reference 必填 |
| `owner`, `classification_owner`, `approval_owner` | stable owner ID | active source/test/sample/knowledge、promotion、敏感内容必填 |
| `references`, `produces_paths` | repo-relative path/ID arrays | 无则为空数组，禁止省略 |
| `action` | `KEEP|MOVE|PROMOTE|ARCHIVE|IGNORE|DELETE_CANDIDATE|CONFLICT` | 总是必填 |
| `target_path`, `batch_id` | string | `MOVE|PROMOTE|ARCHIVE` 时必填；`CONFLICT` 的 `batch_id` 为空并阻断批次 |
| `reference_mode` | `reconstructible-clone|versioned-reference-snapshot|vendored` | external-reference 必填 |
| `expires_at` | RFC3339 | experiment/quarantine/allowlist 必填；默认不超过 30 天 |
| `reviewed_by`, `decision_reason` | stable owner ID / string | 非 `KEEP|IGNORE` action 必填 |

条件规则也进入 Schema/validator：confidential/restricted/unknown 不得 `PROMOTE` 到主仓；nested repo 默认不得作为 sample，只能是 external-reference/local clone，转 `third_party` 必须先有 license review 与 vendoring ADR；`DELETE_CANDIDATE` 必须同时有两侧存在性检查、引用检查、owner 审批和可重建/非唯一证明。

### 7.3 允许动作

- `KEEP`：路径与内容都是 canonical。
- `MOVE`：同一 canonical 资产迁到明确目标。
- `PROMOTE`：runtime/experiment 中的内容经审核成为 sample/knowledge/source。
- `ARCHIVE`：不再 active，但有历史价值。
- `IGNORE`：可重建的 runtime/local/build。
- `DELETE_CANDIDATE`：只有在双机 hash/引用/owner 检查后才可删除；本计划不执行删除。
- `CONFLICT`：同路径不同 hash、同内容多路径、owner 不明或敏感性不明；必须阻断该批迁移。

映射表只能使用这些 action；“原子迁移、先 review、runtime 分流”等额外语义写入 `decision_reason`、`lifecycle` 和 precondition，不再扩展动作词表。

`allowlist` 不是 kind、lifecycle 或 action，而是 gate exception record；最少字段为 rule ID、path/asset ID、owner、approval owner、reason、created_at、expires_at 和 replacement issue。默认最长 30 天，过期自动失效；它不能放行 secret、credential、生产 PII、confidential/restricted sample 或 unique-asset deletion。

### 7.4 双机权威规则

不选“整台机器权威”，而是逐资产选择 canonical：

1. 同路径同 hash：记录为同一资产。
2. 同内容不同路径：选一个 canonical target；其他记作 duplicate，不立即删除。
3. 同路径不同 hash：标记 `CONFLICT`，保留两侧副本并由 owner 判定。
4. 只在一侧存在：默认 `unique`，不得因另一侧缺失而删除。
5. runtime/local-env/build：两侧不要求一致，只要求不含唯一手写源。
6. source/test/sample/knowledge/archive：迁移完成后 canonical manifest 必须一致。

## 8. 分阶段执行计划

### Phase T0：冻结双机 inventory（1-2 天，不移动）

任务：

1. 在本机和 `mac4g` 重新导出 porcelain v2、untracked、governed roots 内的 ignored、nested repo 和 SHA-256 manifest。
2. 将执行当日所有 tracked-modified、untracked、governed ignored 及远端独有资产按第 3.4 节覆盖模式 100% 标注 `kind/lifecycle/action/owner/target`；目录默认值可以继承，但 file-mode entry 必须逐文件展开。
3. 单列 tracked-modified 用户改动，不和目录迁移提交混合。
4. 对 nested repo 记录已脱敏 remote/HEAD/license/reference_mode，不读凭据，不删除 `.git`。

退出条件：

- manifest 覆盖率 100%；`CONFLICT` 可存在，但每个 conflict 有 owner 和下一步。
- 没有 `unknown`、空 owner 的 active source/test/sample/knowledge。
- 两侧 HEAD、测试基线和资产计数均记录 sampled_at。

### Phase T1：锁定测试与路径契约（1-3 天，不搬数据）

任务：

1. 记录当前 package test 矩阵：根、`automation`、`pkg/http`、`pkg/mcpserver`、`pkg/visionrun`、`pkg/operator`、`pkg/benchmark`、`pkg/semanticexec`。
2. 将 `go test ./...` 的 mixed-package 失败保存为已知 baseline；不得把既有失败伪装成迁移回归。`third_party` 若仍处于当前 Go module 的 `./...` 分母，必须保留在 full-tree 结果中；是否进入 governed-roots 矩阵由 repository owner 固化为 path policy，禁止临时排除失败。
3. 建立路径引用报告：`test/wechat`、`fixtures/semantic-exec`、`replays/`、`artifacts/runs`、`automation/test_images_output`、`pkg/http/artifacts`。
4. 为 direct execution、HTTP、MCP、visionrun 固定 contract 与 smoke 命令；上游已有最小双机矩阵要求（`docs/plans/2026-08-30-clawdesk-ai-native-repository-restructure-plan.md:327-345`）。最低字段如下：
   - direct execution：`status,runDir,stdoutPath,stderrPath,scriptSnapshotPath,summaryPath,agentSummaryPath,eventLogPath`；
   - HTTP smoke：`ok,finalStatus,executionId,artifactDir,proofLevel`；
   - MCP：协议版本、tool name 集合、每个 input schema hash、transport=`stdio`；
   - visionrun：`runID,phase,status,artifactRoot,evidenceIndex,decision`；
   - semantic suite：scenario count、expected count、expected failure count、status coverage；
   - cross-host evidence：`host,head,command,result,evidence_id,started_at`。

退出条件：

- 每个迁移源子树都有完整 incoming/outgoing reference 清单。
- 每个已知失败有 command、host、HEAD、error signature 和 owner。
- 没有先搬 `fixtures` 再补路径的计划。

### Phase T2：先收口新产生的运行输出（1-2 天）

任务：

1. 修改测试/脚本默认输出根为 `.runtime/tests/...`，至少覆盖 `automation/test_images_output`、`test/wechat/output`、`pkg/http/.runtime`、`pkg/http/artifacts` 和 `artifacts/tests`。
2. 增加 forbidden paths：包目录内 `.runtime/artifacts`、`test/**/output`、tracked stdout/stderr、browser profile/cache。
3. 更新 `.gitignore` 与 layout audit；已有 ignored 内容先保持，不在同批删除。

退出条件：

- 新执行一次相关测试后，源码/测试目录没有新增 PNG/JSON/log/output。
- runtime output 可通过 run-id 找到，且不被 Git 纳入。
- 对主 `.app` / `dist/Clawdesk.app` 与 `cmd/macos-permission-bootstrap` 记录迁移前后 bundle ID、codesign identity、Info.plist hash 和 TCC R0 probe；目录治理不得顺手改变身份，且在保留可重建证据前不得删除唯一可验证 bundle。

### Phase T3：迁移最小稳定数据集（2-4 天）

先迁 `fixtures/semantic-exec`，因为它小、结构化、已有数量断言和明确消费者。

任务：

1. 为 9 个 case 各创建 `testdata/samples/semantic-exec-<case-id>/sample.yaml`、input 和 expected。
2. 同一提交更新 semantic-maintenance、operator/benchmark tests、runbook 与 Prompt 路径；`cmd/semantic-maintenance` 默认 root 同批切换到新 canonical resolver/root，或只接受显式 `--root`，不得继续隐式指向旧目录。
3. 以 content hash 证明迁移前后 scenario/expected 内容等价。
4. 迁移后删除旧 canonical 路径，禁止兼容复制；如需兼容期，只允许 resolver/参数，不允许第二份内容源。

退出条件：

- 9 input + 9 expected 数量、hash 和行为断言不变。
- `go test ./pkg/operator ./pkg/benchmark ./pkg/semanticexec` 通过。
- `go run ./cmd/semantic-maintenance <new-root>` 通过。
- `rg 'fixtures/semantic-exec'` 只剩明确的迁移记录或 0 个 active 引用。

### Phase T4：拆分 WeChat 测试树（3-6 天）

任务：

1. 对每个 JS/Go/shell/Markdown 标注 `smoke/e2e/manual/tool/knowledge/archive/runtime/sample`。
2. 先消除 Go mixed packages，再移动跨层 harness；每个 test-only Go CLI 使用独立 `tools/<tool-name>/`；package contract 测试回到被测包或改为 `<package>_test` 黑盒测试。
3. 对 output 做 hash/PII/provenance 审计；合成且被复用的 input/expected 晋升 `testdata`，其余进入 `.runtime` 或 archive。
4. 更新 `examples/WECHAT_TESTING_GUIDE.md` 等直接路径引用；生产 workflow 不得以 test/example 为 canonical。

退出条件：

- `test/wechat/` 不再存在；`test/` 最终只允许迁移占位，完成后删除。
- 每个 active WeChat harness 有 owner、risk、platform、assertion、sample IDs 和 output root。
- 同时保存 full-tree `go test ./...` 与 governed roots 测试矩阵；`go test ./...` 不再因 `test/wechat` mixed packages 失败，其他历史/third-party 失败需按 error signature 单独归因。
- `tests/apps/wechat` 中没有运行图片、stdout/stderr 或阶段报告。

### Phase T5：收敛 replay、golden 与 artifacts（3-7 天）

任务：

1. 将 replay content 迁到 sample ID，harness/AI Eval 只引用 ID，并统一 `.runtime` output contract。
2. 对 `artifacts/fixtures`、`dev-html-samples` 按 sample 准入规则逐个晋升；没有 provenance 的先进入 lifecycle=`quarantine`，不自动提交。
3. `artifacts/tests`、browser/playwright/macOS smoke 和 run bundles 迁 `.runtime`；从运行包提炼的是 schema/assertion，不是整包复制。
4. bootstrap 决策文档与日志分流到 docs/archive/runtime。
5. 外部 clone 转 `.dev/references`，主仓只留可审计 metadata。

退出条件：

- `artifacts/` 不再作为 canonical 顶层；若暂时保留，只允许带 owner/reason/expires_at 的 migration allowlist，默认最长 30 天，超期 CI 阻断。
- 版本化 sample 100% 有 provenance/license/sanitization/hash/reviewer。
- 相同内容 hash 的未声明副本为 0。
- `.runtime` 中不存在唯一手写源码或唯一 fixed sample。

### Phase T6：处理 `mac4g` 独有实验与 archive（2-5 天）

任务：

1. 对 `test/locateanything/**` 逐文件拆分：实现 source 按所属平台/app/tool 归位；test harness -> `tests/`；固定内容 -> `testdata/`；共享 prompt/policy/eval metadata -> `ai/`；app-specific 引用 -> `apps/<id>/`；active plan/research -> `docs/`；历史 report -> `.archive/`；output -> `.runtime/`；仍不明确的保持 `CONFLICT + quarantine`。不把整树原样搬到 `tests`。
2. 对 `main_workdir_test.go`、`Makefile`、`.staging-sync`、`docs-copy-placeholder` 分别确认 owner、用途和 canonicality。
3. 合并两侧 `.archive` manifest；同路径异 hash 保留冲突记录。
4. 通过 Git commit/patch 或明确的内容清单同步 canonical 资产，禁止直接 `rsync --delete` 脏工作树。

退出条件：

- 所有远端 unique 资产已晋升、归档、忽略或成为有 owner 的删除候选。
- source/test/sample/knowledge/archive 的 canonical manifest 两侧一致。
- runtime/local-env/build 允许不同，但均符合 path policy。

### Phase T7：根目录与 CI 治理（2-4 天）

任务：

1. 把根阶段报告归 docs/archive；只保留顶层白名单。
2. 启用 blocking path-policy、secret scan、PII/provenance、sample ID/hash uniqueness、dangling reference 和 generated drift 检查。
3. 为 experiment/quarantine/allowlist 检查 owner 与 expiry。
4. 生成测试矩阵和 sample/eval/app/capability 交叉视图，不手工维护第二份事实源。
5. 固化 retention：普通 runtime 14 天；failed/debug 30 天；人工标记证据 90 天后必须复审；experiment/quarantine/migration allowlist 默认最长 30 天。过期即 CI/cleanup audit 失败，例外必须有 approval owner、新 expiry 与原因。
6. 固化 incident contract：severity 固定为 `low|medium|high|critical`；secret/PII scanner owner 维护规则；命中立即阻断；security owner 在继续迁移前完成分级，credential owner 在继续工作前禁用/轮换有效凭据；allowlist 必须有 owner/reason/expires_at，且不得绕过真实 credential/PII 命中。

退出条件：

- 新文件可由决策表得到唯一位置。
- CI 阻断未知顶层目录、forbidden runtime path、无 provenance sample、重复内容和悬空引用。
- 根目录无未纳管报告、图片、log、binary。

## 9. 迁移批次与提交边界

| 批次 | 内容 | 明确不混入 |
|---|---|---|
| `B0-inventory` | 双机 manifests、分类与冲突清单 | 文件移动、删除、源码修复 |
| `B1-output-policy` | 输出根、ignore、forbidden path、回归锁定 | fixture/test 树移动 |
| `B2-semantic-samples` | semantic-exec 原子迁移和全部引用 | WeChat、artifacts、cmd 重排 |
| `B3-wechat-tests` | mixed package 修复、harness/docs/output 分流 | `main.go`/MCP/Go 包边界重构 |
| `B4-replay-golden` | replay/sample/eval 和 artifact 分流 | 远端独有实验批量合并 |
| `B5-mac4g-unique` | locateanything、archive、远端 unique 决策 | 本机 local-env/build 产物 |
| `B6-governance` | CI、catalog、policy、root whitelist | 新产品功能 |

每个提交保持可回滚。tracked 路径移动使用 `git mv` 或等价可追踪操作；untracked/ignored 路径使用迁移前后 manifest diff + content hash 证明来源和目标。每批在同一提交更新直接引用和相应测试；不得创建长期 symlink 或复制旧内容来“兼容”。若需要 commit，遵循仓库 Lore protocol，记录 Constraint、Rejected、Tested 和 Not-tested。

## 10. 验证门禁

### G0 Inventory Complete

- 两侧 manifests 按第 3.4 节 authoritative governed roots 与 coverage mode 覆盖 `tracked-modified + untracked + governed ignored + nested-repo` 的 100%；旧快照数量不作为分母。
- 每个 active source/test/sample/knowledge 有 owner、canonical target 和 action。
- 同路径异 hash、同 hash 多路径、只在单侧存在均有显式状态。
- raw manifest、committed summary 和 canonical decisions 分别位于第 7.1 节的唯一路径，且全部通过 Manifest Schema v1/redaction validator。

### G1 Test Baseline Locked

- 记录并读取以下命令结果，而不是只保存退出码：
  - `go test .`
  - `go test ./automation`
  - `go test ./pkg/http ./pkg/mcpserver ./pkg/visionrun`
  - `go test ./pkg/operator ./pkg/benchmark ./pkg/semanticexec`
  - `go test ./...`（迁移前允许已知 mixed-package fail；T4 后必须通过）
- full-tree 与 governed-roots 两套结果都保存，按 error signature 区分本次迁移、third-party 和已知历史失败。
- shell smoke 记录 host/HEAD/command/result/evidence；macOS 真机动作分 R0/R1，不在分类提交里执行 R2/R3。

### G2 Path and Content Equivalent

- 每个迁移源的 `rg` 引用已更新或进入带期限 allowlist。
- 固定样本迁移前后内容 hash 一致；结构转换另记录 source hash 与 canonical hash。
- 运行产物/接口 contract 至少包含 T1 固定的 direct execution、HTTP、MCP、visionrun、semantic 和 cross-host 字段；不能只比较文件存在。

### G3 Data Safe

- blocking secret scan、PII scan、provenance completeness 和人工复核通过。
- 真实聊天、订单、地址、电话、账号截图、browser profile/token 为 0 个提交。
- nested repo 的 license/commit 已记录。
- secret/PII incident 与 credential rotation 按 T7 owner contract 闭环；allowlist 均有 owner/reason/未过期 expires_at。

### G4 Cross-host Reconciled

- canonical source/test/sample/knowledge/archive manifest 在两侧一致。
- 两侧最小矩阵固定为 `go test .`、`go test ./automation`、`go test ./pkg/http ./pkg/mcpserver ./pkg/visionrun`、`go test ./pkg/operator ./pkg/benchmark ./pkg/semanticexec`、1 个 direct execution smoke 和 1 个 HTTP smoke；Darwin 主机另跑 1 个 R0 UI smoke，并记录主 app/bootstrap 的 bundle identity、Info.plist hash 与 TCC 结果。
- 无 `rsync --delete`、无整树覆盖、无未解释 unique asset 丢失。

### G5 Layout Stable

- package 目录内运行输出为 0。
- `tests/` 只含 harness/说明；`testdata/` 只含受控固定内容；`ai/evals/` 不复制样本。
- 旧 `test/`、`fixtures/`、`replays/`、canonical `artifacts/` 均退出 active namespace，或只有带 owner/expiry 的迁移 allowlist。
- root whitelist、sample uniqueness、dangling refs、path policy 和生成漂移检查全部通过。
- runtime/quarantine/allowlist 均满足 T7 retention；过期 entry 为 0。
- 100% active app/capability Eval case 只引用 sample ID，直接引用 `.runtime` 截图/日志路径为 0。

## 11. 量化验收标准

完成本计划实施必须同时满足：

1. 两台机器 100% 未提交资产进入 manifest；0 个 `unknown`。
2. 100% active 资产有 owner；active 只由 manifest `lifecycle=active` 或受治理 catalog 判定，不能口头指定；100% experiment/quarantine 有 owner、expiry 和 promotion target/reason。
3. 0 个 Go 目录混合多个 package；`go test ./...` 不再被目录结构阻断。
4. 0 个包/测试源码目录接收 runtime PNG/JSON/log/output。
5. 100% versioned sample 有 stable ID、hash、可解析 provenance、license evidence、classification、sanitization、reviewer 和 `approved_for_repo=true`。
6. 0 个相同内容 hash 的未声明 sample 副本；0 个悬空 sample/eval/test/app 引用。
7. 0 个生产 PII、密钥、cookie/profile、真实订单/聊天进入 Git。
8. 100% active WeChat/LocateAnything/replay harness 有类型、风险、平台、assertion、输入 sample ID 和输出根。
9. 0 个根目录随手报告、运行截图、日志和构建二进制未被治理。
10. 100% active app/capability Eval 只引用 sample ID，0 个 Eval/app 直接引用 runtime path 或保存 sample 副本。
11. 本机和 `mac4g` 的 canonical manifest、受影响测试和 evidence 记录均可核验。

这些条件未完成前，本专项只能保持“分类与迁移计划 97.0”的范围内评分；它不能证明目标目录、当前仓库或整体框架达到 95+。现行三对象评分为当前实际 51、下一阶段最小方案 73、长期候选 84；“双机 manifest”和“所有未提交资产有 owner/分类/canonical source/去向”仍是未来冲击 95+ 的必要条件，而不是已经取得的分数。

## 12. 明确否决的做法

1. 否决 `test/ -> tests/` 整树改名：它只改变名字，不解决 mixed packages、manual/report/output/sample 混放。
2. 否决 `artifacts/ + temp/ -> .runtime/` 整树降级：其中含 fixed samples、决策文档、外部参考和可能的唯一手写源。
3. 否决以本机或 `mac4g` 整体为权威：两侧都有独有资产和不同 archive/runtime 历史。
4. 否决在 `tests/fixtures`、`ai/evals`、`apps/*/testdata` 再复制固定样本：只允许 sample ID 引用。
5. 否决先删除 ignored/untracked 再盘点：Git 未跟踪不等于无价值。
6. 否决在目录迁移提交中顺便移动 `main.go`、`cmd`、`automation` 或调整 macOS bundle identity。
7. 否决用无期限 `quarantine`/allowlist 掩盖未分类资产。

## 13. 风险与剩余决策

| 风险/未知 | 当前处理 |
|---|---|
| `test/locateanything` 是否仍 active | 原地冻结，T6 前由 owner 判定；不整体搬、不删除 |
| `test/wechat/output` 哪些是合成输入 | hash + provenance + 人工内容复核，不能仅凭文件名判断 |
| `artifacts/fixtures` 是否都可提交 | 逐 sample 审 license/PII/provenance；默认不自动晋升 |
| external repo 是否需要长期保留 | reconstructible clone 进 `.dev`；需版本化 snapshot 必须过 sample/license gate；正式 vendor 需单独 ADR |
| `.archive` 两侧差异 | 逐文件 manifest 合并；archive 也不能整树覆盖 |
| 运行证据保留期 | T7 硬规则：普通 14 天、失败排障 30 天、人工标记 90 天复审；governance owner 执行 |
| 大型 sample 导致仓库膨胀 | 达到 clone/CI 软条件时评估 Git LFS/对象存储/资产仓，不在本轮默认拆仓 |

## 14. 专家评审停止条件

本计划使用六个独立视角：架构、代码可维护性、测试证据、产品/AI-native、安全治理和批判性反方。评审预算上限沿用 200 次，但不机械凑数；满足以下条件即可提前终止：

- 至少 5/6 专家评分 `>=95`；
- 均值 `>=95`，极差 `<=3`；
- HIGH blocker 为 0；
- 每个 MEDIUM 问题已写入阶段、owner 或明确的阻断 gate；
- 反方专家无法再提出新的“可能丢唯一资产”路径。

### 14.1 第一轮盲审：未通过

第一轮分数为 `91,91,93,93,93,95`，均值 `92.7`，明确没有达到 95+。主要阻断项是：manifest 无 canonical path/Schema/redaction、ignored governed roots 无权威分母、多个 Go CLI 可能再次平铺、sample 准入字段不足、双机最小矩阵和 incident/retention owner contract 不够硬。

Revision 2 已逐项修订：

1. 增加 governed roots 与 file/subtree/nested-repo 覆盖模式；
2. 固定 raw/summary/decision manifest 路径、redaction 和 Manifest Schema v1；
3. 统一 action 枚举、Phase/Batch ID 和 external-reference 两种模式；
4. 固定每个 test-only Go CLI 的独立目录与 package contract 迁移规则；
5. 补 sample classification/approval/retention/license evidence/credential 字段和 owner 回退；
6. 补 evidence 最低字段、双机命令矩阵、macOS identity、incident 与 retention gate；
7. 明确 app/Eval 只引用 sample ID，LocateAnything 每类 component 的 canonical 去向。

Revision 2 必须重新由同六个视角评分；方案分与当前仓库实现分始终分开。

### 14.2 第二轮复评：通过

Revision 2 分数为 `96,96,96,97,97,97`，均值 `96.5`，极差 `1`，6/6 专家 `>=95`，HIGH blocker 为 0。剩余意见都是可直接收口的中低风险细节：root ignored loose files 分母、sample provenance、tree-hash 稳定算法、allowlist 定义、incident severity、Go tool 目标写成目录，以及 `third_party` 在测试分母中的归因。

Revision 3 已把这些非阻断意见一并固化，没有扩大目录或迁移范围。

### 14.3 Revision 3 最终确认：97.0 / 100

| 视角 | 最终分数 | HIGH blocker |
|---|---:|---|
| 架构与双机可逆性 | 96 | 0 |
| Go 代码与可维护性 | 97 | 0 |
| 批判性反方 | 96 | 0 |
| 产品与 AI-native | 97 | 0 |
| 安全与治理 | 98 | 0 |
| 测试与证据 | 98 | 0 |
| **均值** | **97.0** | **0** |

本专项共完成 4 轮、每轮 6 个独立视角，共 24 个实质专家回合：第一轮事实盘点、第一轮盲审、Revision 2 复评、Revision 3 最终确认。最终 6/6 专家 `>=95`、极差 `2`、HIGH blocker 为 0，且反方未发现新的唯一资产丢失路径，已满足预设停止条件，因此在 24 回合提前终止，不机械消耗 200 回合预算。

最终 `97.0` 是本分类与迁移计划的方案分，不是当前仓库实现分。当前实际仓库仍未完成 manifests、迁移、validator、CI 和双机回归，不能据此宣称目录实现已达到 95+。
