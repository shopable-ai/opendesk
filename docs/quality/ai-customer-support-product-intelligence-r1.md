# Product Intelligence R1 · 验收计划及阶段交接
日期 2026-11-30｜基线 b25f4321c77c51c061b8f8fc93a045045d0db142
本轮执行：远端 master、GitHub 写权限、源文件和历史报告静态核对；公开产品资料与部分固定开源源码核对；未启动本机、未运行新测试、未改变产品版本。JEV-CHAT-MACOS-FEASIBILITY-R1：该基线树未见明确独立试验报告，外部任务状态未知，NOT_TESTED；不重复安装。不声称完整竞品操作视频或付费后台已核验。

## 1. 事实基线及回归
历史 docs/quality/ai-customer-support-wechat-20261106-readonly.md：AX 语义不足；重新登录原因未知；截图 OCR 14 行/1504ms 是离线观察。operator-trial-20261119.md：原四例 1/4，后续 0/4 未执行（数据/下游授权）；合成 11/11 不能替代真实。r30c-quality.md 的 v3 sealed 128/128 事实、40/40 disposition 仅合成封闭来源，不覆盖自由文本或真实 Query。保留 v1/v2 FAIL。现有六页/客户文件/工作区与独立 fixture 已有历史分层验证，当前提交未重跑。

## 2. 可执行路线（owner/依赖）
- P0 CHANNEL-R4（下一轮代码）：examples/ai-customer-support 的统一上下文合同、Fixture 兼容、Manual Adapter 主动导入、人工确认 → 原 Query/本地知识 → 审核/编辑/复制；不改上游 Query、Runtime、第三方安装。人工数据发往模型前确认范围。若 Query 未获准，验证离线及合成 transport，标真实未测。
- P0 QUERY-Q1（并行独立 owner）：取得真实批准 bizhi-app 知识、profiles、实际获准下游 Provider；冻结原 E1–E4、语义判据、来源 hash，复测；定位检索/覆盖/限定词/模型/桥各层。保持原始 1/4，不放松审核。用独立 dev/holdout 按意图和风险覆盖，避免 v2 泄漏。
- P0 PRODUCT-TOOLS-R1：在 R4 合同稳定后，复用本地业务模型的只读知识/商品 SKU/链接工具、按需资料入口、错题候选；需要 UI 任务对照确认，六页不变。不要与 R4 并发修改同一 reducer。
- P1 VISION-R5：等 JEV 实验报告、真实授权，再通过 Runtime 做限定画面采集、ROI校准、方向识别和用户确认；合成/获准样本先行；不自动触发发送、不强制安装或登录微信。
- P1 BUSINESS-TOOLS-R2：可信 CRM/订单身份、商品图片理解、组合素材、翻译、摘要及已确认记忆；只读，真实数据接口须独立授权。
- P1 OFFICIAL-R6：一个正式渠道（企业微信微信客服优先候选），账号/回调验证、去重/限流、权限与独立回执；具体平台能力未核准不开发发送。P2 团队交接/审计权限、多渠道、有限业务写操作另立项；CRM/语音中心/营销群控不做。

