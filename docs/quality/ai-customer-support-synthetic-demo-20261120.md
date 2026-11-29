# AI 客服助手本机双窗演示 · 2026-11-20

## 观看与操作

在仓库根目录 `/Users/shopme/Documents/workspace/opendesk` 运行。需要 macOS、Node、已签名的仓库开发 App 和与源码匹配的测试聊天 fixture，以及现有的桌面权限。运行时使用随机回环端口、固定合成题和合成知识，不启动真实 Query 服务或 Provider。请在桌面空闲时开始。

```sh
./examples/ai-customer-support/scripts/run-synthetic-demo.sh --replay
```

左侧是测试聊天，右侧是助手。回放依次操作两个窗口并保存关键画面。去掉 `--replay` 可自己操作，关闭助手标题栏结束。纯离线体验使用 `./examples/ai-customer-support/scripts/run-desktop.sh`，正式离线验收使用同一入口的 `--verify`。

1. 在助手点击「知识库」。左侧选择「林女士」，在「客户消息输入」粘贴「APP里都有哪些类型的壁纸可以选？」并点「添加客户消息」。停留片刻后回到「推荐回复」。此时应出现一条合成知识建议，左侧草稿仍空。首查由来信触发。
2. 点建议上的「查看来源」，读合成来源及「具体以 APP 页面为准」。明确选用知识建议，再点「编辑」，加上「请以您当前的 APP 页面为准。」，点「完成」。
3. 点「填入聊天草稿」，逐字核对左侧输入框和右侧「已填入聊天草稿 · 未发送」。左侧消息时间线只有客户的来信。
4. 在左侧草稿中换成「客服已有草稿：请保留这段文字。」。尝试再次填入，核对助手阻止覆盖，输入框仍是人工稿。
5. 切到「陈先生」，确认没有林女士的建议。先在左侧留一份独立人工草稿，再添加「动态壁纸和静态壁纸在哪里查看？」。在第二次响应返回前切回林女士。手动体验保留 8 秒观察窗口，回放用关联请求 ID 精确定序。两份稿件分别保留，第二位客户的迟到建议不出现在第一位客户的助手窗口。
6. 用助手标题栏关闭。启动器会打印本次证据目录。回放报告包括独立 AX 草稿读取、fixture 的会话与发送计数、回环请求日志，以及启动器清理结果。

两名客户各一条新来信，预期各自动查询一次，首查按钮操作、Provider 调用与助手发送计数均为零。同轮切 Tab、改草稿、切回历史会话均不得增发查询。

## 本轮实测

从仓库根目录实际运行上述回放命令，签名合成双窗退出 0，控制器通过 6/6。随后在同一入口旁为四个阶段逐窗截取真实画面，复跑也以 6/6 和退出 0 告终。普通启动器以无校验开关的交互模式加载 Host，左侧测试聊天 620 × 712 pt，右侧助手 380 × 712 pt。Swift fixture 与源码指纹匹配，OpenDesk 主程序、助手 UI host 和 fixture 的开发签名均验过。首个通过运行的 HTML 指纹为 `b2674a6d8cb8fda469c05bd4e832803d4182b8360c41e57a3c97b4f375f42d10`。以下数据来自带独立视觉观测的末次回放，实载 HTML 在该轮开始和结束时均为 `e30b0b82f6d664ce5909af7d014489521d28e557e19aea4435bae68f09418ce5`。更早一次在回放期间遇到并行生成物变动，末尾指纹检查返回非零。 [签名](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/signatures.log) · [加载配置](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/native/launch.json) · [指纹](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/native/artifact-sha256.txt) · [加载文件末检](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/loaded-files-after.log)

