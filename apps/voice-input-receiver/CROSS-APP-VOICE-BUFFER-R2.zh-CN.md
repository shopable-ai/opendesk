# Cross-App Voice Buffer R2

任务 OD-CROSS-APP-VOICE-BUFFER-R2；基线 86c8c24de3464370ca98c0a93a62de169bb110b1。接收器 0.4.0 / 快捷栏 0.3.0-dev。目标是手机文字明确未输入时，用户从日常快捷栏点击唯一麦克风按钮复制累计原文，不打开接收器、不自动粘贴或发送。

## 已有能力和决策

| 能力 | Owner / 接口 | 实际边界 |
|---|---|---|
| 跨进程业务调用 | internal/appautomation/{host,client,storage,protocol}.go；automation/app_shell_automation.go；CLI app automation list/grant/call/revoke | macOS Unix socket、进程身份及包路径、schema、私有授权、同步 fence；不是 JS publish/subscribe |
| 应用自身 Shell | automation.app.onAction / quit | 本 Execution 托盘、生命周期，不跨应用 |
| 外部本机收件 | Webhook.listen；docs/api/webhook.md；examples/local-webhook-order-query | 随机 loopback、独立 Bearer、串行；保留现有手机候选入口，不复用其凭据触发复制 |
| 桌面事件 | Events.on，docs/api/events.md | 桌面状态订阅，不是业务消息 |
| 快捷栏 UI | tool.js FloatingWindow.addButton/replaceButtons/updateButton；ui.toast | 复用 mic.fill、badge、提示及原来替换回执；按钮不是提示词条 |
| 调用适配 | Command.run / System.getExecutablePath，docs/api/command.md | 执行当前 Runtime CLI，不使用 shell、无秘密输出；真实 App Mode 权限和子进程耗时待验 |

在接收器注册 voiceBuffer.status (metadata.read) 和 voiceBuffer.copy (content.read，正文导出到本机剪贴板而非网络)。专属 clientId=prompt-shortcuts-voice-buffer；native grant / fence 重验，CLI 绑定发现的 instance ref、真实包路径及库身份。同账号可信应用授权不是针对恶意同 UID 代码的沙箱，也不能密码学证明物理点击；正式快捷栏只有用户点击发起 copy，不自动重试复制。无中央服务、无新数据库、无正文落盘或跨应用正文传输。已有授权记录和私有凭据文件不是缓存数据库。当前首次需要用户手动 grant；不擅自扩大授权。

状态 {sessionId,revision,count,enabled,warning}；copy 输入 {sessionId,revision}，返回同 sessionId/revision/count，仅 clipboard.copy 成功后返回。失效、超时、未授权、空、跨代或 revision 变化均不得报告复制成功。复制不消费缓存。接收器进程重启 sessionId 变化、旧 ref 失效。快捷栏无 grant 不启动 CLI，连接成功低频 2s 查询，未连接 4s 退避；单飞，无队列式叠加。非独立 macOS App Mode 不改旧入口和 Browser Manager。4 位以内 badge 精确显示 0..4096。无可用连接时禁用，不将过期结果当成成功。实际 UI 投影和延迟/CPU 待测。

## 恢复范围

同 sender、device、pairingEpoch 与同一绑定生成代才能累计。未绑定收件单独为 unbound；每次显式绑定产生新范围，不能与原缓存混合。保留旧缓存，返回 SCOPE_MISMATCH，用户先主动复制/清空再重传未接受 deliveryId。已缓存的旧 ID 不因清空而自动恢复。明确 not_started 且同授权、同 generation、未暂停或取消时按 RECEIVED 保存；已提交/不明 UNKNOWN 不自动缓存。停用、撤权、非法投递、容量错误不虚假确认。原文顺序、Markdown 与 Unicode 保留。R1.2 的非空选区/失效目标验收预期相应改变：未发生输入且同范围、容量允许才缓存，不再一律 409。

## 一次性授权（从仓库根，macOS）

