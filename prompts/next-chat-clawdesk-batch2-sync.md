# Clawdesk 下一轮续推提示词

你现在接手的仓库是：
- `/Users/a0000/Documents/workspace/clawdesk`

请只基于当前仓库和真实命令结果继续推进，不要重新做大范围历史分析。

## 已完成事实

1. 本地已完成一个基础层 scoped commit：
- commit: `9d298f4`
- message: `feat: add runtime service foundations`

2. 这个提交已经通过定向验证：
- `go test ./pkg/http ./pkg/mcpserver ./pkg/runtime ./pkg/semanticexec ./pkg/execution ./pkg/container ./pkg/feature`
- `go test .`

3. 远端机器 `mac4g` 上的仓库：
- 路径：`~/Documents/workspace/clawdesk`
- 之前核验结果：远端 `HEAD` 原本与本地旧 `HEAD` 一致，无已跟踪独立修改
- 结论：当前机器是代码真相源，`mac4g` 是陈旧副本

4. 当前本地分支状态：
- `master` 比 `origin/master` 超前 1 个提交
- 新提交尚未同步到 `mac4g`

## 当前剩余工作，不要扩散范围

本轮默认先只执行目标 A。只有在目标 A 已完成、并且你已经输出 Batch 2 的精确暂存清单后，才可以进入目标 B；在收到明确继续信号前，不要创建 Batch 2 commit。

优先目标只做下面两件事，默认按 A 再 B 的顺序推进；若 A 未完成，不要提前扩展到与 B 无关的工作：

### 目标 A：同步 Batch 1 到 mac4g

要求：
- 不要同步整棵脏工作树
- 只同步已提交状态 `9d298f4`
- 默认不要处理远端未跟踪文件，除非它们直接阻塞同步或验证
- 同步后在 `mac4g` 上验证：
  - 远端 `git rev-parse HEAD`
  - 远端是否到达 `9d298f4`
  - 远端 `git status --short --branch`
- 除非已先核验远端存在新的已跟踪改动且必须用最小风险方式对齐，否则不要使用 `git pull`、`git reset --hard` 等会影响远端工作区的命令；优先选择可验证、可回退的同步路径
- 远端此前有大量未跟踪文件残留，重点区分：
  - 已提交代码是否对齐
  - 未跟踪垃圾是否仍存在
  不要把这两件事混为一谈

### 目标 B：准备 Batch 2 文档提交

范围只考虑：
- `docs/`
- `docs-user-api/`
- `docs-api/`
- `docs-api-user/`
- `QUICKSTART.md`
- `prompts/PROJECT_HANDOFF_PROMPT.md`
- `docs/maintenance/repository-documentation-map.md`
- `docs/maintenance/local-commit-and-sync-scope.md`

要求：
- `docs/` 是主文档树
- `docs-user-api/`、`docs-api/`、`docs-api-user/` 是过渡/历史目录
- 不要把文档整理扩散成代码改造
- 不要碰 `.editme/` 以外更大范围真相源治理，除非该动作对这次文档提交是必要的
- 未形成精确暂存清单前，不要执行 `git add -A` 或目录级全量暂存
- 如果要形成 Batch 2 commit，先给出精确暂存范围，再做提交

## 已知不要误入的区域

这些留到后续，不要混进当前最小任务：
- `pkg/visionrun/`
- 高层视觉恢复/验证流水线
- 失败中的高级视觉测试
- 大批 `examples/`、`scripts/`、`artifacts/` 清理
- `todo.md` 删除是否纳入版本历史

## 已知文档治理事实

仓库内已有：
- `docs/maintenance/repository-documentation-map.md`
- `docs/maintenance/local-commit-and-sync-scope.md`

请直接把它们当作本轮范围判断依据，不要重写一套平行结论。

## 输出风格要求

1. 先报告你选择推进的是目标 A、目标 B，还是 A+B。
2. 只做最小必要的搜索和命令。
3. 每一步都给出真实仓库/远端状态，不要凭印象总结。
4. 如果形成新的提交或完成远端同步，最后必须明确给出：
- 本地提交哈希
- 远端提交哈希
- 本地剩余未提交范围的大类
- 是否还有阻塞项

## 第一优先建议

默认先做目标 A：
- 先把已验证提交 `9d298f4` 同步到 `mac4g`
- 然后再决定是否进入 Batch 2 文档提交
