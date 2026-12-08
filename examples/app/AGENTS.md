# 应用脚本目录约束

## 唯一通用入口

创建或修改 `examples/app/` 下的脚本前，只需先读 `examples/app/README.md`，再读目标应用自己的 `<app-id>.playbook.md`。

不要把 `qianniu.js` 加入其他应用的固定阅读清单。只有修改千牛实现、核对文档漂移或补千牛测试时才读取它。

API、架构、质量和场景文档按 README 的路由遇到问题再查，不得要求开工前全部加载。

## 必须采用的思考模型

每个 workflow 都按以下职责拆分：

```text
Discover -> Perceive -> Decide/Guard -> Act -> Verify -> Orchestrate
```

- Discover：只发现应用、窗口和表面身份。
- Perceive：只识别页面状态、区域和 target candidates。
- Decide/Guard：判断是否允许动作，处理风险、freshness 和人工门。
- Act：一次只执行一个原子副作用。
- Verify：用新证据判断 `verified_success / verified_failure / unknown`。
- Orchestrate：用状态机串联步骤、恢复、取消和人工接管。

一个函数不得同时承担窗口发现、视觉识别、高风险点击和成功声明。

## 文档驱动要求

- 每个新增应用必须同时交付 `<app-id>.js` 与 `<app-id>.playbook.md`。
- 新 Playbook 从 `APP_PLAYBOOK_TEMPLATE.md` 创建；模板是脚手架，不是开工前必读资料。
- 先在 Playbook 写目标、状态、感知、动作、验证和风险，再实现代码。
- 状态 ID、动作 ID、风险和后置验证应能从 Playbook 追踪到代码。
- 业务行为变化时，代码与 Playbook 必须在同一次修改中更新。
- Playbook 与实际代码冲突时，必须记录并修复冲突，不能用文档掩盖现存副作用。

## 动作与安全约束

- 默认入口只能运行 R0 观察或 R1 草稿。
- R2 对外发送与 R3 业务写入必须是不同 workflow、不同 guard 和不同 verifier。
- target 必须来自最新 surface，注明来源与坐标空间；窗口移动、滚动、导航或缩放后旧 target 失效。
- 找不到目标或候选不唯一时 fail-close；禁止使用猜测坐标继续。
- 原子动作前检查前置条件，动作后读取 UI、状态或业务结果。
- R2/R3 结果为 `unknown` 时不得自动重试。
- 连续运行必须支持取消、退避、失败上限、熔断和幂等。
- 配置、令牌、客户消息和订单隐私不得写入源码或未脱敏日志。

## 实现结构

建议按以下顺序组织文件：

```text
metadata / immutable config
result and coordinate helpers
preflight
discover
perceive
guards
atomic actions
verifiers
runOnce orchestrator
optional cancellable scheduler
one safe entrypoint
```

跨层结果至少包含：

```js
{
  ok: false,
  stage: 'resolve-target',
  code: 'F2_TARGET_NOT_FOUND',
  retryable: true,
  evidenceRefs: [],
}
```

不得混用 `false`、`null`、位置数组和异常表达同一类跨层失败。

## 完成检查

- [ ] 已读 README 和目标 Playbook，没有无目的通读其他案例源码。
- [ ] Playbook 与代码中的状态、动作和风险一致。
- [ ] Discover、Perceive、Guard、Act、Verify、Orchestrate 已分离。
- [ ] 多窗口选择、坐标空间和 target freshness 明确。
- [ ] 失败路径不会发送、提交、发货、删除或重复执行。
- [ ] R2/R3 有独立授权、幂等和业务后置验证，或明确保持 blocked。
- [ ] 已运行适用的语法、类型、单测、模拟集成和真实低风险验证。
- [ ] 交付说明记录实际证据和未验证风险，不用设计分冒充实现分。
