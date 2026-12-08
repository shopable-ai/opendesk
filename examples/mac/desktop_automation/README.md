# Desktop Automation Framework Skeleton

This directory is the intended home for the four-layer desktop automation framework.

Proposed structure:

```text
examples/mac/desktop_automation/
  README.md
  surface/
  layout/
  adapters/
  actions/
```

Layer mapping:

- `surface/`: window discovery, focus, normalized capture, surface snapshot
- `layout/`: structural region partitioning, separator hints, region schema output
- `adapters/`: app-specific semantic mapping such as Slack, Telegram, WeChat
- `actions/`: click, type, guard, verification, evidence emission

Migration note:

- existing `examples/mac/wechat_steps/*` files remain the legacy reference implementation
- new work should prefer the four-layer structure above
- WeChat should re-enter later as an adapter, not as the framework's core shape