先正常退出旧实例，以兼容开发 Runtime 分别启动两个 App Mode；核对 list 返回的接收器实例、实际包路径及库路径。快捷栏会创建原有私有库目录。用当前用户在终端执行：

~~~sh
./dist/opendesk app automation list --json
# 将 ref 设置为核对过的接收器 ref；若安装版运行，使用它的实际包路径
ref='<receiver-ref>'
package_path="$PWD/apps/voice-input-receiver"
credential_file="$HOME/Library/Application Support/com.opendesk.prompt-shortcuts.dev/.voice-buffer-credential.json"
./dist/opendesk app automation grant "$ref" --package "$package_path" --client prompt-shortcuts-voice-buffer --scopes metadata.read,content.read --credential-file "$credential_file" --json
~~~

凭据文件必须不存在，原生创建 0600；不要将它打印、提交或用手机连接配置替代。已有 grant 不因进程重启自动失效（按包 ID + 库路径授权），实例 ref 会变化。授权撤销使用同一实际 ref 与包路径：
~~~sh
./dist/opendesk app automation revoke "$ref" --package "$package_path" --client prompt-shortcuts-voice-buffer --json
~~~
需要重新授权时经用户确认将旧私有凭据移出原路径后按新 ref grant。接收器自己的撤权按钮另行撤销手机会话、清空正文；不会替用户重授权快捷栏。

## 状态与证据

| 任务 | 状态 | 证据 |
|---|---|---|
| T1 既有能力核对 | DONE | 上述源码与文档，未新增框架 |
| T2 生产端恢复与接口 | PARTIAL | service.js、voice-buffer.js、buffer-automation.js、main.js；纯逻辑已执行，native fence/Clipboard 尚未运行 |
| T3 通信 | PARTIAL | voice-buffer-client.js、CLI adapter；纯 V8 客户端状态测试，真实 Unix socket/Command App Mode NOT_RUN |
| T4 快捷栏 | PARTIAL | tool.js 各替换分支和单按钮、ZIP 白名单；实际加载、视觉和鼠标点击 NOT_RUN |
| T5 A/B | PARTIAL | 18 个既有及新增纯逻辑测试在网页 V8 执行（Node API 测试适配器，不是 Node CLI 或 OpenDesk），JS 解析、JSON 解析通过；真实 Node/Runtime/ZIP 待跑 |
| T5 C/D | NOT_RUN | 已增加定向 App Mode harness 与满库 82 项回归用例，但完整 Node UI harness、真实桌面未执行；本机合同 LOCAL-CODEX-CROSS-APP-R2.md |