| 回放检查 | 结果与证据 |
| --- | --- |
| 首次跨 Tab 自动查询 | 停在知识库时从观察来信到自动请求 948 ms，建议在后台返回。回到推荐回复后只有一条待审建议，草稿仍空。首查按钮操作 0。[回放断言](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/results.json) · [独立进线](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/ingress.jsonl) |
| 来源、选择与编辑 | 打开「来源原文」，核对合成资料限定语。选用、人工编辑后，填稿前独立读取仍为空。[来源 AX](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/source-ax.json) · [填前 AX](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/03-after-edit-before-fill.json) |
| 显式填稿与独立读回 | 新鲜外部 AX 和独立 Swift fixture 的会话草稿逐字一致，内容为「您可以在 APP 内查看动态、视差、视频循环和静态高清壁纸。 请以您当前的 APP 页面为准。」恰一次助手写入，零发送。[填后 AX 和 fixture 记录](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/04-filled-compose.json) |
| 人工稿保护、切客户及迟到 | 第二位客户从观察来信到自动请求 943 ms。先切回第一位客户，再按第二次请求 ID 放行 HTTP 200。Host 报 `ai-stale`，没有发布对应候选，两位客户的人工稿均保留，第三位客户为空。全程两次回环请求、零 Provider、零发送。[响应](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/query-responses.jsonl) · [末次 AX 和三会话记录](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/06-after-late-compose.json) |
| 关闭与清理 | 标题栏正常关闭。自有主程序、助手窗口、测试聊天和回环服务退出，端口 53539 已释放。签名前台测试外的 OpenDesk 进程及 10100 监听记录前后一致。[窗口与进程](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/windows.json) · [原生清理](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/native/launcher-cleanup.json) · [回环清理](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/launcher-cleanup.json) |

代码、实际加载和功能已验证。逐窗以各自真实 window ID 截取，按原尺寸并排，可核对导航、来源段落换行、聊天输入及底部操作。桌面原图中，系统 `CoreServicesUIAgent` 的「OpenDesk UI 已不能再打开」提示遮住助手顶部，**整桌面视觉验收未通过**。保留原始画面，未关闭归属未证实的系统窗。 [看来源](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/separate-window-evidence/03-source-pair.png) · [填稿未发送](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/separate-window-evidence/04-explicit-fill-not-sent-pair.png) · [保留人工稿](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/separate-window-evidence/05-human-draft-protected-pair.png) · [迟到隔离](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/separate-window-evidence/07-late-result-isolated-pair.png) · [桌面原图](../../.runtime/tests/ai-customer-support/synthetic-demo.t5durp/native/04-explicit-fill-not-sent.png)

TypeScript 检查通过。React、桥、Query 和业务断言 81/81，Host、fixture 和清理 269/269，新合成交互协议 1/1。测试架构总审计仍报告既有 Go 测试台账差异和缺失的 `tests/runtime-api/single/window-app-watch.js`。[TypeScript](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/typecheck-final.log) · [React 回归](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/react-targeted.log) · [Host 回归](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/native-targeted.log) · [合成协议回归](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/synthetic-adapter-regression.log) · [架构审计](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/test-architecture.log)

纯离线正式入口 `./examples/ai-customer-support/scripts/run-desktop.sh --verify` 从仓库根目录另跑一次，退出 0，23/23，零 Query、零发送。包括原生消息、窗口跟随、跨会话草稿保护、独立读回、暂停、撤权和关闭。该轮独立启动，加载的 HTML 指纹为 `e30b0b82f6d664ce5909af7d014489521d28e557e19aea4435bae68f09418ce5`。无开关的纯离线手动体验和合成手动体验本轮未单独实跑。 [离线配置](../../.runtime/tests/ai-customer-support/desktop/runs/20261120-003239-75207/launch.json) · [离线结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261120-003239-75207/native-results.json) · [离线清理](../../.runtime/tests/ai-customer-support/desktop/runs/20261120-003239-75207/launcher-cleanup.json)

## v11 定向验收台账

冻结的 v11 SHA-256 为 `598b2284a93058ff1708e23321292e6e42a1e813ab2105d5bc115f181453a326`，方案原评分 99/100，既有独立实现评分 81/100。正文和分数保持原样。正式故障入口探测 `run-desktop.sh --verify-ai --test-ai-fault draft-race` 在启动前退出 2。 [冻结基线与评分](ai-customer-support-requirements-and-solution-20261119.md) · [正式入口探测](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/formal-fault-entry.log)

