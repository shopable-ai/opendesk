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
