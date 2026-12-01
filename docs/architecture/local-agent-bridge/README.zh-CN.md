# OpenDesk Local Agent Bridge

在已授权的 Workspace 中，让 ChatGPT 原对话发起本地 Codex 开发任务，并经 OpenDesk Browser、Native Messaging 和 Desktop Local Agent Service 取回任务结果。Browser 只向原始授权对话投递。

## 合同入口

- [Desktop 主合同](dispatch-queue-contract-r1.zh-CN.md)是唯一权威技术合同，涵盖跨仓库 Native 协议、队列、Codex 执行、Workspace、审批、结果和恢复。
- Browser 关联文档位于 Browser 仓库的 `docs/architecture/local-agent-bridge-r1.3.zh-CN.md`，涵盖可信网页接入、断线补读和回填。[关联文档发布地址](https://github.com/shopable-ai/opendesk-browser/blob/main/docs/architecture/local-agent-bridge-r1.3.zh-CN.md)（待发布）

## 当前状态

两份 R1.3 设计原稿已从原对话的最新版附件核对。2026-11-30 的工作区包含 R1.1 开发实现，其中部分尚未提交。源码可见请求账本、Codex Thread/Turn 调用、Workspace 写入围栏，以及 Browser 请求关联和回填处理。[源码差异与证据](dispatch-queue-contract-r1.zh-CN.md#r11-baseline)

历史阶段报告记录旧加载版本的 `none` 零回填、`full` 拒绝零回填及 `full` 批准恰有一次 `confirmed`。修复版 UI、排队时停止、同 Port 撤权重授、断线持久状态补读和零重放，仍待当前候选独立证据。R1.3 独立 Service 及完整验收矩阵仍属设计阶段。[Browser R1.1 开发验收文档](https://github.com/shopable-ai/opendesk-browser/blob/main/docs/architecture/browser-framework/native-agent-bridge-r1.zh-CN.md)（新增 R1.1 小节在本地工作区）

## P0 顺序

1. 冻结并标识 R1.1 候选，按原请求和消息身份补验排队停止、撤权重授、断线补读与零重放，再复验修复后的回填 UI。
2. 落实 Desktop 独立 Service、共享 Workspace 写入排他性和未知结果恢复，先证明单一执行所有权及断线、关闭 GUI 后的持续执行。
3. 落实静态分派、持久队列与依赖、Git 安全同步和分离的 Codex 动作；验证可信终态控制依赖放行。
4. 接入 Browser 的事件补读、结果读取和 Web Flow 投递映射，用同一候选完成双仓库验收矩阵。
