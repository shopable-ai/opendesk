# GOAL：Cross-App Voice Buffer R2 本机真实验收与定向修复

原始目标：手机定稿文字明确未写入时，接收器进程内保留；提示词快捷栏仅一个麦克风按钮显示段数，用户点击复制完整原文，永不自动粘贴或发送，复制不清空。仓库 shopable-ai/opendesk，唯一 master，本地 /Users/shopme/Documents/workspace/opendesk。接续以包含本合同及上述实际实现的提交为基线，读最新 master，检查本机 git status、并行 R1.3 改动和 AGENTS.md。已完成源码和网页 V8 逻辑测试，不重复架构研究或重写框架。

1. 先按仓库现有构建流程重建 Runtime 与配套 native host（竖栏容量已从 81 同步为 82）；不要用旧版二进制宣称满库兼容。运行 Go toolbar 模型与 FloatingWindow 边界测试、Node 快捷栏定向回归（先 node --test --test-name-pattern='R2 ' tests/custom-ui/codex-prompt-shortcuts.test.cjs，再完整文件回归），覆盖 80 条启用提示词 + 管理 + 语音且不截断原词条。首先运行 node --test tests/voice-input-receiver/*.test.js，node --test tests/custom-ui/codex-prompt-external-package.test.cjs；按 MAINTAINERS 定向快捷栏回归。检查实际 App Mode Runtime Command、automation.app.automation、clipboard 与 mic.fill 能力和包版本。分别检查 manifest 及相同开发签名 Runtime 的 permissions status。
2. 从仓库根以 ./dist/opendesk -app ./apps/voice-input-receiver -console-mode script 和 ./dist/development/opendesk -app ./apps/codex-prompt-shortcuts -console-mode script 启动实际候选，核验加载路径/PID/签名，必要时复用同一兼容 Runtime。正常退出旧实例，不终止归属不明进程。按 CROSS-APP-VOICE-BUFFER-R2.zh-CN.md 执行一次明确授权；不得读取或打印真实用户正文、凭据。
3. 用独立 simulator.py 和合成 Markdown/Unicode，验证两种启动顺序、0/1/9/99/100、自动计数、拒绝不同范围、重复 ID、暂停、容量、明确 not_started 与 UNKNOWN、成功 TextEdit 输入不入缓存。验证真实快捷栏鼠标点击；独立 pbpaste 逐字对照，覆盖后重复制、失败保留，按钮只复制不粘贴或发送；检查并行提示词动作不会因未知输入被破坏。
4. 验证接收器隐藏/退出/重启，快捷栏重启、撤权及权限错误、旧实例 ref/revision、迟到状态、连接失效；真实截图确认只有一个按钮、40pt 对齐及无裁切，跟窗/独立停靠/管理器/提示词重建后依然正确。量化状态新鲜度、CLI 调用耗时、CPU/子进程数量；若 CLI 每 2 秒成本不合格，优先优化现有调用通道或轮询节流，不另建消息中心。未获得明确授权时标 NOT_RUN/BLOCKED，不伪造。
5. 修复本轮独立缺陷，保留 R1.3 和用户本地未提交改动。证据存 .runtime/tests/voice-input-receiver/，记录状态、命令、期望/实际、截图与 Git SHA。仅在通过真实双应用门禁后报告完成；远端 master 提交/推送及核对，六维独立评分和平均值，分别报告设计、源码、实运行。源码评分不足不得用 mock 或历史证据凑分。最终给出可操作结论和剩余项。
