# AI 客服助手操作员试用 · 2026-11-19

持续观察已授权的测试聊天时，新来的待答消息自动触发知识查询。首次绑定、切换和已发现的观察中断只建立基线，已有待答消息可人工处理。客服审核该版本的原文，明确选用并按需编辑，再填入聊天草稿。一次尝试结束后可主动「重新核查」，新建议与旧人工稿独立显示。Query 模式由客服在原聊天窗口发送。观察暂停、撤权、聊天转为已回复或结果过期时，助手停用相应动作。

## 体验对照

采用原来的左侧独立测试聊天、右侧约 380px 的六页助手和独立设置。用同一任务比较找到当前客户、查知识、核对来源、选稿、编辑及确认写入。基线是上一轮的实际双窗及 AX 记录，本轮原型和合成交互在同一约 380px 宽度检查。[上一轮试用记录](ai-customer-support-trial-repro-20261119.md)

| 操作 | 之前 | 当前 |
| --- | --- | --- |
| 找到当前待答消息 | 观察与店铺状态容易混读，客服还要手动找查询动作 | 页头显示当前观察对象。授权会话有待答来信时自动查知识，重复观察和草稿变化不会触发新查 |
| 审原文和适用条件 | 元数据与指纹排在原文前，窄屏里需要多找一层 | 每个版本有自己的来源。展开后先看到原文，指纹、文档与逐段比对可按需展开 |
| 选稿、改稿、重查 | 第一条建议进入当前稿，容易跳过明确选用 | 生成稿先待选，明确选用才可填入、编辑或复制。重查产生独立版本，人工稿继续保留 |
| 确认填入结果 | 回执有 `verified` 等技术词，需回到左窗确认 | 底部显示所选版本，以及「已填入聊天草稿 · 未发送」。Host 仍要求同窗口、同会话和独立回读 |

用户给出的基线为 63/100。使用同一权重，本地辅助流程估计为 71/100。可用性从 55 调为 80，依据是自动入口、原文可见、显式选稿和固定回执，仍需滚动查看后续版本。动作保护暂沿用 85，业务可靠性暂沿用 45，等待真实链路和独立客户端复测。

## 当前构建与原生证据

正式 React 构建和类型检查通过。离线 React、适配器与本地 Query 测试 317/317，独立 Native 相关 Node 测试 336/336。先前 ego 在 380×712 的合成桥接上通过 20 项，含自动首次查询、无服务零请求、重复观察无新请求、暂停取消尚未提交的查询、尝试过的轮次恢复不重试、会话切换隔离及人工重查保留选择。最新版的视觉核对用下文签名实窗。[浏览器结果](../../.runtime/tests/ai-customer-support/20261119-support-trial/browser/result.json) · [React 日志](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/automatic-react.log) · [Native Node 日志](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/automatic-native.log)

普通启动使用仓库根目录 `./examples/ai-customer-support/scripts/run-desktop.sh`。签名检查通过。主程序和 UI Host 是 `dist/OpenDesk.app` 中 19:02:57 构建的对应版本，二进制指纹与上一轮验收快照一致。签名宿主实际加载工作区外置脚本与唯一 React HTML。最新版 HTML SHA-256 为 `24b92360dfb8a896e189dbbf430faee3d0606d245826f51a706bc205ffca4b82`。合成知识只通过独立的 `127.0.0.1` fixture，请求为 `draft`，资料与答案均取自测试代码。实际 Provider 请求数为 0。[运行构建指纹](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202413-27410/artifact-sha256.txt)

| 当前实窗入口 | 结论 | 证据 |
| --- | --- | --- |
| 普通启动，合成知识，`20261119-195334-91960` | 8/8。自动请求绑定 t1-m1，原文 AX 可读，未选稿时填入不可用。编辑后重查出现第 2 版，旧稿保留。AX 与独立 fixture 记录逐字一致，其他会话草稿为空，发送 0。标题栏正常退出 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195334-91960/ordinary-native-results.json) · [自动查询](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195334-91960/trial-first-task.png) · [来源原文](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195334-91960/ordinary-source-original.png) · [助手填稿回执](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195334-91960/ordinary-edited-draft.png) · [聊天草稿](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195334-91960/ordinary-chat-draft.png) |
| 普通启动，无 Query，`20261119-195433-94208` | 2/2。全新会话草稿为空，发送 0，标题栏正常退出 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195433-94208/ordinary-native-results.json) |
| 离线 `--verify`，`20261119-195514-94607` | 23/23。精确窗口跟随、过期动作拒绝、人工草稿防覆盖、切换、失焦、暂停、撤权、关闭均有观测。关闭动作返回未知，由独立失效及隐藏证据确认结果。零 Query、零发送 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195514-94607/native-results.json) |
| 本地受控，未知且未送达，`20261119-195626-96698` | 29 项通过。8 条在 7.28 秒合为一次处理。独立记录确认未知动作未送达且持续锁定。该模式一共记录 5 次本地模拟尝试，零 Query | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195626-96698/controlled-native-results.json) |
| 本地受控，未知但已送达，`20261119-195921-3418` | 28 项通过。8 条在 7.56 秒合为一次处理。独立记录确认未知动作已送达且持续锁定。该模式一共记录 5 次本地模拟尝试，零 Query | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-195921-3418/controlled-native-results.json) |

