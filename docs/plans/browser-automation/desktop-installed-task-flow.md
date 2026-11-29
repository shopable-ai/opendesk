# 桌面 Flow 调用已安装浏览器任务

想先了解协作能做什么、去哪里看成果，请打开[使用地图、典型对话和 UI 测试任务树](desktop-browser-usage-guide.zh-CN.md)。

2026-11-23（北京时间），真实 OpenDesk Recipe 运行器与当前 GrayDove 在受控网页上核对了两笔不同订单。两次都从原浏览器运行读回了持久结构化结果，确认运行资源释放后，才继续写入桌面结果文件。验收使用持续开发包和独立 Chrome for Testing Profile。

| 优先级 | 需求、现有入口与 owner | 状态及证据 |
| --- | --- | --- |
| P0.1 | Browser Native / Side Panel / 安装目录：经现有入口冻结、验证、审阅安装，绑定同一 Go 连接和 Side Panel Host 的精确网页 | 真实运行通过：开发服务指纹、Native 注册、安装记录、目标文档 |
| P0.2 | 桌面 Recipe 与 Controller 示例：补桌面传参、回执关联和结果门槛；浏览器负责网页操作和后置条件，桌面负责后续文件步骤 | 真实运行通过：两笔输入得到不同订单状态和金额，两次终态均释放 Worker 和并发槽 |
| P0.3 | 桌面 Browser bridge 与 Browser Authority：拒绝错误文档或未授权操作；通信结果未知时只对账原请求 | 过期文档真实拒绝；原请求正常读回；错标签、权限与超时边界有定向合同证据，现场故障注入未执行 |
| P0.4 | 集成示例 owner：隔离核对旧链未参与，盘点剩余消费者与退役条件 | 隔离和释放均有实据；旧链仅可从本流程退出，其他引用仍保留 |
| P1.1 | 桌面 BrowserDOM / MCP owner：逐步 DOM 探索、观测、定位和相关 Recipe 的迁移 | 待定；固定已安装 Task 没有证明这些接口已有等价替代 |
| P1.2 | 桌面原生输入与 Browser owner：原 Demo 4 从网页点击上传，交接系统文件选择，再回网页验证 | 待独立验收，未找到可复用的真实通过证据 |
| P2 | Browser 生命周期、调度与发行 owner：侧栏关闭后运行、后台调度、production 与实际退役 | 延期 |

职责和合同：[扩展桥接分工](../../architecture/browser-automation/extension-runtime-bridge.md)、[旧 BrowserDOM](../../api/browser-dom.md)、[Go Native Host](../../integrations/browser/native-messaging-host.zh-CN.md)、[原 Demo 验收计划](demo-validation-plan.md)，以及 Browser 仓库的 `docs/api/native-installed-tasks.zh-CN.md` 和 `docs/api/controller.zh-CN.md`。此前 Go Native 回执没有经过桌面 Flow。

## 最小实现

[桌面 Recipe、Controller Task 和受控网页](../../../examples/integrations/installed-browser-task/README.md) 均归桌面仓库的集成示例。Recipe 由真实 `opendesk -no-ui -script` 运行器执行，使用原文件和命令能力，经既有 Go Browser bridge 传入业务参数。它校验同一 Host、精确 tab/frame/document、固定 Task 身份和准入回执；仅当同一 Run 已完成、结果可交付且执行资源已释放时，才写入 `desktop-result.json`。若 `run.start` 无可信准入回执，仅用原 admission ID 和摘要做 `request.get`；读不回可信准入或最终结果就停。Browser 继续使用现有权限审查、Authority、RunHost、Stop 和持久结果；本轮未发现需要新增公开 SDK 能力的缺口，未改两端平台和共享构建。

## 双端回执

固定任务 `example.desktop-order-verification@1.0.0`，revision 1，sourceHash `27febb525e3f345cc21970a37222b7cb3aedfc159b7abc1accccfd7c0721b843`；安装 ID `63974a26-b00b-49e2-8c34-5d3578dd3264`。经任务目录导入，开发入口手动运行同源草稿，任务目录核对持久运行和 Native 操作回执后设为本地可安装，再走安装审阅。见[手动验证](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/draft-receipt.json)、[安装审阅](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/install-review.json)和[实际安装](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/installed-rows.json)。Go connection 为 `f43f5542b4845dfdadfbbbbd665a596c`，Side Panel registration 为 `78bdea18-00ed-4730-9a3c-875b2325ddb6`。

