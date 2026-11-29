# AI 客服助手客户档案 · 2026-11-20

目标是让客服认对客户、找到最近一次重要沟通、改一项偏好和归档一段聊天。用户打开旧版后反馈「档案线索」「待核实」「提取本店线索」难懂，且页面没有可执行的日常维护流程。

[离线预览](../../examples/ai-customer-support/preview/index.html) · [维护说明](../../examples/ai-customer-support/README.md#客户档案怎么维护) · [虚构 Markdown 样例目录](../../examples/ai-customer-support/fixtures/customer-profiles/)

## 数据与维护决策

| 方案 | 以同一组任务衡量 |
| --- | --- |
| 沿用现有 CRM 和 Markdown 导出 | CRM 能做业务同步，导出适合一次性分享。旧版本的外部编辑结果无法回到应用，直到增加独立回导。 |
| CRM 正文加可回导的 Markdown | 能支持外部编辑，每次回导仍需决定以哪份为准，以及怎样合并编辑、删除和误存。 |
| CRM 提供身份，一客一份本地 Markdown 作为正文 | 本轮采用。店铺人员在本地编辑器更新原文件，客服读取偏好与重要沟通。CRM 姓名、业务标签、备注、订单引用和会话关联仍在业务资料中负责各自职责。 |

客户档案按「店铺 ID、来源 ID、CRM 客户记录 ID」匹配，目录按店铺分开。可见姓名和客户号用于查找，文件名用于在编辑器定位。两个店使用同样的 `demo+t1.md` 文件名时仍会校验店铺。换绑到不同客户记录后，改由新记录的身份读取，本地旧文件仍可由原客户打开。

Markdown 头的三个身份必填。两节可为空。每条偏好和沟通都带日期和来源。偏好只存客户明确表达且下次接待会用到的内容，每个主题留一条当前有效值。重要沟通留承诺、未结事项、需要接班的人知道的下一步，可加必要的短引文或工单编号。已过时的偏好从当前偏好移除，矛盾先问客户。全量聊天、寒暄、推断、与接待无关的个人资料省略。页面退役独立线索、待核实计数、整店提取和网页编辑器入口。

浏览器显式选择一个文件读入快照。外部编辑器负责写盘，重开、刷新和切店后选择文件重新读取。归档时客服选择一条来自当前客户的模拟消息，写要点和沟通日期。摘记包含目标档案身份和消息引用。页面重读后确认本次摘记属于该客户且恰有一条，才显示「已归档」。误贴到另一文件由读回校验指出；磁盘上的误贴在编辑器撤销。原生窗口缺少可信店铺绑定和 Markdown 桥，只呈现未关联空态。真实聊天、后台提取、生产写回和外部传输留待后续。

## 专家讨论

产品客服、信息架构与 UX、数据实现使用同一四题和量表进行独立首评、交叉质询和发布复评。最初原型先显示身份，再显示偏好和重要沟通。读文件、外部编辑、整理聊天分别对应实际操作。

- 产品指出，外部保存失败后仍要接得上本次摘记。保留选中的原话和生成文本，提供「保存后重读并核对」，失败提示修法并保留上次正确显示。
- UX 指出，手动粘贴可能在校验前改错文件，建议在支持写权限的浏览器增加直接写入并校验；同时要求 320px 的错误状态、文字按钮和返回焦点可用。
- 数据指出，浏览器普通文件选择可核对内容身份，无法证明两次选择使用同一磁盘路径，原生可信窗口也没有可用的 Markdown 文件桥。建议先跑通单文件，并独立检查真正的磁盘内容和回读结果。
- 保留手动保存，避免给示例增加持久目录权限与写回。验证归档时生成的引用是否存在，并明确区分应用拒读和外部编辑器中的纠正。目录由人员按店铺管理，页面按客户选择一份文件。

## 四项任务与实际结果

| 任务 | 旧版 | 改版 |
| --- | --- | --- |
| T1 查同名客户和空档案 | 同店 CRM 两条「王小明」可写入 CRM，档案列表仍按聊天昵称搜索，按 CRM 名称找到 0 位，列表没有客户号。 | 同店两条都能搜到，显示 t1、t2 与来源。切换到分店仍能认出同名 t1，并拒读旗舰店同名文件。无文件的 t3 可实际下载空白模板、选中并读取。 |
| T2 找最近重要沟通和来源 | 注入带日期的演示历史后，首条还是最后录入的 11 月 13 日原话，11 月 19 日的 C019 要展开找。 | 11 月 19 日的 C019 直接排在首条，日期和来源与摘要同卡显示。 |
| T3 改偏好并重新打开 | `/bin/ed` 修改导出副本成功，旧页仍读演示历史，只能选历史 JSON。 | 在本地原文件将「辣椒另放」改为「少辣」，同时改日期和来源。重读和整页刷新后再选文件均显示「少辣」。磁盘前后哈希可核对。 |
| T4 从合成聊天归档 | 发送相同来信后，旧档案没有此次内容，运行「提取本店线索」仍未出现。 | 选客户原话、填写回访要点、在本地编辑器保存并重读。另验证实际保存失败、重复粘贴、选错文件和误贴到另一客户文件。修正后只读回一条，两个对照档案字节保持原样。 |

## 验收口径与证据

理解与完成 25（T1 6、T2 6、T3 6、T4 7），维护负担 20（建档 5、外编 8、归档 7），资料最小化 15，溯源与确认 15，隔离 15，窄屏与键盘 10。发布目标高于 95/100，且要实测四题、重复、误贴、跨店和原生空态。

- 基线 SHA-256 `dfc0ada4b055d5bb2b59cdc1ba53082c8b078c1ee98c0054febefa24b482c37e`。保留了变更前字节和同哈希基线的四题实测。旧构建曾得 97 分，题目覆盖展示与审核，未纳入本次维护量表。 [基线结果](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/baseline-task-result.json) · [基线首屏](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/baseline-380.png)
- 发布 SHA-256 `d9a871c397583624436395a58e01ce1737605b06130af69c76aeb763ec8b67f8`。Ego Lite 真实打开用户的 `file://` 路径，使用本地文件选择器和下载，留下 320px/380px、浅色和深色实图。键盘实测选择同名项、Tab 到摘记字段、选中文字、Escape 回到触发按钮。系统剪贴板与其他浏览器未实测。 [浏览器四题及哈希](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/browser-result.json) · [同名列表](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/same-name-380.png) · [摘记已归档](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/archive-verified-320.png) · [保存失败续办](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/save-failed-320.png)
- 在同一发布构建通过业务同步页将会话换绑至同店同名的新客户。新档案为空且拒读旧文件，从列表仍可打开原客户档案，原 Markdown 的哈希一致。 [会话换绑结果](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/rebind-result.json) · [换绑后实图](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/rebound-380.png)
- 从仓库根目录执行公开入口 `./examples/ai-customer-support/scripts/run-desktop.sh`。现有签名 Runtime 与 UI host 构建时间为 2026-11-19 19:02:57，当次 launch 按同一 SHA 加载 HTML。打开原生「客户档案」页，独立 AX 复核 Tab，实窗看到未关联空态。结束后清理当次创建的进程。原生 Markdown 读写与正式全量桌面 gate 未运行。 [原生实窗](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/native-unbound.png) · [窗口与加载证据](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/native-result.json)
- TypeScript 检查通过，`npm test` 344 项通过，含客户身份、模板、日期、外编、错档、重复和读取失败回归。 [测试记录](../../.runtime/tests/ai-customer-support/customer-profile-maintenance/npm-test.log)
