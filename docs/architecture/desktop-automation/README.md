# 桌面自动化专项架构导航

## 先读方法，需要设计细节时再进入本目录

日常框架与方法集中在 [docs/frameworks/](../../frameworks/README.md)：总体框架 → 任务求解 → 应用分析 → 示范到自动化。这里保存专项模型和设计合同，不要求普通 Recipe 作者逐篇阅读。

[示范到自动化执行方法](../../frameworks/demonstration-to-automation-pipeline.md)是当前唯一主流程正文，第 10 节保留千牛案例。

## 按问题直接进入

| 文件 | 回答的问题 | 什么时候需要读 |
| --- | --- | --- |
| [桌面测量](desktop-measurement.md) | Desktop Measurement 当前产品 / Framework 架构是什么？ | 重构 Measurement 交互、集成 Recorder／快捷键、设计导出与原生验收时；UI / Interaction 的唯一当前 Oracle 是 `apps/opendesk/prototypes/desktop-measurement/ORACLE.md` |
| [桌面测量 Contract Coverage](desktop-measurement-contract-coverage.md) | Current Oracle 的每项能力现在到 Production / Automated / macOS / Windows 哪一步？ | 判断真实完成度、选择下一个 Production Gap、做 qualification 时；禁止再用旧 P0–P4 阶段号代表当前能力 |
| [Action Target Model](action-target-model.md) | 已经知道要操作某个对象后，怎样形成候选、消歧、动作前后条件和安全失败？ | 设计相对定位、候选消歧、动作保护和结果验证时；一般调用先看公开 API |
| [窗口作用域与轻量 Locator](ui-scope-locator.md) | 怎样在同一个窗口内用对象查找、等待、点击和读写目标，并在没有 UI 树时保持视觉路径可用？ | 实施 UI.within／Locator L0、统一三类目标的能力与安全边界时；文末有新对话实施提示词，设计不等于 API 已发布 |
| [Native Accessibility](native-accessibility.md) | macOS AX / Windows UIA 的元素读取、原生动作、引用生命周期、取消和清理怎样闭环？ | 维护 Accessibility 后端、UI 菜单组合或 execution lifecycle 时；脚本调用先看公开 API |
| [结构化界面集合读取](structured-ui-collection-reading.md) | 当前界面里有很多会话、消息、订单、表格行或卡片时，怎样可靠地读成一条条通用数据？ | 设计 list／table／timeline／grid／cards／tree 等重复 UI 的读取、字段归属、多源证据和 VLM 辅助时 |
| [App Adapter Contract](app-adapter-contract.md) | 通用界面事实怎样解释成某个应用的会话、消息、订单等业务对象？ | 封装应用 helper／adapter 或划分通用与业务职责时 |
| [WeChat Adapter & Workflows R1](wechat-adapter-and-workflows-r1.md) | macOS 微信如何复用通用 Runtime，并组织联系人、消息、客服与群聊工作流？ | 研究或实施微信专属 Adapter、业务函数和阶段验收时；本文是架构基线，不代表功能已实现 |
| [App Classification Policy](app-classification-policy.md) | 应用类型怎样影响架构划分与适配范围？ | 选择或设计应用适配方案时 |
| [Agent-first Recorder](agent-first-recorder.md) | 示范采集、Trace、蒸馏、IR、Compiler 与 Replay 怎样组织？ | 明确研究或实施 Recorder／编译路线时；普通 Recipe 不以此为前置条件 |
| [Recorder Semantic Evidence → Recipe Lowering](recorder-semantic-evidence-lowering.md) | `actions.json` 中的 UI Tree target evidence 怎样决定 `UI.tapTexts`、`UI.tapTargets`、低层 API 或 `GENERATION_BLOCKED`，而不把 evidence source 与公开 API 机械绑定？ | 维护 Recorder semantic generator、设计 actions evidence、排查“为什么生成 tapTexts/tapTargets”或扩展 OCR evidence 时 |
| [Recorder 与应用运行界面的共存规则](recorder-app-coexistence.md) | Recorder、普通应用界面、系统托盘和运行中的自动化脚本怎样共存，什么时候提醒、什么时候必须阻止？ | 集成 Recorder 产品入口、处理多个窗口与运行冲突、设计托盘入口和 Recorder 生命周期时 |

### Desktop Measurement 历史资料边界

`desktop-measurement-amendment-2026-09-17.md`、`apps/opendesk/prototypes/desktop-measurement/ORACLE.baseline-*` 以及旧 P0–P4 Prompt / qualification 资料只用于历史追溯和复用工程资产。它们不是 Current Oracle，也不能把“打开即 Freeze / foreground 自动 Reference / 单 currentResult”等旧语义重新带回 Production。当前完成度只看 Contract Coverage。

## 三个容易混淆的问题

### 1. 读取一批数据：看“结构化界面集合读取”

例如当前聊天列表有 8 行，需要知道每一行有哪些文字、图标、状态和来源证据。

核心关系：

```text
AX/UIA + OCR + 截图/布局
→ 界面事实
→ 划分记录
→ 关联记录内字段
→ 检查可信度
→ 通用 CollectionItem[]
→ App Adapter
→ 会话 / 消息 / 订单等业务对象
```

AI/VLM 只在不确定时提出建议，建议必须重新经过结构检查。Collection 核心只处理当前明确观察范围；滚动、分页、跨批去重、结束判断和后续业务流程由 Recipe 负责。

### 2. 已经知道要操作谁：看 Action Target Model

例如业务代码已经选中了“李四”，下一步要在当前界面可靠找到“李四”并点击。

```text
业务对象
→ Target 候选
→ AX/UIA / OCR / 图片 / 相对几何等定位证据
→ 重新解析唯一目标
→ 动作前检查
→ 点击 / 输入
→ 结果验证
```

一次 CollectionItem 的 bbox 不能直接变成永久点击目标。

### 3. “这是什么业务字段”：看 App Adapter Contract

Collection core 只说明“这个 item 里可靠看到了哪些元素”；App Adapter 才解释：

```text
field A → 联系人名称
field B → 最后一条消息
```

或者：

```text
field A → 订单号
field B → 订单状态
```

Recipe 再根据这些业务对象决定下一步怎么做。

## 与实际接口和验证的边界

实际调用以 [Desktop UI API](../../api/desktop-ui.md)、[Accessibility API](../../api/accessibility.md)、[Desktop UI API](../../api/desktop-ui.md#原生菜单选项)、[Geometry API](../../api/geometry.md) 及对应当前源码、类型与测试为准。

设计文档里的 `ObservationBundle`、`CollectionProfile`、`CollectionItem`、`SemanticVisionProvider` 或 `UI.readCollection()` 等名称不自动代表已发布 API。当前结构化集合读取先进行合同、fixture 和 JavaScript 原型验证，再决定是否值得晋级公共 API。

业务对象、授权、步骤交接与成果失效条件见[自动化任务求解方法](../../frameworks/automation-problem-solving-framework.md)。方法阅读不替代业务成功验证；目录调整不代表本目录模型重新通过源码或真机审计。

## 目录与维护规则

本目录的 Target、Collection、Adapter、应用分类与 Recorder 文档继续保留唯一正文；不为集中阅读把技术细节全部搬进 `frameworks/`，也不在两处复制维护。示范到自动化主流程直接引用 [frameworks 中的唯一正文](../../frameworks/demonstration-to-automation-pipeline.md)，不保留旧路径占位页。
