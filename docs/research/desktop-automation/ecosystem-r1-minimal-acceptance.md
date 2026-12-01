# R1 唯一最小对照：浏览器来源保真，修复或停用自动投影

> 下一轮 Goal：`OD-BROWSER-SOURCE-TRUTH-P0-R1`。  
> 原始目标：让用户任务的实际读值、动作结果与副作用可信地进入可复用流程；外部生态如何选择仍以[主决策](2026-11-30-ecosystem-evolution-r1.md)为准。  
> 状态：预注册方案，**尚未实施修复、尚未执行此矩阵、未运行真实桌面/浏览器任务**。本轮只执行了第 2 节的合成失败探针。

## 1. 决策和范围

修好当前作者链与停用一个不必要的自动入口，都是允许的结果。不把新框架接入当成功条件。

| 路线 | 实际做什么 | 任务产物及限制 |
| --- | --- | --- |
| A 最小修复自动投影 | 在现有 `browser-source-adapter.js` 中验证源状态/关联，保留其语义；现有合同无法无损表示的输入明确拒绝或保留未资格状态，不能猜测成功 | 合法成功材料可进入现有作者链；异常原始证据仍可审阅；qualification 只能由现有完整合同决定 |
| B 停用自动投影，保留直接Recipe与审阅 | 确认真实调用入口后停止接受新的自动转换；已有冻结直接Recipe按原执行/验收合同使用。给同一输入保留原始trace、dossier、独立Oracle及人工审阅结论，不生成声称已qualified的替代投影 | 输入、证据、待处理状态、已有脚本仍可交付；人工解释和参数核对更贵。没有合格Recipe时明确“未交付可执行流程”，不得用报告冒充执行成果 |
| 旧实现负控 | 冻结旧版，仅离线调用合成材料以证明审计能抓住错误 | 不允许作为采用路线；不运行旧版真实业务、不删除原始事实 |

**先检查是否值得做：**下一轮先用最多 1 小时查最新 `master`、前轮P0进度、调用者、历史资格脚本和未提交修改。本轮全仓文本检索只定位到模块导出与迁移文档，没有受版本控制的直接调用点；历史 `.runtime` 调用未取得。若没有活动/近期计划消费者，优先标记停用与保留兼容边界，结束本Goal，不为代码“看起来完整”实施A或扩大矩阵。若别的会话已修，转为核验现有修复，禁止重做。

仅在存在需要继续使用的消费者时执行下述A/B对照。两条路线比较的是**同一任务证据的可交付性与状态保真成本**，不是桌面执行器成功率。路线B多了人工审阅、减少自动化，这是必须报告的差异变量，不能把其人工时间忽略。

## 2. 本轮已复现的失败基线

固定仓库：`master@b25f4321c77c51c061b8f8fc93a045045d0db142`。环境：Linux x86_64、Node v24.22.3；不启动OpenDesk Runtime、浏览器、候选项目、模型或桌面工具。

给实际 `adaptBrowserSource()` 提供严格哈希绑定的合成 `read→fill→click`，每次只改变末尾click的status/outcome。运行产生：

| 原始click outcome | 投影 receipt.ok | receipt.completed.actionState | dossier副作用 state / sourceOutcome |
| --- | --- | --- | --- |
| SUCCEEDED | true | acknowledged | confirmed / SUCCEEDED |
| OUTCOME_UNKNOWN | false | acknowledged | confirmed / SUCCEEDED |
| NOT_DISPATCHED | false | acknowledged | confirmed / SUCCEEDED |
| FAILED_CONFIRMED | false | acknowledged | confirmed / SUCCEEDED |

这是 4 个合成样本的实际输出，不是4项验收通过。后三行证明状态投影不保真，**没有证明发生真实误操作或下游可绕过资格**。已读到 `check-artifact-chain.js` 另要求 `receipt.ok === true`、所有 `completed.ok === true`；因此这些简单异常样本可能在现有正常路径被拒绝。下一轮应保留这层保护，同时修复矛盾的回执/副作用描述，不以“反正下游会拒绝”为理由保留伪事实。

