# 强强 AI 1.5.2 技术归档

2026 年 12 月 6 日，基于仓库内 [Windows 安装包](../qiangqiang-ai-1.5.2-setup.exe)和离线解出的 x64 主程序。安装包、主程序和微信均未执行。

- [主程序静态反编译](static-decompilation.md)收录样本哈希、函数入口、关键指令位置和分支语义。
- [OpenDesk 自研参考](implementation-notes.md)记录业务接入位置、输入契约和端到端验收场景。
- [续研目标与完成条件](continuation-goal.md)记录校验基线、业务覆盖范围和可运行交付标准。
- [OpenDesk 草稿离线接入目标](draft-integration-goal.md)记录接续对话的交付范围、关键测试条件和复跑基线。
- [文本动作与媒体证据](text-action-evidence.md)、[消息路由](message-routing-evidence.md)、[检索与缓存](retrieval-context-evidence.md)和[回答与转人工](answer-evidence.md)给出各阶段的行为依据与恢复深度。

[消息编排入口](reference/customer-support-reference.mjs)组合规则、队列、检索和回答服务。[合成验收](reference/customer-support-reference.test.mjs)提供完整组装示例。只需 Node，从仓库根目录运行。

~~~sh
node --test 'apps/ai-wechat/qiangqiang-ai-1.5.2/reference/**/*.test.mjs'
~~~

Node v24.14.0 上完整运行 **109 项通过**，含原有 34 项回归。测试覆盖规则命中、FAQ 建议、知识不足转人工、索引不可用，以及合并队列、缓存过期和文档展开。前序词法与向量对照另行复跑 14 项。见[完整测试结果](../../../.runtime/analysis/qiangqiang-1.5.2-completion/full-reference-tests.tap)和[前序词法与向量复跑](../../../.runtime/analysis/qiangqiang-1.5.2-completion/prior-retrieval-tests.tap)。

## 前序聊天

| 聊天 | 本归档保留的发现 |
| --- | --- |
| 分析 AI 微信安装程序 (2) | NSIS、Nuitka、CPython、PySide6 技术栈，业务模块及微信原生组件的边界。聊天 ID 为 01a24ba0-aef6-74a3-8a23-cd6dae0c5695。 |
| 逆向强强 AI 1.5.2 客服业务逻辑 | 规则匹配、会话合并与线程池生命周期、检索筛选及分词的机器码证据和参考实现。聊天 ID 为 01a24ba6-926c-71a2-9ba1-bcddac5904ff。 |
| 用 Rea 逆向 Pooon-X | 另一款产品的对照。Pooon-X v3.7.1 采用 PyInstaller 和 Python 3.10，支持关键词回复、模型适配与私聊人工接管。聊天 ID 为 01a24bb1-baa1-7cf2-b8a1-1c81a91e2b16。见[原有实现分析](../Pooon-X_v3.7.1/微信AI客服实现分析.md)。 |