| 页面实值 | 桌面执行 / 原请求 ID | Browser Run / 持久 Result | 原始证据 |
| --- | --- | --- | --- |
| ORD-104 · paid · USD 18.40 | `direct-20261123-133409-915000` / `order-flow-direct-20261123-133409-915000-start` | `0aac48dd-3f0f-4da6-8a9a-79d42bcbfab9` / `d12bb4ed-4a20-431d-9051-245c1ce283da` | [桌面](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/flow-ORD-104/desktop-result.json) · [浏览器终态](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/flow-ORD-104/snapshot-2.json) · [页面回读](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/flow-ORD-104/fixture-observed.json) |
| ORD-207 · pending · USD 71.25 | `direct-20261123-133412-263000` / `order-flow-direct-20261123-133412-263000-start` | `8dfe7a3f-6a51-46e6-9f7b-0bda2fa3ae01` / `92935321-bf33-467d-8350-9a904ef0d1a6` | [桌面](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/flow-ORD-207/desktop-result.json) · [浏览器终态](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/flow-ORD-207/snapshot-2.json) · [页面回读](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/flow-ORD-207/fixture-observed.json) |

两次 `run.get` 均返回匹配的持久 `controller-result` 和 `completed / released / workerRetired:true / slotAvailable:true`。独立读取实际页面结果，两次均与桌面文件相符。另按原 admission ID 和摘要查询，两次均为 `ACKNOWLEDGED`、命中原 Run。原始输入、桌面运行日志、请求和逐次回执均保存在对应运行目录。原始回执位于本机忽略目录，Git 克隆不包含这些文件。

真实负向验证：导航后用旧文档再次请求，Browser 返回 [E_DOCUMENT_STALE / NOT_DISPATCHED](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/negative-stale-document/stale-admission-response.json)；[桌面 Recipe](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/negative-stale-document/terminal.txt) 则在 `target.current` 核对阶段停止，未发送运行请求或桌面结果，网页未受影响。早期直接冒烟曾受输入框残留文字干扰，任务超时且 [Run 已释放](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/smoke-terminal-4.json)；来源未证实。本例每次从空输入的新文档开始。另有 [8 条定向合同测试](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/boundary-contract-tests.tap)通过，覆盖同 URL 错标签、目标/Origin、Chrome 权限缺失、安装授权撤回、跨 Host 拒绝、同 ID 不重复执行及 Native timeout 保留 unknown。

## 隔离和退役判定

独占 Chrome for Testing 155.0.8059.39 实际加载 `dist/development` 上的 GrayDove 2.0.0（`ccfcjegpkdlgbclopjmadlcjedelidmf`），开发服务已连接，指纹 `96ffbc7ccb11`。该 Profile 的扩展记录无旧 Demo ID `jpjgepfbapojijlabljgdpbhfmiapkin`，Native 注册仅有 `com.shopable.opendesk_browser.agent`，Chrome 子进程确为 OpenDesk Go Host。见[运行环境](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/live-isolation.json)、[Profile 扩展](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/profile-extensions.json)、[Native manifest](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/native-manifest.json)和[进程关系](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/native-child.txt)。[收尾检查](../../../.runtime/tests/desktop-browser-flow/run-aFrtML/cleanup.json)确认独占 Chrome、Go Host、Profile、Native socket 和网页监听均已释放；共享 watcher 和旧 Demo 进程仍运行。保留了专用 Native 实例的安装元数据和启动文件，无活动连接。

| 旧能力或引用 | 判定与 owner |
| --- | --- |
| 本阶段订单 Recipe 的固定网页步骤 | 已接到当前 Browser；该流程可独立运行，无需旧 Broker 或 Core 扩展。 |
| [BrowserDOM](../../../automation/browser_dom.go) / [Core adapter](../../../automation/browser_core_adapter.mjs) | 桌面 Automation owner 保留。Go 仍嵌入 adapter，adapter 仍直接加载旧 Core。 |
| [tm_browser_*](../../../pkg/mcpserver/browser.go) / [协议策略](../../../pkg/mcpserver/protocol_policy.go) | 桌面 MCP owner 保留。现有逐步 observe、locate、read、act、wait、verify 等仍依赖旧 runtime。 |
| [Recipe 生成 adapter](../../../workflows/agent-to-recipe/scripts/browser-source-adapter.js) / [Golden Demo](../../../tests/browser-integration-golden-demo/post-run-observation.js) | Workflow owner 保留。仍发出或执行 BrowserDOM 操作，需迁移并重验消费者。 |
| [旧扩展与 Native 安装](../../../lab/browser-automation-core/config.mjs) | 安装 owner 保留。旧共享 Native 进程仍可观察；不能据此判断是否尚有业务调用，也不能当作闲置删除。 |
| [CI 工作流](../../../.github/workflows/api-doc-contract.yml) / [locator 测试](../../../tests/browser-automation-core/locator.test.mjs) | CI owner 保留。仍直接读取旧扩展源码，先迁移或替换其契约覆盖。 |

旧扩展、Broker、Native 注册和源码目前均不可整体退役。应先确定或迁移剩余消费者，拿到其替代链和 CI 证据，并在独立维护窗口确认旧安装无人使用后再决定实际移除。

未验证：真实 Chrome 缺权、现场撤权、断线、回执丢失及超时故障注入；原 admission 的正常读回不证明故障注入通过。另未验动态 `task.list`、关闭侧栏后的运行、Demo 4 文件交接、逐步 DOM 探索迁移、后台调度、production 或实际退役。
