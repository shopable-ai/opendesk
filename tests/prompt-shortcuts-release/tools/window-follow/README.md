# macOS window follow 离线证据关联

从 OpenDesk 仓库根目录运行。只需要 Node.js，命令不会运行 OpenDesk、Swift 探针、输入动作或读取日用数据。

    node tests/prompt-shortcuts-release/tools/window-follow/self-check.mjs
    node tests/prompt-shortcuts-release/tools/window-follow/summarize.mjs .runtime/tests/prompt-shortcuts-release/20261128-window-follow/offline-correlator/complete.json

第二条命令输出 JSON。退出 0 表示这个输入的离线统计门槛通过；1 表示不完整、不可验证或超限；2 表示输入结构、来源或时钟契约错误。报告会保留 `mode`；synthetic 的 0 只证明工具行为。旧版、新版各保留一份报告和原始凭据，必须用相同预登记场景和测量方法。工具不启动捕获，也不会修改产品。

## 隔离采集后如何接入

每次运行一个 JSON 对象。顶层字段是 version（1）、mode（synthetic 或 isolated）、bootId、按触发先后排序的 plan，以及 starts、js、observer。三个数据源各为 {kind, bootId, clock, rows}，同一台 Mac 同一次启动，clock 一律为 macos-system-uptime-seconds（Swift 的 ProcessInfo.processInfo.systemUptime，单位秒）。bootId 使用运行方核对的同一启动标记，不允许为了让不同来源通过校验而事后填同一个值。原始记录和转换步骤随本地证据保存；工具能验证结构和时间顺序，不能验证采集方对来源的声明。

| 字段 | 行的内容 |
| --- | --- |
| plan | {trial, scenario, front, toolbar, target, offset, toolbarSize, targetFrame}。预登记期望前台进程和浮栏身份；hide 只需 front、toolbar。可见场景需要 target、相对目标左上角的 offset [dx,dy]、toolbarSize [w,h]。drag-end 还必须给拖动结束的独立预期 targetFrame。坐标用 WindowServer 的点坐标 [x,y,w,h]。按不同布局和显示器预登记各自的几何预期。 |
| starts | kind: external-input；每试次一个 {trial,t}，拖动另需 dragStartT。由隔离夹具在发出切换动作或拖动松手事件时记录 t，开始拖动时记录 dragStartT，两者使用同一时钟。不要用切换成功以后的快照时间，也不要用 JS 收到事件的时间。 |
| js | kind: js-callback；{trial,t,phase}。采集与该动作相符的 JS 回调入口（native-hint、events-hint 或 poll-sample）。同试次有多个相关回调则保留时间顺序，使用第一条。相邻结果只用于分段比较，不能单独证明因果。 |
| observer | kind: independent-windowserver；{trial,t0,t1,front,frontStable,focusedAXStable,cgReadable,toolbarIdentity,toolbar,target}。t0/t1 包住独立采样；toolbar、target 各为 {pid,birthUs,id,frame} 或 null。toolbarIdentity 是该采样明确核验的浮栏窗口身份，隐藏时也应有已钉住的窗口 ID 和已核验的宿主进程。只在 WindowServer 枚举成功且确认该 ID 不在屏幕列表时填 toolbar:null。 |

进程身份为 {pid,birthUs}；窗口再加 CGWindowID 字段 id。birthUs 是进程启动标识，不参与时延运算。不要拿 Runtime 的任意 handle 当作 CGWindowID。只接入隔离夹具和自有 UI host 的身份、时间与几何，不保留标题、AX 值、剪贴板或草稿内容。自查脚本会生成完整样例。

已有 [OpenCode Swift 探针](../../../app-lifecycle/tools/configurable-tool-menu/open-code-follow-samples.swift) 的 trace 分支有现成的 t0/t1、frontStable、focusedAXStable、cgReadable、target/toolbar 的窗口编号及几何。用预登记的 trial 作为探针 label，可在隔离采集后离线转换。身份凭据格式为 `{bootId,clock,rows:[{trial,t0,t1,front,toolbarIdentity,observedTarget}]}`；front 与 observedTarget 是 `{pid,birthUs}`（后者指探针实际绑定的 OpenCode），toolbarIdentity 是 `{pid,birthUs,id}`。每条凭据由采集方根据实际进程和窗口核验填写，t0/t1 原样取对应 Swift 观测区间；转换器按 trial 和区间做严格一对一匹配。只拷贝约定字段。源记录的窗口枚举失败会保留为失败证据。

    node tests/prompt-shortcuts-release/tools/window-follow/adapt-open-code-observer.mjs TRACE.ndjson VERIFIED-IDENTITY.json

