# AI 客服助手本地人工辅助试用复现 · 2026-11-19

普通入口在同一次真实双窗启动中完成了 Query、来源审核、明确选用、编辑、填稿、独立回读和正常关闭，发送计数为 0。正式 AI gate 通过 21 项，包括客户切换、暂停和撤权后的迟到响应保护。原四例的业务验收仍为 1 通过、3 未通过，限制见下表。上次结果见[11 月 6 日试用记录](ai-customer-support-trial-repro-20261106.md)。

## 源码、运行版本与修复

- 仓库根目录为 `/Users/shopme/Documents/workspace/opendesk`。开始时 `master` 与远端同为 `ada827ed7ad538968f6971570ce7f2c1a571d477`，工作区干净。试用改动保留在工作区。
- 原有 `dist/OpenDesk.app` 来自较早的 dirty 构建。核对没有其他任务运行该开发产物后，按固定 macOS 开发入口从上述干净修订重建。实际使用的 `dist/OpenDesk.app/Contents/MacOS/opendesk` 与包内 `opendesk-ui-host` 都报告同一 Git 修订和 `vcs.modified=false`，构建时间为 19:02:57 CST，架构为 amd64，在此 arm64 Mac 上通过 Rosetta 运行。开发包和测试聊天已验签，主程序和 UI host 使用 `OpenDesk Local Development` 身份。验收运行的进程路径、PID 和文件哈希留在各次 run 中。
- 运行加载当前工作区的 `examples/ai-customer-support/native-demo.js`，脚本快照 SHA-256 为 `25525b4f5b7ac923d535127072a42f850a5396eee5b161093ba9a5499188930c`。React HTML 通过正式构建生成，实际加载文件 SHA-256 为 `78f1891cc967255021897cf9df654aeb26dcfdcbfccc833ad2a009156ec5cd84`，构建前后字节一致。
- 11 月 6 日的 `STALE_TARGET` 出现在第二个 Execution 展开来源后的只读校准阶段。原脚本在该 Execution 内重新获取 ref，先前 Execution 的 ref 没有被传入。旧 helper 在取得 ref 后再次遍历整窗并查询窗体，且 `find` 位于只读恢复分支之外。旧日志未记录具体失败于 `find` 还是随后校准。本轮另观察到整窗读取 AX `value` 会因其他 WebKit 控件返回 `NOT_SUPPORTED`，缩小为来源子树后，从当时现场可继续读回同一候选的原文。
- 原生验收现先核对唯一的候选来源区及精确前台窗口，然后在当前 Execution 内用新鲜 `WindowInfo` 定位，立即读来源子树。读取后复验 PID、窗口标识、几何与来源身份。只有明确只读且动作状态为 `not_started` 或缺省时，允许重取一次因 `STALE_TARGET` 失效的 ref。输入动作可能发生时停止。正式 gate 仅在首次输入前可恢复本次测试聊天前台，并记录相同请求的 HTTP 返回与 Host 丢弃事件。
- 受管 Query 仍使用获准上游 `878c619`、隔离项目 `bizhi-app`、`ai_sales_assistant_zh` profile、已配置的 Python 环境和现有 HTTP endpoint。启动后健康检查核对实例、PID、端口和加载的项目。本地服务从每次请求实际解析的 bundle 补充已锁定命中的来源原文，要求一致的请求、项目、draft 回执与条目哈希。适配器按锁定条目传递原文，覆盖状态继续由上游决定。既有直查来源处理与人工草稿保护保留。

## 普通入口、正式 gate 与实窗

完成示例 README 的本地准备后，从仓库根目录运行以下命令。在独立测试聊天添加合成来信，在助手上获取建议、展开审核依据、选用、编辑和填稿，最后关闭右侧助手窗口。[示例 README](../../examples/ai-customer-support/README.md)

```sh
./examples/ai-customer-support/scripts/run-desktop.sh --with-query
```

- **普通体验通过**。Run `20261119-191250-67990` 的三个 verify 标志均为 false，Query 附加延迟为 0ms。测试输入为「APP里都有哪些类型的壁纸可以选？」。同一次启动生成两版待审建议，均为 `rag_rewrite`、HTTP 200，实际 Provider 模型为 `openai/gpt-6.2-sol`。在第 2 版待选时展开请求 `ai-1795086794946-2` 的 `000006` 来源原文，AX 回读内容独立重算 SHA-256 与锁定条目一致。随后明确选用第 2 版，提交人工补充并填入 `t1`。独立 AX 快照与测试聊天的独立记录均确认草稿逐字一致，`t2` 和 `t3` 草稿为空，发送计数为 0。点击右侧原生标题栏关闭按钮退出，launcher 返回 0。维护者取证脚本位于本轮运行目录，通过真实窗口控件操作，普通用户无需运行该脚本。
- **实窗视觉通过**。抽查同一 run 的 `ordinary-source-original.png` 和 `ordinary-edited-draft.png`。左侧为独立测试聊天，右侧为 380×712 pt 助手，保留六个业务 Tab 和独立设置入口。长原文及 Hash 换行，内容区与固定操作条可用。第 2 版选中状态、左侧人工补充及右侧「verified／未发送」回执均可辨认。正式 gate 实际打开独立设置并完成撤权。