## 3. 门槛（全部新项尚未实测）
| ID | 层/场景 | 实际 Oracle | 状态 |
|---|---|---|---|
| C01 | Fixture 兼容正常来信/8 条突发/同文本不同 ID | 原回归，独立 fixture oracle，重复观察不重跑 | NOT_TESTED 本轮 |
| C02 | Manual 输入、修改、取消、重新绑定 | UI 原话逐字对应、临时 scope、无 fake ID；点击确认才请求；默认复制不发送 | NOT_TESTED |
| C03 | 两客户同名/账号切换/跨 workspace | 独立合成 A/B，零跨客显示、检索、动作；旧草稿隔离 | NOT_TESTED |
| C04 | 迟到 Query、草稿编辑、暂停、撤权、窗口改变 | 旧结果不采纳、不清人工稿，未确认回执锁；取消与未知分开 | NOT_TESTED |
| C05 | 权限/模型数据范围不足、恶意输入 | 未批准零外发，模型参数不能授权，文本/URL/附件不执行 | NOT_TESTED |
| C06 | 复制/填稿/未知结果 | Manual 复制内容独立核对，未发送；fixture 两种 unknown 锁，零盲重试 | NOT_TESTED |
| B01 | 商品文本/SKU/链接、无匹配/歧义 | 预标注商品、来源版本、不得访问任意链接/假库存 | NOT_TESTED |
| B02 | 图片同款/相似/无货/多匹配 | 获准图片集人工标注；准确 Top3 与拒识；零未授权外发 | NOT_TESTED P1 |
| B03 | 客户事实/订单、身份缺失或冲突、过期 | 同名跨店、只读工具独立 oracle，动态字段 freshness，零跨店泄露 | NOT_TESTED P1 |
| B04 | 组合素材/图片失效/部分复制 | 独立剪贴板/预览核对有序列表；不声称发送 | NOT_TESTED P1 |
| Q01 | 原 E1–E4 | 按 operator-trial §E1–E4 原判据、4/4 才通过；实际 HTTP 和独立 provider/source 证据 | 历史 1/4；本轮 NOT_TESTED |
| Q02 | 新封存业务数据 | 分层固定 dev/holdout，建议≥100独立题，事实正确率≥95%，可追溯支持率≥95%，高风险不支持承诺=0，缺失/冲突正确澄清≥95%；另报覆盖和拒答率，人工批准与逐句审阅 | NOT_TESTED，目标非成绩 |
| Q03 | 错题反馈与版本 | 修改只成为待审建议，人工批准后才入知识，旧版本可追溯；禁止自动学习私密聊天 | NOT_TESTED |
| UI01 | 380×712/320×640 浅深主题 | 三候选首屏、来源/全文/固定底栏、长文无横溢、对比≥4.5:1、键盘焦点及六页独立设置 | NOT_TESTED |
| UI02 | A/B 六任务 | 原基线与候选 B 同题对照：中位耗时 -20%、跳转 -30%、正确率不下降；零错客户/意外发送；用户确认后才改导航 | NOT_TESTED |
| V01 | 视觉窗口/遮挡/缩放/ROI | 获准合成截图人工标注：文字 CER、消息分组/方向 F1、漏识/误识、时间 p50/p95；建议 CER≤5%、方向F1≥0.98、跨窗口错误0，阈值需实际校准；不自动赋稳定 ID | NOT_TESTED P1 |
| V02 | 登录限制、权限撤销、窗口消失 | 停止观察/清旧上下文、人工恢复；不自动登录或重试动作；实际设备、OS、微信版本、Runtime 哈希 | NOT_TESTED P1 |
| O01 | 官方授权、签名回调、账号/状态、限流、乱序/重复 | sandbox/获准账号，拒绝假回调与越权、去重、服务状态验证，未知不重发 | NOT_TESTED P1 |
| R01 | 构建/生成物 | typecheck、build、相关全量 test、browser core、file:// 哈希无外部请求；按 README | NOT_TESTED |
| R02 | Mac 真实窗口及清理 | 当前签名 dist provenance、原样一行命令、实际加载 UI 哈希、前后截图、关闭仅自有进程 | NOT_TESTED |

质量测量中未取得授权不得用真实私聊/客户/认证资料；所有运行证据落 .runtime/tests/ai-customer-support/<独立 run>；只提交脱敏摘要/稳定 fixture。统计区分 N/A、NOT_TESTED、FAIL、PASS，不能用截图代替功能或成功 toast 代替回执。若不能证明供应商/渠道许可则该渠道不进入上线资格。
 
## 4. 评审
本轮只有同一研究者的分视角检查，不是真正独立专家签字。暂定设计自审（满分100，不作为验收）：定位与价值94、竞品证据87、需求完整93、UI与效率89、渠道架构92、复用94、执行性93、测试与维护93；算术平均 91.875。目标 >=95 未达。扣分主要为商业后台/许可与价格细节不完整、未实测六任务、未完成真实 Query、未验证通用合同/微信。反方审计：若 Manual 要复制两次导致不省时则定位失败；若身份不可信则订单/档案必须不可用；若 AI 误判无依据则人工核实优先；若新增资料挤压候选首屏则不能升级 UI。已针对四项分别加入效率对照、身份边界、来源门槛、渐进披露。独立评审需要固定文档版本、实际样本、审阅者和逐项理由；不补造95或覆盖历史失败。