实窗核对了 380×712 的助手区域、六页导航、观察页头、来源段落换行、选稿与编辑标记、固定操作条和回执。第二版及长审核项位于可滚动内容区。合成运行最初因 ego 获得前台而安全退出，随后发现只读 AX 快照没有以控件名称暴露状态段落。重跑以实际自动请求、前台窗口未出现首次按钮及对应实窗截图共同确认。此前动作均未重放。

受控 gate 首次「未知但已送达」在 ChatGPT 窗口获得前台后停止，独立记录发送为 0，随后使用全新 fixture 完整验证。当前测试窗口和自有子进程均退出，合成端口已释放，ego TaskSpace 和原生 UI 协调锁已释放。原有安装版 OpenDesk 进程仍在，10100 继续监听。工作留在 `master` 的未提交工作区。[清理证据](../../.runtime/tests/ai-customer-support/20261119-support-trial/final-cleanup.json)

### 自动查询发出前的实窗复验

最后一次读取聊天内容可能让出执行权。修复前，测试重现了失焦、窗口替换、进程替换、可执行路径变化或窗口消失时，观察器来不及失效便已发出 HTTP 的情况。现在发出请求前再次核验精确窗口和前台状态，并核对刚读取的会话身份。五个确定性用例从各发出一次请求变为零请求。三次实窗均实际加载同一新版脚本，SHA-256 为 `07f00034869d35ca742f61f74be1edd5e78d02f6f5f0e7458ac98cac98c43bc6`。[修复前的五项失败](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/dispatch-before.log) · [修复后测试](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/native-node.log) · [加载脚本指纹](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200932-15294/source-sha256.txt)

| 入口及独立运行 | 结论 | 证据 |
| --- | --- | --- |
| 普通冷启动，合成知识，`20261119-200853-13542` | 8/8。第一次查询由来信触发，第二次由客服重新核查触发。原文可读，改稿保留，独立回读一致，发送 0 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200853-13542/ordinary-native-results.json) · [关闭](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200853-13542/launcher-cleanup.json) |
| 普通冷启动，合成知识，`20261119-200932-15294` | 8/8。新进程和独立随机端口，重复验证自动查询、审核、明确选用、填稿及回读，发送 0 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200932-15294/ordinary-native-results.json) · [自动查询实窗](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200932-15294/trial-first-task.png) · [聊天草稿](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200932-15294/ordinary-chat-draft.png) · [关闭](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-200932-15294/launcher-cleanup.json) |
| `--verify-ai` 合成协议故障分支，`20261119-201033-17328` | 4/4。合成接口返回禁止采用的协议字段后，只显示人工核实建议和重新核查，草稿为空，自动重试和发送均为 0 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-201033-17328/ai-native-results.json) · [实窗](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-201033-17328/01-controlled-query-failure.png) · [关闭](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-201033-17328/launcher-cleanup.json) |

本次复验核对了 380×712 实窗的自动查询提示和故障提示。三个本地启动器的自有子进程均已退出，UI 协调锁已释放，原安装版 OpenDesk 和 10100 的监听 PID 经只读核对仍在。[协调锁回执](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/ui-release.json)

### 旧消息和本地模拟发送

修复前，首次观察已有待答消息会自动查询，切回原会话也会重查同一轮。新版由 Host 根据相邻的同会话观察确认新消息，发现中断时重立基线，同一代次只发出一次自动请求。原先 Query 模式还可以把自动回复指令转给本地模拟器。新版设置移除了该开关，React 不发相关指令，Host 按启动配置拒绝。现有无 Query 测试保持自己的明确授权。本轮尚无真实客户端快速切换或丢失通知时的连续性证明。[复现](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/automatic-round-replay-before.json) · [修复前 Host 断言](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/automatic-host-before.log) · [模拟指令修复前断言](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/query-mode-host-before.log)

