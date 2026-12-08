# `<app-id>` 应用自动化 Playbook

> 复制为 `<app-id>.playbook.md` 后填写。它是新应用的文档脚手架，不是每次开工前必须通读的规范。

## 这是什么

- 应用：`<name>`
- 脚本：`<path>`
- owner：`<person-or-team>`
- 状态：`candidate / stable / deprecated`
- 平台与应用版本：`<value>`
- 已验证环境：`<resolution/scale/theme-or-not-verified>`
- 最近验证日期：`<date-or-not-verified>`
- 最高风险：`R0 / R1 / R2 / R3`

一句话说明当前真实能力：

> `<当前能做什么；哪些能力仍然 blocked。>`

## 目标与非目标

### 目标

```text
<从输入到业务结果的简单流程>
```

### 非目标

- `<明确不会自动执行的行为>`
- `<不支持的页面、消息、版本或环境>`

## 1. 发现 Discover

要发现哪些应用、窗口和页面角色：

| 角色 | 进程/应用信号 | 标题/属性信号 | 多窗口选择 | 聚焦后复验 |
| --- | --- | --- | --- | --- |
| `<role>` | `<signal>` | `<signal>` | `<rule>` | `<verification>` |

发现失败时：`<stop/retry/human>`

## 2. 感知 Perceive

要识别哪些状态、区域和目标：

| 状态/target | 所在区域 | 主证据 | 辅助证据 | freshness/失效条件 |
| --- | --- | --- | --- | --- |
| `<id>` | `<zone>` | `<ocr/color/template/layout>` | `<evidence>` | `<rule>` |

没有候选或候选不唯一时：`fail-close`。

## 3. 决策与守门 Decide / Guard

能力拆分：

| Workflow | 目标 | 风险 | 当前允许 | 守门条件 |
| --- | --- | --- | --- | --- |
| `<inspect>` | `<goal>` | R0 | yes/no | `<conditions>` |
| `<draft>` | `<goal>` | R1 | yes/no | `<conditions>` |
| `<send>` | `<goal>` | R2 | yes/no | `<approval + dedup>` |
| `<write>` | `<goal>` | R3 | yes/no | `<per-object approval + idempotency>` |

必须人工接管的情况：

- `<ambiguous identity>`
- `<unsupported state>`
- `<sensitive or irreversible decision>`

## 4. 原子动作 Act

| actionId | 只做什么 | target | 风险 | 前置条件 |
| --- | --- | --- | --- | --- |
| `<action>` | `<one side effect>` | `<target-id>` | `<R0-R3>` | `<conditions>` |

规则：一个动作只改变一件事；绝对坐标只在动作边界从最新 target 计算。

## 5. 验证 Verify

| actionId | UI 验证 | 状态/业务验证 | `unknown` 时怎样处理 |
| --- | --- | --- | --- |
| `<action>` | `<observable>` | `<business observable>` | `stop + human review` |

R2/R3 不允许用“点击未报错”声明成功，也不允许在结果未知时自动重试。

## 6. 编排 Orchestrate

状态机：

```text
idle
-> preflight_passed
-> surface_ready
-> state_recognized
-> target_resolved
-> action_allowed
-> action_attempted
-> outcome_verified
```

按应用补充：

| 状态 | 进入条件 | 允许动作 | 成功转移 | 失败转移 |
| --- | --- | --- | --- | --- |
| `<state>` | `<conditions>` | `<actions>` | `<state>` | `<blocked/retry/human>` |

连续模式如果存在：

- 取消：`<mechanism>`
- 最大连续失败：`<n>`
- 退避/熔断：`<policy>`
- 幂等范围：`<message/order/session>`

## 配置、外部依赖与隐私

- 配置和校验：`<source/schema>`
- 外部 API：`<timeout/retry/response validation>`
- 凭证：`<secret source; never commit values>`
- 日志脱敏：`<fields>`
- 截图/消息/订单隐私：`<handling>`
- 剪贴板保护：`<preserve/restore/validate>`

## 验证计划

| 层级 | 用例 | 结果 | 证据 |
| --- | --- | --- | --- |
| 纯函数/fixture | `<case>` | pass/fail/not-run | `<path>` |
| 模拟 UI | `<case>` | pass/fail/not-run | `<path>` |
| R0 probe | `<case>` | pass/fail/not-run | `<path>` |
| R1 draft | `<case>` | pass/fail/not-run | `<path>` |
| 受控 R2/R3 | `<case>` | pass/fail/not-run | `<path>` |

危险失败用例：

- [ ] 错窗口、错客户或错订单会停止。
- [ ] 无候选、多候选和旧 target 会停止。
- [ ] 外部服务错误不会触发副作用。
- [ ] R2/R3 结果未知不会重试。
- [ ] 取消、失败上限和人工接管可到达。

## 当前结论与下一步

```text
R0: <verified/blocked/not-run>
R1: <verified/blocked/not-run>
R2: <verified/blocked/not-run>
R3: <verified/blocked/not-run>
```

- 已知限制：`<facts>`
- 下一步：`<smallest safe step>`
- 重新验证触发器：`<app update/UI drift/date/failure rate>`
- 退役条件或替代方案：`<value>`

设计完整不等于实现可用。只有代码、测试、真实环境和证据同时支持时，才能提升状态。