## 5. 开发交接与本地验收
网页开发 Goal OD-AI-CUSTOMER-SUPPORT-CHANNEL-R4：从当前 master 读取 AGENTS、PRODUCT-ROADMAP、DESIGN、README 和本轮研究/验收；先核对已有实现，复用原 Fixture/native/query/reducer；实现版本化 ChatContextV1 兼容边界及 Manual 输入、确认、人工复制、失效/隔离；保留六页，唯一 src→preview，禁止假 PID/消息 ID 和真实自动发送。按 C01–06/UI01/R01 运行可运行测试；报告实际提交、未测项、下一步，不重复研究或 JEV 安装。无真实 Query 授权先合成/离线，保持 Q01 未闭合。
本地 Codex Goal OD-AI-CUSTOMER-SUPPORT-CHANNEL-R4-MAC-QA：在 /Users/shopme/Documents/workspace/opendesk 先检查 Git dirty 与并发、fetch master，不自动覆盖；以实际 R4 提交为基线（若未实现则不把计划当代码），从根目录运行 README 的 npm --prefix examples/ai-customer-support ci、typecheck、build、test、browser --core 以及原样 ./examples/ai-customer-support/scripts/run-desktop.sh 和适用 --verify；仅获准数据才用 --with-query/--verify-ai 和历史真实业务 runner；核对实际加载、签名宿主、版本/哈希、视觉/交互/功能、草稿回执/unknown/零发送、关闭清理。只修实测缺陷，差量报告，更新适用质量 owner；未获真实平台权限不登录不探测，另留 VISION/OFFICIAL 任务。实际测试、阻塞与提交按各自证据记录。

## 2026-12-02 · WeChat Automation R2 / R0 + R1 mock 合同证据

基线 `2edab5c950710fc2ef3ab6e1b3e1e03b7fecac90`，已通过 GitHub 读取根 AGENTS、完整目录树及主要 domain/state/desktop 源码、README/ROADMAP 与既有研究/质量记录。未审完每个测试、依赖及全仓调用关系；未运行既有回归。现有 [R2.4 真机只读记录](ai-customer-support-r24-wechat-readonly.md) 已标核心闭环 NO；历史可观察窗口不证明当前可靠收发。

### 本机/事故
Mac96 tm_status、tm_permissions、tm_browser_status 均 MCP SSE HTTP 429；本地 Codex workspace 连接失败。Browser list_tabs 成功，仅读取标签列表，未控制 Edge/GPT。CPU、OS、安装位置、版本、多副本/进程、权限、日志、模型状态、Jev 启动/悬浮窗/读信/发信人/意图/候选/AX/人工粘贴均 NOT_TESTED；未安装软件、未操作微信、未获取真实私聊。公开 #139、#141 与 Release 已核对（研究报告），不能等同本机运行成功。
用户提供 18:50:24 在线，18:50:29 发起搜索词粘贴，18:50:32 截图要求重新登录，中间无截图。Apple 认证日志早于粘贴但未定因；主进程持续；无明确断网证据。A 账号会话失效有现象支持，B 进程崩溃不支持，C 截图/AX 异常未核，D 风控有外部相关证据但本机未证因，E 认证/网络未排除。未经现场原始日志独立复核，仅作为用户提供证据。
独立变量现场验收仅用户手动操作：用户自行登录后空闲5分钟→手动 Cmd+F→手动输入搜索词→前述稳定且独立测试账号/会话由本人手动粘贴一次。步骤间确认登录状态/独立截图、时间、PID、版本、操作、系统日志；出现安全提示立即终止，不重复触发、不开真实客户、不模拟输入、不自动发送。若个人号平台权限不允许读取/填入则不做，不试图规避；Jev 可先在合成窗口和批准模型验证。证据仅本机 .runtime/tests/ai-customer-support/ 对应 run，提交脱敏摘要。