| 项目 | 本轮可核对的范围 | 正式签名资格 |
| --- | --- | --- |
| D1a 排队后丢派发 ACK | 正式场未跑。缺实际排队屏障与指定桥帧丢弃轨迹。 | 受阻 |
| D1b 排队到期 | 正式场未跑。缺同一票据的排队闸与可控时基。 | 受阻 |
| D1c 终态丢失 | 定向回归覆盖部分旧票据和恢复状态。四种实际桥终态组合未跑。 | 受阻 |
| D1d HTTP、AX 和发布超时 | 定向回归覆盖传输异常及旧结果失效。此前签名 HTTP 超时 4/4 为历史结果。本轮未跑完整真 HTTP、`X/U` 边界和失联组合。 | 未验 |
| D1e 本地对端替换 | 本轮合成端实际绑定随机回环端口。现有正文入口是普通 HTTP，缺实例 pin、同连接首写和接收账本。 | 受阻 |
| D1f 下游路由漂移 | 本轮固定回包的 Provider 调用为零。缺实际出站闸和双 sink 的授权对照。 | 受阻 |
| D1g 首写前切换与观测时序 | Host 回归覆盖前台、进程、窗口、会话失效及部分排队变化。缺与 `H/K/L` 共序的 Runtime 首写及独立取证。 | 受阻 |
| D1h 分阶段数据撤权 | 正式场未跑。缺独立数据代次、阶段传输裁决和权限通道断开的对照。 | 受阻 |
| D1i 收件绑定 | 正式场未跑。缺双向验身、真实字节与连接/凭证的原子消费。 | 受阻 |
| D2 来源与填稿 | 来源校验、目标原位比较、人工作稿保护和部分封存行为已有回归。实际 UI 成功提交、回执消费、同实例槽定序及版本化核对解锁缺完整正式证据。 | 部分覆盖，完整矩阵受阻 |
| C 跨页、晚到、原生保护和剪贴板 | Host 与 reducer 有部分确定性回归。原生视图开放/关闭、系统失焦单帧、两类剪贴板提交暨撤权缺共同裁决与独立瞬态探针。 | 部分覆盖，正式资格受阻 |

## 补充验收对照 · 剪贴板在提交后单独撤销数据权

这份补充与冻结的 v11 和原评审分数分别保留。用相同签名构建和实际生产路径，对「复制所选回复」和含 AI 来源的「复制交接摘要」分别执行。仅用隔离测试剪贴板和合成稿。先校准独立探针能捕获一次完整替换和短暂变化，同时记录原哨兵的字节、格式和版本。

1. 保持同一前台会话、轮次、桥、来源版本和有效观察 epoch。人工点击，记录动作 ID、冻结载荷与数据授予代次。
2. 若实际后端分开接收提交与完成，扣住**原写的真实完成**。从实际后端和独立探针确认本次不可撤回提交已发生。单独写入数据授予撤权 `K` 并等待权威确认。观察权继续有效，正常异步通知仍扣住。
3. 释放同一写入，独立确认它恰完成一次，目标剪贴板为准确的原选编稿，实际成功帧或完成结果若迟达界面入口也不能产生当前成功或旧操作资格。同动作重传与旧授予产生的新 ID 均为零新增提交，零回滚、零 Compose 写入、零粘贴、零发送、零 Query。
4. 配对保持数据授予到完成，同挡点恰一次准确替换、恰一可见成功。再配对将 `K` 提前至实际不可撤回提交前，要求原哨兵字节、格式和版本保持，零替换和零成功。若经审查实载后端确为不可分割，保留一次原生裁决的实现证据，并运行 `K` 先赢及已完成后扣住旧发布的两组对照。
5. 缺实际后端、独立 `K` 或完整探针时记录受阻。当前原生 fixture 使用 `NSPasteboard.clearContents()` 加 `setString`，Host 的复制授权只有观察状态，桥载荷也没有数据授予代次。普通桌面剪贴板未参与本轮测试。

离线探针复用实际 Host 拷贝函数并在 AX 替身内确定性分离模拟写入与完成。观察撤权对照只写一次且不发布成功。仅撤销独立模拟数据授予时当前 Host 仍报告 `copied`，复现缺口。这个结果证明现行 Host 未消费独立撤权信号，真实系统剪贴板的阶段和显示资格仍受阻。[离线对照](../../.runtime/tests/ai-customer-support/synthetic-demo-regression.PhdACQ/clipboard-after-commit-probe.log)

## 真实验收前置条件

真实 Query 普通冷启本轮 0/2，正式新版 `--verify-ai`、真实 E1–E4、Telegram Desktop 和 Discord Desktop 均未运行。真实 Query 的两次普通冷启和正式新版 `--verify-ai` 需要 D1a–i、D2 和 C 的签名合成资格，以及本次实际 Query 实例、下游接收者/路由和数据授予。批准范围需覆盖会传送的知识原文、profiles、编译上下文和检索片段，并具备实例及实际接收端的独立证明。E1–E4 按 v11 原题、原项目与原来源执行，历史 E2 是唯一通过的业务例。Telegram Desktop 和 Discord Desktop 分别核对客户端、隔离测试账号及私有会话、平台许可、稳定会话身份与独立草稿读回。Discord 禁用 self-bot 和用户 token。