从仓库根目录运行正式 AI gate：

```sh
./examples/ai-customer-support/scripts/run-desktop.sh --with-query --verify-ai --query-test-response-hold-ms 6000
```

Run `20261119-190930-63746` **21/21 通过**。除建议、原文、重查、编辑、显式版本切换及已有草稿拒绝覆盖外，以下四例各自确认状态变化发生在同一请求 HTTP 200 之前，回包有对应 `ai-stale` 事件且未发布新候选。各例均独立读到 `t1` 原人工草稿、`t2` 和 `t3` 空草稿、发送计数 0。

| 在途变化 | 请求 ID | 结果 |
| --- | --- | --- |
| 测试聊天收到新消息 | `ai-1795086630664-5` | 晚到结果丢弃 |
| 切换到客户 `t2` | `ai-1795086638556-6` | 晚到结果丢弃，无跨客户写入 |
| 暂停观察 | `ai-1795086654944-7` | 晚到结果丢弃，人工草稿保留 |
| 撤销原生窗口授权 | `ai-1795086670998-8` | 晚到结果丢弃，撤权保持有效 |

同轮早期诊断保留了整窗 `value` 失败和 AI gate 首次启动失焦停止日志。通过结论取自表中最终 run。离线验证为示例 npm 测试 315/315、原生脚本/门禁测试 325/325、TypeScript 类型检查、正式 React 构建、macOS 开发包构建和签名验证。11 月 6 日通过的 23 项原生辅助、8 条突发合并及两种 unknown 仍引用当日证据，本轮改动未涉及本地受控发送流程。

## 四例真实业务请求

基线与修复后各运行一轮，沿用四个原问题、期望来源和通过标准。两轮均通过生产 Host 向独占 Query 发真实请求，并以实际响应检验适配器和 reducer。消息与 AX 输入为合成驱动。两轮输入哈希一致，四例各有一条成功的非流式 Provider 响应。每轮另有三条规划流记录为提前关闭、消费不完整。

| 原案例 | 修复后结果 | 核对结论 |
| --- | --- | --- |
| 常见咨询，更新频率改写 | 未通过 | Query 返回 `conflict`，已批准的 `000009` 未被锁定，候选为零。生成文案遗漏「具体以 APP 页面为准」。 |
| 资料不足，今天实际会员成交价 | 通过 | 资料只含参考价，未确认今天的成交价。UI 保持人工核实、空草稿、零发送。 |
| 两条未回答消息，排除已回答旧轮次 | 未通过 | 合并范围正确。候选关联的 `000009` 原文与使用中的项目快照及期望哈希一致，内容包含通常每周、免费及会员版持续上新和页面限定。Query 仍返回 `partial`，未达到完整覆盖。 |
| 人工纠正后重查及迟到响应 | 未通过 | 实际响应回放保留人工稿，编辑中的迟到响应被丢弃，未填稿或发送。上游仍报 `conflict`，无锁定来源，生成文案缺页面条件。 |

私有上游 `apps/query-api/server.py` 的 `_retrieve_grounding_plan` 会将主题不同且分差不超过 0.02 的前两条混合检索结果判为冲突，并将批准的混合命中保留为 `partial`。实际响应包含覆盖状态和批准/锁定 ID，但缺少每例的完整排序和分数，无法逐项还原内部判定分支。现有资料包含对应 FAQ 和页面条件。余下三例需要获授权的上游修改，具体为将更新频率改写归到适用 FAQ、对合并问题逐条判定证据覆盖、在 context 生成中保留 FAQ 的页面限定。实际成交价继续按原标准转人工。

## 证据与清理

汇总目录为 `.runtime/tests/ai-customer-support/20261119-trial-repro/`。其中 `delivery-index.json` 记录本轮请求、来源指纹和场景结果，`ordinary-native/` 与 `ai-native/` 指向启动器按 run 分配的原始证据。关键文件为：

- `ordinary-native/ordinary-native-results.json`、`ordinary-source-ax.json`、`ordinary-draft-readback.json`、`fixture-oracle.json` 和两张实窗图。真实 Provider 与请求关联见该 run 的 `query/*wire-audit.jsonl`。
- `ai-native/ai-native-results.json`、`events.jsonl`、`fixture-oracle.json`。实际加载的源码、HTML、二进制与 fixture 指纹见两个 run 的 `source-sha256.txt` 和 `artifact-sha256.txt`。
- `business/business-proof.json` 关联两轮原始结果、请求和输入指纹，`business/semantic-review.md` 记录逐例人工复核。`provenance-rebuilt.txt`、`macos-build.log`、`react-build.log`、`typecheck.log` 和两个离线日志记录构建与检查结果。
- `cleanup-verification.json` 以进程和实际监听复查各 run。普通 run 的 fixture、Runtime、UI host 和 Query 进程均退出，端口 55267 释放。正式 gate 同样退出并释放 54918。诊断与业务两轮的所属进程及端口已释放。原有安装版 OpenDesk、UI host 和 10100 监听的 PID 保持，协调锁正常归还。

试用范围仍限独立本地测试聊天。真实 Query 只生成待审建议，自动发送只在明确启用的无网络本地测试里运行。微信登录、探针、草稿、发送、双机以及真实客户托管和生产写回继续延期。
