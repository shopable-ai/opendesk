# OpenDesk 微信 AI 客服 R2

任务 OD-WECHAT-AI-CUSTOMER-SERVICE-R2 · macOS · 2026-12-15

## 目标树

- [ ] 在指定微信账号识别未读私聊，读取新客户消息，以可信业务资料生成、审核、发送及核验回复，并在重启和异常时避免重复。
  - [x] 本轮交付可复跑的离线 Demo。以模拟窗口和可验证的合成私聊数据生成带知识出处的待审核建议。
  - [-] 真实微信的读取、输入、发送和自动接管作为独立授权验收。本轮无真实微信操作。

## 事实树

- [x] 仓库为 `shopable-ai/opendesk`，本地目录 `/Users/shopme/Documents/workspace/opendesk`。开始时 `master` 在 `ef07b204`，工作区干净。远端 `master` 在 `d098efe6`，四个新增提交只涉及 WX-04 审核模块、17 项测试和基线文档。核对差异后快进，已有脚本沿用。当前交付为本地工作区修改。
  - [x] **窗口、截图和 OCR 已实现，有历史验证。** `window.mjs` 用微信 bundle ID、唯一主窗、前台、尺寸和同窗复查绑定窗口。使用 OpenDesk `page.screenshot`、`ImageColor` 和 Apple Vision 中文 OCR，按窗口区域定位会话与消息。历史 AX 暴露外壳，未确认业务语义。[窗口和页面观察](../../../examples/esp32-usb-hid/wechat/window.mjs) · [只读能力历史](../ai-customer-support-wechat-20261106-readonly.md)
  - [x] **HID、搜索和私信发送已实现，用户确认，有历史回执。** `main.mjs` 分派阶段，`hid.mjs` 桥接同板 C2，`conversation.mjs` 搜索并核对联系人，`messaging.mjs` 发送前复核会话与草稿、落盘凭据、点击一次并检查新出站气泡。原件只复核结构和结论。私聊回执和 L1 实板回执属于各自历史场景。[HID 阶段入口](../../../examples/esp32-usb-hid/wechat/README.md) · [联系人绑定](../../../.runtime/tests/wechat-hid-m1/run.1RswSdLg/contact-verified.json) · [发送结果](../../../.runtime/tests/wechat-hid-m1/run.1RswSdLg/send-result.json) · [L1 实板报告](../esp32-usb-hid-acceptance.md#微信分级验收)
  - [x] **会话和历史读取部分实现。** 角标、选中高亮、标题、方向、历史重叠已有实现及测试。选中会话可结合搜索分区判断类型，其他行类型默认未知。历史脱敏摘要有 9 个会话候选、一条时间标记和一条出站候选，账号、消息实例及历史边界未确认。[列表信号](../../../examples/esp32-usb-hid/wechat/list-signals.mjs) · [消息读取](../../../examples/esp32-usb-hid/wechat/messages.mjs) · [历史脱敏摘要](../../../.runtime/tests/wechat/customer-service-mvp/history.k2RmEwaA/recorded-private-replay-redacted.json)
  - [x] **客服接口已实现，范围不同。** 原生客服 MVP 支持合成审核、填草稿及回读，微信模式展示可见候选。远端新增的 WX-04 接受可信、最新、未读的客户私聊，Query API 适配器核验请求绑定、草稿合同、覆盖状态及知识源摘要。R2 沿 WX-04 接线，复用本地 FAQ 规则作离线知识后端。[原生 MVP 证据](customer-service-mvp.md) · [WX-04](../../../examples/ai-customer-support/desktop/wechat-review.js) · [Query 适配器](../../../examples/ai-customer-support/desktop/query-api-adapter.js)
  - [x] **冻结基线。** 同一复跑范围在加 R2 测试前通过 131 项，含历史相关 HID、客服、Query 和 WX-04 的 17 项。[基线 131 项](../../../.runtime/tests/wechat-customer-service-r2/baseline.tap) · [WX-04 基线](../../../.runtime/tests/wechat-customer-service-r2/baseline-wx04.tap)

## 问题树

- [!] **WX-10–WX-12 缺少真实可信来源。** 红点和气泡提供可见候选。标记清除后仍需知道哪条消息曾未读，客户、会话、消息实例、尾部和草稿也需要独立来源。
  - [?] 历史布局只覆盖受测的微信 4.2.1 浅色、880×640 和 2 倍像素。缩放、主题改变及同名联系人需要新对照。
  - [?] 历史发送成功范围是客户端回读。V3 仍缺少人工许可与对应新来信绑定后的发送及结果验收。
- [!] **WX-13–WX-18 存在异步与重启风险。** 连续追问可有相同文字，查询期间会话和草稿会变化，重启可丢失旧处理器的内存记录。

## 方案树

- [x] 复用窗口和图色/OCR 判定，分两帧回放未读候选与选中会话。可信合成源给出当前窗口、账号、客户、会话和完整未读尾部，再按顺序同当前可见气泡核对。
  - [x] 将同一尾部的连续追问合成一次 Query 请求，审核结果列出原始消息实例及顺序。查询返回后独立读取并复查绑定、上下文代次及整段尾部。
  - [-] 显示名、文字哈希、角标数量和 OCR 行号不足以生成稳定身份。真实 AX 若能证明这些字段，接入后用同一接口重新验证。OpenCV 能改善某些图像信号，当前缺口首先是身份和完整边界。
  - [-] 仅用进程内去重无法抵抗重启。SQLite 单语句声明消息和会话序号上界，测试以同文不同实例、旧尾部和两个进程对照。

## 决策树

- [x] **R2 输出待审核建议。** `observe` 每次给出同次观察的窗口帧与可信数据。可信源提供尾部连续序号、稳定 ID、会话代次、最新边界、未读尾部和当前草稿。同一上下文切出再切回、接管或草稿变动须使代次改变。视觉冲突、遮挡、缺字段或身份不明时交人工。群聊、系统会话、己方最新消息和可信已读状态直接跳过。
  - [x] **检查点先于查询。** 按账号、会话、消息 ID 和会话内序号声明本轮尾部。重复或更旧的尾部返回 `duplicate`。SQLite 仅存 ID 和序号。查询失败、迟到或进程中断后保留声明，由人工核对；自动轮询可继续处理新的消息。独立 Demo 每次使用新的检查点目录。
  - [?] 真正使用时还需上游提供稳定序号和最新边界，验证代次在切换、重登及接管时递增，并设计有证据的人工恢复入口。如果来源只能给可见 OCR，继续只显示候选。

## 执行树

- [x] **V0 搜索与私信发送。** 继承现有代码、用户确认及历史回执。
- [ ] **V1 未读私聊与消息读取。**
  - [x] WX-10、WX-11 合成回放覆盖窗口、消息页、搜索覆盖层、会话和历史区域、未读角标、选中与群聊识别。
  - [x] WX-12 合成回放提取方向、保留实例顺序、核对连续未读尾部与最新边界。历史回放仍为候选证据。
  - [ ] 受控真实账号的可信采集与独立结果对照，待授权。
- [ ] **V2 客服建议与人工审核。**
  - [x] WX-13、WX-14 接入 WX-04，以持久声明抑制重复查询。
  - [x] WX-15、WX-16 本地合成 FAQ 经现有 Query 合同、知识原文摘要校验，生成待审核建议。
  - [x] WX-17、WX-18 CLI 输出等待人工审核，过期响应、知识缺失、人工接管、草稿与异常均可停止当前路径。
  - [ ] 合成链路接入独立审核界面，真实 Query API 与模型调用单独核验。
- [-] **V3 受控回复与独立回读。** 依赖 V1 的真实身份、结果证据和独立授权。
- [-] **V4 持续运行与异常恢复。** 待验证轮询节奏、查询超时、状态保留与人工恢复；群聊回复后续独立验收。

## 验收树

- [x] R2 新增 43 项测试。覆盖未读与选中分离、私聊、群聊、己方消息、身份未知、同文不同实例、重排与缺失尾部、连续追问、知识缺失、查询中上下文变化、人工接管、人工草稿、重复轮询、两个检查点连接和独立进程重启。[R2 测试](../../../tests/wechat/customer-service-inbox.test.mjs) · [R2 TAP](../../../.runtime/tests/wechat-customer-service-r2/inbox.tap)
- [x] 相关回归 174/174，原 131 项全通过。客服示例全套 374/374 和 TypeScript 检查通过。[回归 TAP](../../../.runtime/tests/wechat-customer-service-r2/regression.tap) · [示例套件](../../../.runtime/tests/wechat-customer-service-r2/example-suite.log) · [类型检查](../../../.runtime/tests/wechat-customer-service-r2/typecheck.log)
- [x] Demo 先识别一条未读红点候选，再将两条合成来信生成一条引用 `faq-hours-demo` 的建议。重复轮询与重新打开检查点均返回 `duplicate`。知识查询一次，模型调用、应用写入与发送均为零。[本轮 Demo 证据](../../../.runtime/tests/wechat-customer-service-r2/demo-latest.json)
- [ ] 真实微信未读与最新边界、稳定身份和消息实例、真实 Query/模型、原生审核接线、真实草稿与发送、长时运行均待验收。当前本机 Query 配置和引用路径存在，本轮回放使用无网络的 FAQ 适配，模型状态为未验证。

从仓库根目录运行（Node.js ≥24）。

~~~sh
node examples/ai-customer-support/scripts/wechat-inbox-demo.mjs
node --test tests/wechat/hid-*.test.mjs tests/wechat/customer-service-*.test.mjs examples/ai-customer-support/tests/wechat-review.test.mjs examples/ai-customer-support/tests/ai-query.test.mjs
npm --prefix examples/ai-customer-support test
npm --prefix examples/ai-customer-support run typecheck
~~~

接续优先完成 WX-11、WX-12 的可信读入。准备受控测试私聊的已授权脱敏双帧和独立真值，覆盖角标清除、两条同文消息和切换再切回。先将真值与 [读入合同](../../../examples/ai-customer-support/desktop/wechat-inbox.mjs) 对齐回放，再评估实际只读采集。保留历史搜索和发送证据。