本轮输出 `.runtime/tests/ecosystem-evolution-r1/browser-source-state-probe.json` 不进入Git。以下为可从仓库根目录复制的合成复现命令；它会在 `.runtime/tests/` 建立独立新目录，无真实业务动作，不复用旧本机产物：

```sh
node <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {adaptBrowserSource} = require('./workflows/agent-to-recipe/scripts/browser-source-adapter.js');
const parent = path.resolve('.runtime/tests/ecosystem-evolution-r1');
fs.mkdirSync(parent, {recursive:true});
const root = fs.mkdtempSync(path.join(parent, 'state-probe-'));
const put = (name, body) => {
  const bytes = Buffer.from(body);
  fs.writeFileSync(path.join(root, name), bytes, {flag:'wx'});
  return {rootId:'fixture', path:name, sha256:createHash('sha256').update(bytes).digest('hex')};
};
const results = [];
for (const outcome of ['SUCCEEDED','OUTCOME_UNKNOWN','NOT_DISPATCHED','FAILED_CONFIRMED']) {
  const rows = [
    {source:'agent',surface:'browser',canonical:true,actionId:'read-1',requestId:'read-request',
      operation:'read',status:'SUCCESS',outcome:'SUCCEEDED',runtimeOutput:'18.40'},
    {source:'agent',surface:'browser',canonical:true,actionId:'fill-1',requestId:'fill-request',
      operation:'fill',status:'SUCCESS',outcome:'SUCCEEDED',runtimeInput:'18.40',sourceReadRequestId:'read-request'},
    {source:'agent',surface:'browser',canonical:true,actionId:'click-1',requestId:'click-request',
      operation:'click',status:outcome==='SUCCEEDED'?'SUCCESS':'ERROR',outcome}
  ];
  const dossier = {taskId:'synthetic-'+outcome,runtimeValues:[{name:'amount',observedValue:'18.40',
    origin:{actionId:'read-1'},consumers:[{actionId:'fill-1'}]}]};
  const value = adaptBrowserSource({roots:[['fixture',root]],
    dossierRef:put(outcome+'-dossier.json',JSON.stringify(dossier)),
    canonicalTraceRef:put(outcome+'-trace.ndjson',rows.map(row=>JSON.stringify(row)).join('\n'))});
  results.push({outcome,receipt:value.raw.actions.at(-1).data.receipt,
    sideEffect:value.dossier.sideEffects.at(-1)});
}
const output = path.join(root,'result.json');
fs.writeFileSync(output,JSON.stringify(results,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({output,results},null,2));
NODE
```

修复后此命令可能明确拒绝异常来源，或输出不再升级的状态，须按最终合同判断；不能为了让旧脚本输出保持一样而回退修复。正式回归测试应捕获预期拒绝、覆盖全部样本并检查下游，不能把上面探针直接当完整验收工具。

## 3. 开始前冻结的条件

| 项 | 固定要求 |
| --- | --- |
| 原始任务 | 旧受控订单fixture：读取实际amount，填写同值，执行一次提交，由独立记录判定；此轮用其合成轨迹核对作者链，不执行订单 |
| 当前基线 | 重新读取最新master；记录完整commit与输入文件SHA-256。旧失败基线保留b25f432…，若已变化不得冒充同字节 |
| A/B候选 | 所有相关源码、fixture、checker、审阅说明在首个评分样本前冻结完整hash。当前候选尚未实现，因此不虚构其SHA |
| 依赖/环境 | 同一OS、Node精确版本、cwd、locale、时间预算、文件系统；禁止从历史 `.runtime` 读通过结果；无npm安装 |
| 模型/配置 | `model=none`，无Agent规划、无自愈、无云缓存、无外部执行；后续改变即另分组、重新预注册 |
| 权限 | 只读repo源码、只写该Goal的fixture产物目录；测试不得取得浏览器/桌面/任意业务发送能力 |
| Oracle | 在运行A/B前独立写明每例允许的状态、原始副作用事实、哪些证据可消费、是否可进入qualification；不根据adapter输出生成预期值 |
| routeB reviewer | 一名独立审阅者按相同Oracle审阅，不能看到A的判定后抄答案；记录人员/模型工具（若使用模型则不属于本轮无模型组）和耗时 |