输出对象可放入运行清单的 observer 字段。自查生成 `swift-synthetic.ndjson`、`swift-identity-synthetic.json` 和 `swift-normalized-synthetic.json` 供离线复现。原探针只支持受租约约束的 OpenCode/指定宿主，不能直接覆盖两个合成应用；它也不会输出其他前台进程的启动标识。身份无法独立验证时保留缺失，禁止从 plan 回填。[动作探针](../../../app-lifecycle/tools/configurable-tool-menu/open-code-windows.swift) 的 uptime 是动作和查验之后的回执，需要另加动作发出时的采样才可用作起点。本工具没有调用这些探针。

现有 PROMPT_SHORTCUT_PHASE 的 wallMs 来自 Date.now()；window.watchAppWindow 的 monotonicMs 相对于每次订阅起点。两者不能与 t0/t1 相减。隔离采集还需在 JS 回调入口提供可核验的同域 uptime（或有误差上界的同域映射及对应证据）。日志管道收件时间包含排队、缓冲和 I/O，只能作为旁证，不能充当 JS 回调时间。未取得合格时间戳就留空；工具将该试次记为未验证。也不把 poll 后的任意 JS 日志当成 poll-sample。

可在无 GUI 环境核对 macOS 原生计时源是否与探针同域。以下只读取两种时钟，不启动 OpenDesk 或采集窗口：

    run=.runtime/tests/prompt-shortcuts-release/20261128-window-follow/offline-correlator
    mkdir -p "$run"
    swiftc -module-cache-path "$run/swift-cache" tests/prompt-shortcuts-release/tools/window-follow/check-macos-clock.swift -o "$run/check-macos-clock"
    "$run/check-macos-clock" > "$run/macos-clock-check.json"

检查器以两次 `CLOCK_UPTIME_RAW` 读取夹住一次 `ProcessInfo.systemUptime`，重复 10,000 次。若以后获准在隔离 Runtime 的同步 JS trace 入口加时间戳，使用通过该检查的主机 uptime 时钟，并在格式化和输出前取样。该探针不能将历史 wallMs 转为单调时间，也不能证明真实回调、进程间采集或隔离会话已经过验收。

## 读报告

报告保留触发前最后一条稳定观测。应用切换要求观测到不同前台进程，切窗要求触发前是同一进程内另一扇已聚焦窗口，隐藏还要求触发前快捷栏实际在屏幕列表中。拖动要求开始前及拖动中都采到稳定聚焦的同一目标窗口和可见浮栏，且松手前目标窗左上角与首条正确结束观测在至少一轴相差超过 2 点。报告在 `dragMovementFrom` 保留位移证据。快捷栏可以在松手前已跟上，松手后的首条完整样本仍用于计时。

切换应用和切窗时，首次正确观测前允许隐藏样本。切换或拖动松手后的完整样本如果看到浮栏，却不能确认前台、焦点和几何正确，则该试次失败。拖动开始后和松手后收敛期间，浮栏消失均使试次失败。隐藏场景单独测量消失时间，且浮栏消失前不能移离触发前的位置。首次正确观测后，任何不正确样本都使试次失败。

四类各至少 30 次；缺失、重复、跨启动、越过下一次触发或身份不匹配的证据不会计作通过。每次用首个完全位于触发之后、且随后至少 150 ms 持续正确的观测区间末端作为保守端到端耗时。观测耗时或连续观测间隙超过 50 ms 则证据不足；区间起止时间和持续验证终点随报告保留。可见场景要求稳定前台、稳定焦点窗口身份、目标位置（如预登记）和浮栏几何吻合，容差 2 点。隐藏场景要求前台正确且独立屏幕列表中已钉住的浮栏消失。报告对有效样本分别给触发→JS、JS→独立观测和端到端的 n/P50/P95/max；统计用 nearest rank。应用切换、切窗和隐藏门槛 P95 ≤300 ms、最大 ≤500 ms；拖动终点 P95 ≤200 ms。个别后续样本失败不会被总体百分位掩盖。

这个门槛仅覆盖四类延迟及采样区间内的稳定性。WindowServer 在屏幕列表中不证明可见像素或未被遮挡；低于采样间隔的闪烁和瞬时错窗需要独立实窗/截图证据。快速回切、生命周期变化、三款应用预检、权限/故障降级、空闲消耗和独立评审均需另做，本工具不会给这些项出具通过结论。
