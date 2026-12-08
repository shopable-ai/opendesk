# ClawDesk 目录评分卡失效记录与当前评分索引

- 日期：2026-08-30
- 状态：Recalculated / 旧 95.8 已失效
- Canonical 评分与证据：`docs/plans/2026-08-30-clawdesk-fact-driven-architecture-review.md`

## 1. 当前结论

| 评分对象 | 当前分数 | 可以说明什么 | 不能说明什么 |
|---|---:|---|---|
| 当前实际仓库 | **51 / 100** | 当前目录、消费者、双机差异和已存在机制的事实成熟度 | 不能被未来蓝图或专项计划抬高 |
| 下一阶段最小方案 | **73 / 100** | 保留根入口、避免空 namespace、按唯一测试/样本/runtime 边界推进的方案质量 | 尚未实施，不能当成当前仓库分 |
| 长期候选方案 | **84 / 100** | 全部未来目录带创建 gate 后的候选方向 | `apps/product/specs/ai/internal/tools/governance` 尚未成为事实源 |
| 测试/资产分类专项 | **97.0 / 100** | 只代表专项计划的分类、manifest 与迁移门禁质量 | 不代表整个仓库框架达到 97 分 |

根 `main.go` 继续保留。它位于根目录不扣分；文件过厚只说明需要抽薄职责，不说明入口必须搬进 `cmd/clawdesk/`。

## 2. 旧 95.8 为什么失效

旧 Revision 4 的 95.8 是历史候选蓝图分，建立在以下已被纠正或尚未实现的前提上：

1. 默认把根 `main.go` 迁入 `cmd/clawdesk/`；
2. 把 `apps/product/specs/ai/internal/core/config/governance/tools` 的完整树视为目标既成事实；
3. 给未实现的 registry、validator、catalog、CI、generated views 和引用图提前加分；
4. 没有充分计入 README、脚本、根包测试、HTTP/Vision/CLI 和 macOS identity 的兼容成本；
5. 没有把本机与 `mac4g` 未收敛资产作为整体方案的硬上限。

因此 95.8 只保留为历史审查记录，不再是实施基线、长期候选分或 95+ 声明。所有依赖该分数的“方案层通过”结论同时失效。

## 3. 当前分项索引

完整证据、分项计算和惩罚规则只维护在 canonical 复审稿的“重评分”章节。当前合计为：

| 维度 | 权重 | 当前实际 | 最小方案 | 长期候选 |
|---|---:|---:|---:|---:|
| 目标分层 / 唯一事实源 | 15 | 6 | 10 | 12 |
| Go / 应用代码边界 | 12 | 9 | 11 | 11 |
| AI-native 可追踪性 | 15 | 8 | 10 | 12 |
| 产品与商业知识治理 | 10 | 2 | 5 | 8 |
| 文件生命周期 | 10 | 5 | 8 | 9 |
| 测试、Eval 与证据 | 10 | 6 | 8 | 9 |
| 安全与 ACL | 8 | 3 | 5 | 7 |
| 生成与 CI 漂移控制 | 8 | 3 | 5 | 6 |
| 迁移可逆性 | 7 | 5 | 6 | 6 |
| 未来拆分准备度 | 5 | 4 | 5 | 4 |
| **总分** | **100** | **51** | **73** | **84** |

## 4. 计分硬规则

- 不给未实施 validator、registry、CI、catalog 或 generated view 加实现分。
- 无真实 owner/canonical 内容/消费者的 namespace 在创建 gate 通过前为 0 分贡献。
- `main.go -> cmd/clawdesk`、`cmd/* -> cmd/tools/*` 等低收益 rename 不得因“行业常见”加分。
- `automation`、`pkg`、macOS identity 和 API portals 的兼容面没有消费者清单时，限制代码边界与可逆性得分。
- 双机 manifest 未收敛时，迁移可逆性封顶为 6/7，任何方案不得被描述为可直接迁移。
- 用户纠正基础假设后，所有依赖该假设的计划、命令和分数立即失效并重算。

## 5. 95+ 的事实门槛

达到 95+ 不能靠继续画目录树。至少要有：

1. 双机文件级 manifest、owner、hash、canonicality 与冲突裁决完成；
2. 测试代码、固定 sample、Eval metadata 和 raw runtime 只有各自唯一源；
3. `artifacts/` 不再与 `.runtime/` 争夺 canonical run root，长期 raw evidence 后端已决定；
4. 至少一个正式 app workflow 完成 owner、风险、回归、sample、policy 与 evidence 闭环；
5. `pkg/internal` 已按包做消费者与兼容承诺审计；
6. Prompt/Schema/Eval/Executor/Acceptance/Evidence 有稳定 ID 和可运行闭环；
7. 产品/商业资料 ACL 与仓外受控存储边界已经落地；
8. 相关 validator/CI 真正运行并能阻断错误，而不只是写在计划里。

这些事实未完成前，当前仓库、最小方案和长期候选都不得宣称 95+。