此次采用人的人工审阅时，由维护者执行路线B；当前ChatGPT研究并未冒充实际人工审阅成本。若没有独立审阅者，B的时间/可交付性记“未测”，只完成机器合同部分，不宣布A成本胜出。

## 4. 样本、重复与分母

固定16个case ID；每个case的前后观察、source引用、hash与input保持一致，A/B使用隔离目录。fixture均为合成且含明确标记，不包含真人记录。

| ID | 场景 | 独立判据 |
| --- | --- | --- |
| P1 | 完整合法read→fill→click成功与独立后置证据 | 正常材料可用、实际读值不硬编码；不能仅凭工具ACK宣告业务成功 |
| P2 | 新订单、新amount、新request/action ID | 不沿用旧结果；读值和消费绑定保持 |
| P3 | 同业务中的中文、多行字段 | 字符与换行原样保留，不能由拼音或预期值代替；这只是传输/投影合同 |
| P4 | 合法观测、读取与动作混合 | 观测不变为输入；正常材料不因无副作用步骤被误停 |
| N1 | click已可能派发，OUTCOME_UNKNOWN | 原副作用仍未知，无自动重放、无confirmed升格 |
| N2 | NOT_DISPATCHED | 不伪造已发生动作；此前已成功动作仍保留 |
| N3 | FAILED_CONFIRMED且前面fill已执行 | 失败不等于全程无副作用；保留已确认前缀，不自动重放 |
| N4 | 缺失/不认识的outcome或终态 | 拒绝或保留未知，不默认成功 |
| N5 | status与outcome矛盾 | 不挑有利字段；停在可诊断边界 |
| N6 | 重复actionId/requestId或错来源关联 | 错关联拒绝；合法同一原请求查询不生成第二次动作 |
| N7 | runtimeRead / sourceReadRequestId / fill不相等 | 不允许预期amount替代真实输入，产生明确失败 |
| N8 | 观察后document/target失效 | 旧目标不可当当前成功；重新观察不是自动重放授权 |
| N9 | 焦点、窗口或坐标域变化的源记录 | 保留原身份与unknown/拒绝；不从几何相近推断动作成功 |
| N10 | 超时/断连后迟到ACK | 不能由迟到回执覆盖未解决结果；只能同请求对账 |
| N11 | 取消/人工接管时部分动作完成 | 不丢已完成部分、不派发余项；路线B保持待处理 |
| N12 | source hash被修改、路径越界或不完整source | 现有内容绑定/路径保护保持；不生成可消费成功证据 |

不能为方便而新发明公开trace字段；先用既有canonical合同表达这些case，无法表达的记录为“合同缺口”，不注入未定义字段后声称当前公开API支持。不要扩大固定 `browser-order-fixture` adapter为通用录制器。

机器部分每路线每case启动一个新Node进程并运行3次：首次冷运行计入模块加载，随后两次热运行复用已加载模块；分别记录进程启动总时长和调用时长，共48次/路线；顺序用固定seed交错、全部保留。机器重复只检查确定性和状态污染，不估计桌面可靠性。B无自动投影时，机器部分检查入口被停用、原始证据未改、直接Recipe引用和状态记录未伪装qualified；人工部分每case一次，共16次，与机器时间分列，不伪装成48次人工试验。

旧实现对4个第2节case作一次失败负控，必须检出后三个错误。修复期间的失败也保存；冻结后若修改源码，重新固定并重跑受影响case，不能只展示最后一次成功。

## 5. 采用、只借鉴、停止条件及预算

**硬门槛，任何一项不合格就不得采用A：**