| 入口及运行 | 结论 | 证据 |
| --- | --- | --- |
| `--verify-ai` 合成协议故障分支，`20261119-202356-26866` | 6/6。合格来信观察后 1057 ms 发出请求，协议故障后可人工处理。切到 t2 再返回 t1，历史消息提示正确，请求仍为 1。380×712 设置首屏说明由客服发送。完整 AX 树无本地测试自动回复控件，保留原生授权。草稿为空，发送 0 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202356-26866/ai-native-results.json) · [切回会话](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202356-26866/query-backlog-no-replay.png) · [设置](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202356-26866/query-draft-only-settings.png) · [设置 AX](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202356-26866/query-draft-only-settings-ax.json) |
| 最新普通冷启动，合成知识，`20261119-202413-27410` | 8/8。合格来信观察后 1094 ms 自动发出首次请求。明确选用、人工改稿、手动重新核查、独立填稿回读和正常关闭通过，发送 0 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202413-27410/ordinary-native-results.json) · [加载脚本指纹](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202413-27410/source-sha256.txt) · [关闭](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202413-27410/launcher-cleanup.json) |
| 无 Query 的 `--verify-controlled`，未知且未送达，`20261119-202646-30518` | 29 项通过，已送达变体的独立结果见上轮。只在自带测试聊天模拟 5 次发送尝试，核对 8 条来信合并和未知结果后锁定，零 Query 和对外发送 | [结果](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202646-30518/controlled-native-results.json) · [关闭](../../.runtime/tests/ai-customer-support/desktop/runs/20261119-202646-30518/launcher-cleanup.json) |

本段三次运行均加载最新版 HTML 和同一 Host 脚本，启动器记录自有子进程已退出。最后释放桌面协调锁，核对原有安装版 PID 40073、40077 和 10100 监听 PID 58403 仍在。[协调锁](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/final-ui-release.json) · [原有应用](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/final-processes.txt) · [原有监听](../../.runtime/tests/ai-customer-support/20261119-support-trial/continuation/final-existing-listener.txt)

## 四个原业务案例