测试入口从仓库根：node --test tests/voice-input-receiver/*.test.js；另运行 linked ZIP 依赖测试。历史 TextEdit 实机通过只属于 R1.2，不外推。本轮无真实桌面、真机 clipboard、手机、LAN 或 Windows 结果。设计与源码为候选，不宣称 95 分或产品验收完成。提交 SHA 由 Git 历史/远端核验定位；本文件不自引用提交。

## 容量及状态回读补充

二次源码审计确认原生竖栏原上限 81（80 条提示词 + 管理按钮），新增按钮需要 82。仅同步调整 Go toolbar 模型、macOS host、Windows host 的既有竖向容量为 82 / 163，类型、文档与边界测试保持一致；没有新增 IPC 或核心服务，不改变横向容量、布局机制或提示词上限。需重建配套 Runtime/native host；旧二进制即使满足 manifest 最低版本，也可能不支持满库 82 项。真实屏幕放不下时仍按既有空间策略处理，不引入滚动或分页。仅独立 macOS App Mode 入口显式开启语音功能，Browser/legacy 默认不变。状态投影等待 native id/label/disabled/active/badge 回执，更新期间和失效按钮不触发复制；退出取消在途 CLI 并停止计时器。

## 网页实际测试证据（63dbec077666f16c14017321099941fab3597e04）

直接读取该远端 SHA 的生产源码和四个 tests/voice-input-receiver/*.test.js，使用网页 V8 的 CommonJS/Node test/assert/randomUUID 轻量适配器逐条执行原测试函数。core 1（22 条断言）、service 3、voice-buffer 6、cross-app-r2 8，合计 18/18 PASS。首次批次 core 因网页执行器未注入 console 而在输出断言数量时失败；只补充 console.log 适配后原文件独立重跑 PASS，未修改业务代码。9 个应用 JS 解析和 2 个 manifest JSON 解析 PASS。此证据不能替代 Node CLI、Go 构建、完整快捷栏 UI harness 或 macOS 双应用。后续证据提交仅增加完整 harness 用例与文档，不改变已执行的 18 个测试及其生产源码。

六角色内部复核（单次模型按角色审计，不是外部独立专家认证）：产品/UX/架构/安全/性能/测试，设计 96/97/95/94/92/97，平均 95.17；源码候选 94/90/92/93/89/88，平均 91.00；实际运行 NOT_RUN，不给虚拟分数。扣分主要为首次手工授权、CLI 子进程成本、旧 Runtime 容量兼容、真实窗口和 Clipboard、授权生命周期及完整回归缺少实测。设计可进入本机验收，不能以设计分数替代源码或运行放行。


## R2.1 用户确认的布局增量（2026-12-02）

R2 已提交源码基线 aa94dc0b50c0e98df470ea763f4718567fc46f4a。该版本的实际 tool.js 顺序仍为管理入口、语音按钮、提示词区。用户确认的新顺序是管理入口 → 原提示词区域 → 单条横向分隔线 → 唯一语音按钮，保留空库占位、尺寸与跟窗行为。正式 UI 要求归属 [提示词快捷栏需求](../codex-prompt-shortcuts/docs/requirements.zh-CN.md)，该要求覆盖之前聊天中的顶部语音按钮示意。

定向源码核对已完成：docs/api/ui.md 和 types/FloatingWindow.d.ts 中已有 addSeparator（首次 show 前，非交互结构项）；replaceButtons 是原有动态、原子更新路径，仅允许纯按钮面板。限制同时存在于 automation/floating_window_replace.go、pkg/customui/toolbar_replace.go 及 pkg/customui/machost/native_darwin.m 的 CDReplaceToolbarButtons。初次声明中简单加入 addSeparator 会使随后 replaceButtons 返回 INVALID_STATE。不能把横线做成 disabled 按钮、伪造文本字符，不能丢弃旧原子更新/回调失效保护，也不能用反复关闭新建窗口来回避。原上限已为 82 个内容项 / 163 个总项；新增一条分隔线无需再次提高上限。

建议下一步在实际 macOS 开发环境复用现有 toolbar item model 和原生 separator 渲染，优先最小扩展原有原子更新机制，使其兼容受限的按钮 + 分隔线声明；沿用既有纯按钮调用与错误合同。具体接口形式需经源码、测试与 native host 一致性核对后确定，不在这里宣布尚不存在的 API。初次显示前的动态声明调整、固定主窗口 ID、隐藏/重新显示、替换后回调与 badge readback 必须覆盖。

本轮仅更新需求与本机执行合同，未修改生产 JS/Go/Objective-C、未构建 Runtime、未执行新的业务测试；旧 18/18 V8 证据仍仅属于原 R2 源码。新增分组实现 TODO，Node/Go/native 及真实双应用仍 NOT_RUN。注意当前根 VERSION 为 2.4.0，上一阶段已调整 native 容量；若本轮交付 Runtime 行为修改，需按 .agents/skills/bump-opendesk-version/SKILL.md 对齐正式版本及小应用兼容下限或能力探测，防止旧二进制被误认为可用。不要重新设计缓存通信或新增数据库。接续只使用更新后的 LOCAL-CODEX-CROSS-APP-R2.md，不再执行旧版 R2.1 聊天提示词。