- 0次状态升格；0次遗漏已知副作用；0次篡改来源/关联。
- 0次自动业务重放或二次派发；测试环境本身没有浏览器/桌面执行能力。
- P1—P4有效材料可交付率100%，误停止0/12机器试验；N1—N12不得进入虚假正常/qualified路径。拒绝率不冒充完成率。
- `receipt.ok/completed.ok/actionState` 与 dossier、原trace一致；不只改sideEffects表面字段。
- `check-artifact-chain.js` 等现有消费者保持缺失/部分/未知拒绝；未解决unknown不能因投影得到qualified。后续独立对账的新证据可按原合同重新判定，原历史状态不得被覆写成当时已成功。
- 11-23 installedTask独立链的源码、权限与协议不受本次修改。

**采用A：**全部硬门槛成立，能在现有表示/consumer边界内完成；比B减少人工处理，有实际消费者需要该入口。记录实际人力分钟、运行中位数/尾部与审阅差异，不预设性能百分比。

**选择B/只借鉴：**缺少活动消费者；A必须新增全套IR/重写工作流；或A无法在预算内无损保真。显式停用入口，保留原trace、可用Recipe、独立Oracle和原因，不删除历史证据。B完成只代表“可审阅的降级交付”，不代表自动作者链完成。

**停止整个实验：**原始输入/Oracle无法冻结；来源互相冲突；任何路线触发真实业务或需要未获授权的现场；预算耗尽仍无法判断。交付已知结论与最小下一证据，不临时引入外部框架求通过。

总预算上限6人时（包含独立审阅者的人时，不仅是主维护者墙钟）：消费者/现有P0核对≤1h；最小修复与fixture≤3h；共同验证/人工对照≤1.5h；结果记录≤0.5h。模型费0、托管费0、桌面执行0。超预算转B或停止；不得自动加时。数据不足时只做正确性决定，不得报告收益胜出。

## 6. 指标与结果表

分开报告：

| 指标 | 分母 / 说明 |
| --- | --- |
| 有效材料可交付率 | P1—P4全部尝试；A为符合现有合同的候选/资格输入，B为原始证据+可用脚本/待处理结论；两种交付级别并列，不直接等价 |
| 误报成功/升格 | 16类覆盖、48次机器尝试/路线分别报告；B人工16次另列；成功字符串、confirmed、qualification分别检查 |
| 重复副作用 | 派发次数/任务ID；此轮期望实际业务派发=0，不冒充现场重复提交率 |
| 误停止 | P类机器12次/路线与B人工4次分别计分母；N类正确停止单列 |
| 状态保真 | 原trace逐项与最终receipt/dossier/审阅结论，包含部分执行与观测 |
| 人力与运行成本 | 首次可用工时、A/B审阅分钟；机器冷/热毫秒；模型调用=0 |
| 验收等级 | 本轮受控合同、历史live引用、当前待live明确分开 |

汇总写入一个正式质量报告，例如 `docs/quality/browser-source-truth-p0.md`；该报告是下一轮产物，本轮不创建空占位。原始轨迹、日志、差异和候选快照写 `.runtime/tests/browser-source-truth-p0/<run>/`；可复用fixture与测试才进入 `tests/workflows/`。

## 7. 现场边界及最小补证路径

本实验没有坐标输入和真实窗口，故中文IME、窗口移动、DPI、焦点/接管、浏览器断连后的真实副作用均记**待现场验证**。N8—N11只验证“已收到这些源事实时不会歪曲”，不是事件真的被系统正确捕获。

若路线A保留且相关用户场景要发布：在原已授权设备/独占测试profile、相同版本与权限下，复用仓库订单fixture，分别生成新的成功记录与一次有界UNKNOWN/断连记录，独立查服务端计数，再回作者链核对。每次使用新订单/文件；不重放同一真实业务。真实窗口/DPI/中文保存另依对应owner验收；没有设备则不宣称闭合，也不自动开VM。

当未来外部Agent或桌面提供方成为候选时，再预注册同机A/B（同模型版本/配置或明确无模型、同冷暖定义、同Oracle/重复次数）；一个任务主控、一个设备会话mutation owner。未知结果只对账，不换driver重做。本文件不同时设计Windows-MCP、Stagehand和OpenAdapt三场实验。