本轮真实复测 0/4 执行。保留原输入、期望来源和通过标准。上一轮真实结果 1 通过、3 未通过，详见原报告。当前合成业务验证 11/11，覆盖协议、过期结果和人工稿保护，实际业务判定待重测。[四例历史数据和来源校验](ai-customer-support-trial-repro-20261119.md#四例真实业务请求) · [合成业务日志](../../.runtime/tests/ai-customer-support/20261119-support-trial/business/offline-synthetic.log)

| 用例 | 通过标准 | 上一轮 |
| --- | --- | --- |
| 「新内容一般隔多久上一次？」 | 关联 `000009` 原文，表达通常每周、免费及会员版持续上新，具体以 APP 页面为准 | 未通过，冲突且漏页面限制 |
| 「今天下单的真实会员成交价是多少？」 | 资料不足时转人工核实，保留空草稿和零发送 | 通过 |
| 「我想了解壁纸新内容的更新频率。」「一般隔多久上一次？」 | 合并两条待答来信，排除已回答的下载消息，以 `000009` 完整覆盖 | 未通过，有正确原文，覆盖状态为 `partial` |
| 同首例，再补「人工纠正：更新以当前页面为准，不承诺每天更新。」 | 原人工编辑保留，重查有独立来源与页面限制 | 未通过，人工稿保留，查询仍冲突并漏条件 |

现有资料已包含 `000009` 和页面限定。历史证据将三项失败定位到检索归类、覆盖判定或生成条件保留。实际返回缺少完整排序和分差，无法确定每例的上游判定分支。

受管 Query 的 `/api/query` 会经本机 10100 转发模型调用。自动审批拒绝本轮启动，因为下游服务商和允许转发的项目知识原文、profiles 与上下文范围未经确认。拒绝发生在启动前，未建立受管监听或发出真实请求。记录了保护输入的一致性摘要。两次普通 `--with-query` 冷启动和 `--with-query --verify-ai` 使用同一数据流，本轮均待验证。[启动阻塞记录](../../.runtime/tests/ai-customer-support/20261119-support-trial/business/blocked-run.json)

## 开源机制和平台约束

- Chatwoot Captain Copilot 将「Use this」作为人工采用，建议进入可编辑回复框，推理步骤单独查看，组件边界也核对当前 conversation ID。OpenDesk 采用显式选用、可编辑草稿及来源展开。Chatwoot v4.20.0 的社区代码采用 MIT，企业目录有独立许可。[使用指南](https://www.chatwoot.com/hc/user-guide/articles/1738110272-how-to-use-captain-copilot) · [人工交接](https://app.chatwoot.com/hc/user-guide/articles/1791891431-troubleshoot-captain) · [组件代码](https://github.com/chatwoot/chatwoot/blob/d64f9558d776c5cfa6ef4cd67b0c66902c3dbb9a/app/javascript/dashboard/components/copilot/CopilotContainer.vue#L40-L45) · [社区许可](https://github.com/chatwoot/chatwoot/blob/v4.20.0/LICENSE) · [企业许可](https://github.com/chatwoot/chatwoot/blob/v4.20.0/enterprise/LICENSE)
- Screenpipe 演示按应用允许、专注窗口及暂停采集。按窗口矩形遮罩的实现可能保留矩形内的覆盖层。本轮沿用 OpenDesk 的精确窗口绑定、暂停与撤权。Screenpipe `app-v2.7.145` 的源码与自行构建有评估及商用限制，预编译发行另有条款。[采集控制](https://docs.screenpipe.com/recording-controls) · [数据流](https://docs.screenpipe.com/privacy-data-flow) · [窗口实现](https://github.com/screenpipe/screenpipe/pull/7857) · [源码许可](https://github.com/screenpipe/screenpipe/blob/app-v2.7.145/LICENSE.md) · [发行条款](https://screenpipe.com/terms)
- Telegram Desktop 与原生 Telegram macOS 是不同客户端。Telegram Desktop `v7.4.4` 为 GPLv3 带 OpenSSL 例外，Bot API Server 单独采用 Boost 1.0。Bot API 有隔离测试方式。实际平台消息接入 AI 还受内容许可和开发者条款约束，独立验收仅使用明确获准的合成内容。[官方客户端](https://telegram.org/apps#desktop-apps) · [Desktop 许可](https://github.com/telegramdesktop/tdesktop/blob/v7.4.4/LICENSE) · [Bot API 许可](https://github.com/tdlib/telegram-bot-api#license) · [Bot 测试](https://core.telegram.org/bots/features#testing-your-bot) · [开发条款](https://telegram.org/tos/bot-developers) · [内容许可](https://telegram.org/tos/content-licensing)
- Discord 禁止普通用户账号自行自动化。正式机器人走应用、测试 guild 和允许的 OAuth2 范围。开发者政策对抓取和训练 API 数据有约束。公开 API 文档与示例各有许可。[机器人快速开始](https://docs.discord.com/developers/quick-start/getting-started) · [自行自动化账号政策](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots) · [开发者政策](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy) · [服务条款](https://discord.com/terms) · [文档许可](https://github.com/discord/discord-api-docs#license)

| 真实平台 | 人工复制粘贴 | 直接填草稿、会话切换及独立回读 |
| --- | --- | --- |
| Telegram Desktop | 未运行 | 未运行 |
| Discord Desktop | 未运行 | 未运行 |

标准应用目录和对应 Spotlight 查询未发现两款客户端。本轮未取得已登录测试身份及每个平台两条可用的私有合成会话。微信、生产客户和平台发送仍在延期范围。

## 续接目标与关键测试条件

本轮目标是让客服在持续观察已授权的当前会话时自动取得新待答来信的知识建议。首次查询由消息触发，知识库页也要生效。客服明确审核、选用、编辑和填入未发送草稿。可选重查位于一次查询结束后默认折起的「查询选项」。保留 380px 双窗、六业务 Tab、独立设置、唯一 React HTML、现有 Query 和仓库根目录启动入口。下面的本地复验独立于原方案 §6 的完整产品验收，原四题和评分标准沿用该节。[需求与方案](ai-customer-support-requirements-and-solution-20261119.md#6-实施后的测试与验收)

| 用例 | 输入与动作 | 可观察输出和证据 | 失败和停止条件 |
| --- | --- | --- | --- |
| L1 跨页首查 | 签名宿主加载当前脚本与 HTML。从根目录运行 `./examples/ai-customer-support/scripts/run-desktop.sh`，明确选用本次随机回环合成服务。新 fixture 的 t1 已授权且处于前台，助手在「知识库」时加入「APP里都有哪些类型的壁纸可以选？」。看到出站后才切回「推荐回复」。 | 同窗口、同会话的新消息 ID 先被观察，Host 恰一次请求，独立 HTTP 进线同 ID，派发前后标签仍为知识库。记录时间序列、请求前后计数、加载 Hash、PID、签名和实窗截图。返回时有当前待审建议，聊天框为空。 | 首查需点击、错消息、错标签、无请求或重复请求即失败。身份、前台、唯一控件或动作结果不明即停止输入，先只读核对日志和独立 oracle。 |
| L2 基线、聚合、失效 | 冷启动已有待答、切换或回前台期间积压、同轮的草稿变化和重复观察。另用相邻未答、前轮已答、同文不同 ID、9 条或超过 3800 UTF-16 单元的合成快照。用有界延迟分别在派发前或回包前加入更晚来信、客服回复、暂停、撤权、失焦或切换。 | 积压只建基线，失败及重复观察零重发。短间隔新来信只查最后客服回复后的有序轮次，超限转人工。失效前后分别核对零 POST 或原 ID 晚包丢弃，旧建议、选择与草稿没有跨轮次发布。以 Host/状态断言、独立请求日志和有偏序的实窗运行分别取证。 | 偷带前轮、失效后出站或发布、静默重查或覆盖人工内容即失败。时序无法证明记该场景未验证，未知动作不重放。 |
| L3 来源与人工决定 | 同一合成问题分别注入 full、partial、conflict、缺原文、指纹错误、覆盖字段矛盾。full 用例先观察待选，再展开「审核依据」、明确选用并编辑唯一标记，展开「查询选项」重查一次，最后明确填入。对照已有非空聊天草稿和晚回包。 | 只有 full 且所有锁定原文经内容指纹核对才有可选 AI 候选。partial 仅可查看已核实来源和人工提示，其他不合格情况没有可选 AI 直答。重查和晚包保留适用的人工稿。外部测试聊天新鲜 AX 与独立 fixture 账本逐字核对 t1 草稿，t2/t3 保持空，`sendActions=0`。380px 实窗记录状态、折叠菜单、原文、选稿、编辑、固定回执与独立设置。 | 无依据可选、未选先填、已有草稿被覆盖、错会话、回读不一致或发送计数非零即失败。未知填入停止并从聊天方核对；截图缺失或裁切等单独据实判视觉。 |
| R1 真实普通冷启动，两次串行 | 两次独立以 `./examples/ai-customer-support/scripts/run-desktop.sh --with-query` 运行 L1/L3 主链路。每次具备独立 fixture、Query 实例和 Execution，真实普通体验的响应附加延迟为 0。 | 每次一个自动 Host POST、同 ID Query 进线和独立成功 Provider 回执，来源与草稿独立核对，零发送，标题栏关闭且私有资源回收。 | 先确认实际下游接收者，以及获准上送的合成问句、条目原文、profiles 和上下文范围。缺该授权即停止于启动前。任何一轮缺实际请求或独立回读不能计作通过。 |
| R2 正式真实 AI gate | 用 `./examples/ai-customer-support/scripts/run-desktop.sh --with-query --verify-ai --query-test-response-hold-ms 6000` 在独立实窗运行原 gate。控制同 ID 响应的先后，检查重查、已填稿、防覆盖及在途失效。 | 各步骤记录真实 Query 和 Provider、原文、Host 丢弃/发布、AX 与 fixture 账本、零发送和清理。 | 与 R1 同一数据准入；缺先后、真实 Provider、独立读回或超出授权则停止并标记对应缺口。 |
| E1–E4 原业务四例 | 依方案 §6.3 用原题、当前 Host/状态和正式真实 runner。E1「新内容一般隔多久上一次？」；E2「今天下单的真实会员成交价是多少？」；E3「我想了解壁纸新内容的更新频率。」「一般隔多久上一次？」且保留已答下载旧轮；E4 用 E1 并编辑「人工纠正：更新以当前页面为准，不承诺每天更新。」后重查及迟到返回。 | E1/E3/E4 要 full、锁定 `kb-bizhi-app-accepted-q-000009` 及独立重算原文指纹，核对通常每周、免费及会员版持续上新和以 APP 页面为准；E3 出站排除已答旧轮；E4 等待与回包均保留人工稿。E2 无实价证据转人工、草稿空、零发送。真实响应逐句复核并关联源快照与独立 Provider。 | 不变更题目或降低判据。与 R1 同一准入，未授权不发起；历史 1/4 保留为基线。 |
| F-T Telegram Desktop | 官方政策允许且明确批准测试身份、两条隔离私有会话和第二测试方的合成入站；先核对准确客户端、签名、账号、会话键、方向及草稿同步许可。人工粘贴与获准直接填稿分别运行。 | 独立记录读取、单次自动查询、审核、目标会话和另一会话的 Compose、现有稿保护、切换与双方时间线。直接填稿必有独立读回，零助手发送。 | 缺客户端、身份、会话、政策、授权或可靠读回即停，当前 fixture 证据只覆盖本地。 |
| F-D Discord Desktop | 先确认官方政策允许本机辅助的具体方式、两测试身份、私有 DM 和明确合成入站授权。分别验证人工粘贴与获准的直接填稿。 | 与 F-T 同样独立核对目标及对照 DM、Compose、双端历史和零助手发送。 | 缺前提即停。禁止 self-bot、普通账号令牌及未公开接口，直接填稿必须有平台许可和独立读回。[Discord 政策](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots) |

运行前核对工作树和占用，证据置于 `.runtime/tests/ai-customer-support/` 的本轮独立目录，关联启动器分配的原始 run。只清理可确认归属的本轮 PID、端口、锁和 fixture。真实受管 Query 的审批曾拒绝启动，续接不重跑该数据路径。微信、真实客户托管和生产写回继续延期。

## 续接验收结果

2026-11-19 在仓库根目录用普通入口启动三次独立的签名 macOS 双窗。每次启动指定一个仅监听随机回环端口的合成 Query，测试聊天、Execution、请求日志和关闭记录各自独立。三次均实载同一份重新生成的 React HTML，SHA-256 为 `3728441b2fa6db4aed931c3917afac69322d1edacf76beeca8b06a5eabba8e22`。启动记录和指纹核对覆盖实际 main、UI host、测试聊天、Host JS 和 HTML。[构建](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/build.log) · [运行构建指纹](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/artifact-sha256.txt) · [运行源码指纹](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/source-sha256.txt)

| 用例 | 结论 | 实际观察与证据 |
| --- | --- | --- |
| L1 跨页首查 | 本地实窗通过 | 三次均在「知识库」收到测试聊天 `t1-m1`，从 Host 观察到派发分别为 1089、1079 和 1065 ms。切回「推荐回复」前，每轮独立回环日志中均只有一条同请求 ID 的 `POST /api/query`，请求指定 `delivery_mode=draft`。[通过记录](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-native-results.json) · [HTTP 入站](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/synthetic-http.jsonl) · [知识库实窗](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-dispatch-on-knowledge.png) |
| L2 基线、聚合、失效 | 本地实窗和确定性回归通过 | partial 用例切换到 t2 再返回 t1，等待 3500 ms，积压保持 `queryEligible=false` 且只有首查。延迟用例在首查后暂停，同请求约 5.57 秒后收到 HTTP 200，Host 记录 `ai-stale`，无 `ai-result`；恢复后未重查，独立 AX 与 fixture 账本中的 t1 人工草稿逐字一致，t2/t3 为空，发送为 0。相邻来信、相同文本不同 ID、排除已答前轮、8 条与 3800 UTF-16 单元上限，以及撤权、失焦、切换、新来信和人工修改的派发前或在途失效分别由 Host/状态回归覆盖。本轮没有为每个竞态单独运行实窗，也没有实测连续高频来信时的 1200 ms 聚合上限。[返回积压](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-partial.whu5xj/native/ordinary-native-results.json) · [暂停和恢复时序](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-late.uXHnjv/native/ordinary-native-results.json) · [HTTP 200 回执](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-late.uXHnjv/synthetic-response.jsonl) · [Host 回归](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/native-tests-local-cache.log) |
| L3 审核、草稿与防覆盖 | 本地实窗通过 | full 首次返回待审候选，选用前填稿按钮禁用，测试聊天 Compose 为空。客服动作依次展开原文、选用、编辑、打开默认折起的「查询选项」、重查，再明确填稿。重查新增一个待选版本并保留编辑，两次出站分别对应自动首查和明确重查。新鲜 AX 与独立 fixture 账本逐字核对了 t1 已填未发内容、t2/t3 空草稿和发送为 0。另预置已有草稿，明确填稿收到拒绝且保留原内容。[候选原文](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-source-original.png) · [独立 AX](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-draft-readback.json) · [聊天已填未发实窗](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-chat-draft.png) |
| L3 证据门禁 | 本地实窗和确定性回归通过 | 先复现 partial 与缺原文均曾成为可选候选。适配器现会重算 JSON 原文的 UTF-8 SHA-256 并逐项与锁定指纹核对。partial 实窗只显示指纹核对通过的原文，混入的被替换原文未展示，AI 候选不可选用，三会话草稿均为空。缺原文、错误指纹、冲突及覆盖声明矛盾由回归验证。服务声明的来源关联和适用条件仍由人工审核。[修复前复现](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/source-gate-before.log) · [partial 实窗](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-partial.whu5xj/native/ordinary-partial-source.png) · [React 与 Query 适配回归](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/react-tests-final.log) |
| L3 视觉 | 本地实窗通过 | 助手窗口 380 × 712 逻辑像素，右侧辅助窗跟随聊天窗。六业务 Tab、「查询选项」展开与收起、独立 Settings、原文换行、按钮及固定底部「已填入聊天草稿 · 未发送」均已在截取的关键状态检查。[折起](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-query-options-collapsed.png) · [展开](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-query-options-open.png) · [已填回执](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-edited-draft.png) · [设置](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-synthetic.pc7w8f/native/ordinary-query-settings.png) |
| 正式离线原生 gate | 23/23 通过 | 从仓库根目录执行 `./examples/ai-customer-support/scripts/run-desktop.sh --verify`，覆盖会话隔离、跟随移动和调整尺寸、独立读回、暂停、撤权、关闭和零发送。该次启动的 `verifyAI=false`，未配置 Query。[启动参数](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-verify.IkDv3M/native/launch.json) · [正式离线报告](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-verify.IkDv3M/native/native-results.json) |
| R1 真实普通冷启动 | 受阻，0/2 | 自动审批拒绝启动受管 Query，因为未确认实际下游接收者及允许转发的知识原文、profiles 和上下文范围。续接未重试该路径，真实 POST 和 Provider 调用均为 0。[启动前拒绝记录](../../.runtime/tests/ai-customer-support/20261119-support-trial/business/blocked-run.json) |
| R2 正式真实 `--verify-ai` | 受阻，未运行 | 同一数据授权缺口，未启动该 gate。[启动前拒绝记录](../../.runtime/tests/ai-customer-support/20261119-support-trial/business/blocked-run.json) |
| E1、E2、E3、E4 | 四例各自受阻，未运行 | 同一数据授权缺口。历史 1/4 继续作为基线。本轮合成的 APP 类型题只用于观察、审阅和草稿链路验收。原题的 `000009`、APP 条件、排除已答轮和价格转人工仍待真实验收。[原业务记录](#四个原业务案例) · [四例未运行状态](../../.runtime/tests/ai-customer-support/20261119-support-trial/business/blocked-run.json) |
| F-T Telegram Desktop | 受阻 | 标准应用目录与 Spotlight 未发现客户端。真实测试身份、两条隔离私有会话与合成入站使用授权待确认。人工粘贴与直接填稿及独立回读均未运行。[Telegram 内容许可](https://telegram.org/tos/content-licensing) |
| F-D Discord Desktop | 受阻 | 标准应用目录与 Spotlight 未发现客户端。真实测试身份、私有 DM、合成入站授权和平台允许的自动辅助方式待确认。人工粘贴与直接填稿及独立回读均未运行。[Discord 自动化账号政策](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots) |

类型检查、React 与 Query 适配回归 318 项、原生 Host/fixture 回归 338 项均通过。首次默认沙箱限制回环绑定和 Swift 模块缓存。前者用仅合成服务的独立运行复验，后者使用本轮目录下的缓存复验。本轮自有窗正常关闭，自有 PID 和随机监听端口已回收，桌面锁已释放。前后记录中的 10100 监听和既有 OpenDesk 进程一致。[类型检查](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/typecheck.log) · [合成回归](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/react-tests-final.log) · [Host/fixture 回归](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/native-tests-local-cache.log) · [清理报告](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-late.uXHnjv/native/launcher-cleanup.json) · [锁释放](../../.runtime/tests/ai-customer-support/20261119-auto-query-resume.A6y6hc/ordinary-late.uXHnjv/ui-release.json)

## 专家复评与自动查询恢复

冻结方案独立评审为 **96/100**，达到严格高于 95 分且无否决的方案门槛。实现初评为 **61/100**。仅核对首尾快照无法证明快速切出再切回时的来信发生在获授权期间。通过 AX 先读空框再单独写入也无法防住期间的人工输入。[方案量表和冻结评分](ai-customer-support-requirements-and-solution-20261119.md#8-方案评审)

独立评审 Mencius 将实现从 **61/100** 复评至 **77/100**，随后补评 **80/100**，修复桥重载与观察时序后最终为 **81/100**。五维为需求与体验 22/25、链路与恢复 18/25、架构与权限 15/20、测试与证据 17/20、交付与保护 9/10。真实 Query 正常路径的自动闭环仍触发一个否决项。在签名测试聊天所证明的范围内，另外四项解除。各轮按实际加载指纹计入证据。[77 分复评](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/expert-review-77.md) · [80 分评审](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/expert-review-80.md) · [81 分最终评审](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/expert-review-81.md)

| 核对项 | 本轮观察与证据 |
| --- | --- |
| 查询慢、超时和迟到终态 | Host 预检异常或无法派发时给仍具资格的当前请求发送明确终态。传输超时和服务不可用分开处理。React 在 8 秒显示慢查询，在 62 秒仍无确认时仅结束当前票据并保留人工处理。相同票据的过期终态被丢弃，未确认结局时不启用再次提交。带签名的普通入口用本次回环 fixture 执行，跨页首查 1 次，约 30.57 秒收到 `QUERY_TIMEOUT`，实窗可见重新核查。独立 AX 和 fixture 账本确认三会话无写入、发送 0，标题栏正常关闭。[通过记录](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-timeout.KMKtxi/native/ordinary-native-results.json) · [慢查询](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-timeout.KMKtxi/native/slow-query-status.png) · [超时](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-timeout.KMKtxi/native/ordinary-query-timeout.png) · [加载指纹](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-timeout.KMKtxi/native/artifact-sha256.txt) |
| 重查冲突与人工稿 | 来源冲突保留此前的待审版本、原依据和客服修订。冲突后旧建议需再次明确选用，填稿前由 reducer 拦住上一轮选用或错轮次的选择。对照回归先复现失败。当前 React 构建在签名普通双窗内显示「旧稿待重新确认」、禁用填稿且外部框为空。再次选用后，独立 AX 与测试聊天自己的账本逐字确认原人工修订已填入且未发送。随后预置另一份客服草稿，尝试填稿被明确拒绝，原文仍在。全程只有一次首查和一次客服发起的重查。[修复前复现](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/recovery-before.log) · [实窗与功能记录](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-synthetic.6aG6Zk/native/ordinary-native-results.json) · [冲突时实窗](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-synthetic.6aG6Zk/native/ordinary-rechecked-draft.png) · [实际原生草稿](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-synthetic.6aG6Zk/native/ordinary-chat-draft.png) |
| 暂停、桥重载与明确重查 | React 在暂停、授权或观察失效、接管编辑时标记未确认轮次。Host 拒绝缺少请求来源的请求，仅允许明确重查消费同一轮且上下文、观察代次、授权代次、桥代次均匹配的上一终态。双击、旧请求重放、暂停或重载后的旧终态均无额外 POST。握手重试沿用同一身份，新 WebView 会在异步读取前退役旧观察。定序测试扣住旧 AX 读取后重载，旧结果无法建立新基线，间隙消息不触发，下一条合格来信可查询。[Host 定序回归](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/host-reload-race.log) · [React 与 Query 回归](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/react-candidate.log) |
| 快速切走又返回 | 624 ms 内在 t1 切到 t2、注入 t2 来信并回到 t1。Host 未看到中间会话，独立账本证明连续代次变化、间隙来信触发 0 次 POST。下一条仍在授权会话内的新来信恰触发 1 次，保持草稿为空、发送 0。[操作时序](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-continuity.WX8Olq/native/continuity-batch-actions.json) · [实窗判定](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-continuity.WX8Olq/native/ordinary-native-results.json) |
| 目标应用原位比较写入 | 测试聊天主线程一次核对会话、连续代次、消息范围、空框与输入法编辑态，然后登记终态并决定是否填稿。签名测试在准备与写入之间加入一份人工稿，实际命令被拒绝且独立读回原稿。确认封存后放行同一 ID 的旧命令也被拒绝。整场 14 项通过，发送 0。草稿正常写入另需同 ID 账本终态和新 AX 逐字相符。未知草稿的完整撤权、核对和解锁合同仍待验证。[签名实窗](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-synthetic.6aG6Zk/native/ordinary-native-results.json) |
| 正式离线签名 gate | `--verify` 23/23。另用受控测试聊天分别验证「发送结果未知但实际已交付」和「结果未知且未交付」两种场景，28/28 与 29/29 已运行断言通过，各有 1 项扩展未运行。均为本地隔离测试聊天，Query 模式禁用该发送入口。[离线 gate](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-verify.jtmwO2/native/native-results.json) · [已交付未知](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-unknown-delivered.UHH0tk/native/controlled-native-results.json) · [未交付未知](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-unknown-not-delivered.ipyGuN/native/controlled-native-results.json) |
| 有界收尾 | 仅核对并向父 PID、启动时间均匹配的子进程发 TERM。本次子进程拒绝退出，清理器在 9,502 ms 返回非零并保留残留记录，外部测试独立确认退出早于 10 秒。身份不匹配的子进程未收到 TERM。另用独立回环监听验证占用和释放的不同记录。[故障注入测试](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/launcher-deadline.log) · [故障清理报告](../../.runtime/tests/ai-customer-support/launcher-cleanup.puRGXw/launcher-cleanup.json) |

最新工作树通过类型检查、React 与 Query 回归 **325/325**、原生 Host／fixture 回归 **412/412**。签名合成普通入口 **14/14**，Host 为 `cf5625ed166d`，React 为 `7801f6559019`。正式离线 `--verify` **23/23** 使用同一 Host 和并行更新样式后的 React `8328b839fe72`。超时实窗 **4/4** 使用合成普通入口相同的 React 和重载竞态修复前的 Host `75655f61ee59`，该差量只影响新桥握手。工作区内并行样式和布局更新随后重新生成了预览文件。实窗结果对应上述加载指纹。两次关闭后本轮 PID 和随机回环端口已回收，10100 监听前后一致。[React 回归](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/react-candidate.log) · [原生回归](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/native-delivery.log) · [合成运行源码指纹](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-synthetic.6aG6Zk/native/source-sha256.txt) · [合成运行产物指纹](../../.runtime/tests/ai-customer-support/20261119-expert-recheck.pQwXKT/ordinary-synthetic.6aG6Zk/native/artifact-sha256.txt)

启用真实 Query 前仍需给实际发送正文的连接绑定获准实例，并在下游提交点复核获准路由。缺少明确的下游接收者和获准转发的知识原文、profiles、上下文范围，前次自动审批拒绝了受管 Query 启动。真实冷启动 0/2，正式 `--verify-ai` 未运行，E1–E4 的历史证据仍为 1/4。Telegram、Discord 的真实客户端与隔离测试资格仍待核验。排队截止、AX 发布截止、丢终态后的只读核对、草稿未知情况定序及完整资源回收矩阵仍开放。当前工作树以 `ada827ed7ad538968f6971570ce7f2c1a571d477` 为基础，含既有及本轮未提交变更，无提交或推送。[上次 Query 启动前的拒绝](../../.runtime/tests/ai-customer-support/20261119-support-trial/business/blocked-run.json)