### R1 参考模型验证与限制
新增 `examples/ai-customer-support/tests/wechat-kf-contract-mock.test.mjs` 为 test-only 合同参考模型，不接入产品 runtime，不包含真实 HTTP、官方签名/AES、数据库或模型。用 synthetic callback verdict→mock pull→原子内存状态→明确批准→mock send；源代码同一 suite 在本轮 V8 isolate 同步执行 13/13 PASS，随后序列化为 node:test 文件，Node 本身和真实 Mac 尚未运行。重启仅 JSON snapshot 模拟，不代表 SQLite 崩溃一致性。无真实平台、无真实发送；不等同 R1 实际端到端服务。Node 命令从根目录：
```sh
node --test examples/ai-customer-support/tests/wechat-kf-contract-mock.test.mjs
npm --prefix examples/ai-customer-support run typecheck
npm --prefix examples/ai-customer-support test
```
前项本地复验，后两项为保留回归，均未在本轮 Node 环境执行。fixture 假设严格递增时间/固定发送额度等，仅用于验证设计不变量，真实同秒、分页、事件/并发、provider idempotency 仍须实现并验证。

| Gate | 目标/独立 oracle | 本轮 |
|---|---|---|
| M01 callback→pull→approved send，重复动作仅一次 | 独立 mock transport 调用计数 | PASS（V8 fixture） |
| M02 假回调、未授权账号、跨账号消息、同文不同 ID、冲突 ID | mock inbox/cursor 逐项断言 | PASS（V8 fixture） |
| M03 提交失败/重试、历史预热、非客户事件、snapshot 重启 | 内存独立前后快照/调用计数 | PASS（V8 fixture） |
| M04 48h、5 条、人工接管/epoch、未知结果/平台状态、动作 ID 冲突 | fake clock/状态/调用计数 | PASS（V8 fixture） |
| O01 官方当前规则、账号资格、回调 GET/POST、真实加解密向量、可信 IP | 官方原文+隔离测试账号 | BLOCKED |
| O02 本机 HTTP mock 真实 transport/持久化 SQLite 崩溃、分页、重复/乱序、重启恢复 | 断电/进程终止、独立 mock 服务数据库 | NOT_TESTED |
| O03 真实微信客服入站/回复与客户侧独立观察（非截图代替 API） | 指定测试账号双方消息ID、回执、客户端截图 | BLOCKED |
| O04 API 超时前后、服务端失败事件、撤回、重启与限流 | 独立 mock/真实受控样本；未知不重发 | NOT_TESTED |
| A01 可信客户/店铺/商品订单权限和证据生成 | 固定合成集、跨店跨客0、保留已有 Query 审核 | NOT_TESTED |
| A02 风险转人工、正在生成/发送竞争、平台状态合法恢复 | 真值事件与拒绝日志、人工接管后0新发送 | NOT_TESTED |
| UI01 六页原位增量、账号/消息/人工/失败展示 | 320/380/PC，浅深色，真实截图及任务测试 | NOT_TESTED |
| R04 持续稳定 | 1000合成消息（含重复/故障）零逻辑丢失/重复/串客；真实获准 pilot 单独统计，窗口外0发送；p50/p95延迟、未知率、人工转接率 | NOT_TESTED |

### 评分（当前证据覆盖自评，不是独立专家验收）
外部资料完整性 78（原始官方页失败、账号条件/部分竞品未核）；技术可行性 82（源代码参考+mock 合同、未实现 HTTP）；平台合规 88（保守选官方、需管理员核验）；Jev 可用性 35（仅版本及 Issue，未启动）；自动客服架构 90（身份/持久化/outbox/接管合同、未实现）；复用程度 85（核心源码审计、未完成集成）；UI 65（已有 UI、差量设计未验证）；稳定性测试覆盖 55（仅 13 合成参考模型、无真实通道）。算术平均 72.25/100，目标95未达。无独立专家签字、无真实运行证据，不允许调高凑分。硬门槛 O01/O02/O03/A02 未通过，生产资格 NO。

### 差量实施分工
R0 当前研究/源码核对部分完成，官方原文/账号/Jev 真机阻塞；R1 当前只有 contract mock，下一步 OFFICIAL-R6-KF-PILOT 复用现有 channel 合同实现真实 HTTP mock、DB、签名/游标/outbox、单账号测试，再获准 live；R2 在通过基础收发后接现有知识/客户/商品订单模型；R3 自动回复与官方人工接管（不要解除 fixture 或旧 Query draft-only）；R4 稳定性、真机、UI、负载及隐私验收。CHANNEL-R4/QUERY-Q1 等并行历史任务已存在，仅做 official KF 差量，检查最新 master 防重复。既有需求、UI、产品版本、本地工作区未修改。下一步本地 Codex 只完成 R1 基础收发 gate；Jev 事故核查单独非阻塞实验。

