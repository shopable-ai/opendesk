# GOAL：OpenDesk · Voice Input Receiver R1 — 现有 App Mode/Webhook 验证及最小 LAN 入站能力
任务 ID OD-VOICE-INPUT-RECEIVER-R1。仓库 https://github.com/shopable-ai/opendesk ，master；目标目录 apps/voice-input-receiver/；本地 /Users/shopme/Documents/workspace/opendesk。voice-input/main 业务基线 `7c4aae2db89ad7006c7c9d1a55ee80882d33990d`。原目标：手机已识别最终 Markdown 快速、可靠进入明确授权电脑目标编辑器；保持原功能，复用 OpenDesk，不重写手机/ASR，不维护两套 receiver。
## 应用归属
在 `apps/voice-input-receiver/` 直接实现正式独立 App Mode 小应用；参考 `apps/ai-assistant/` 和 `docs/maintenance/opendesk-mini-apps.zh-CN.md`，按现有应用安装与打包机制演进，不在 `examples/` 再维护第二套产品源码。G1 仍是零宿主改动的技术验证，不代表生产发布或默认随主程序安装。

## 当前真相
已完成：四份旧附件源码/哈希核对；voice-input 已有 LF01–18/LB01–10、R2、API v1、DR 测试基线，勿重复历史搜索；核对 OpenDesk 当前 App Mode/Webhook/输入/存储/API/native 路由，Webhook 明确 loopback-only。
未完成：真实 demo、LAN 安全 ingress、跨重启持久收件与可证明输入、手机实机联调及资源测试；不得把设计分/静态审计当已运行。
## 开始前
读取 AGENTS.md、当前目录 README.md 和 HOST-CAPABILITY-DESIGN.zh-CN.md、其中链接的业务协议/PRD/历史需求/验收矩阵；核对本地/远端 HEAD 与未提交、并发工作；不覆盖用户修改、不开分支、不改旧附件；只读必要 canonical API 与实现。涉及新增 Runtime API 读 docs/api/.rules.md，按 native owner 规则维护实现/类型/文档/测试；涉及打包读对应 Skill。若新基线能力有变化先更新差量，不重复已验证事项。
## 执行树（按门禁前进）
- G1 现有框架零改动 spike
  - 创建最小 App Mode package 与 JS/ESM 业务模块，复用 manifest/app shell/tray、Webhook.listen、SQLite/受控编辑器、现有输入原语。初始只同机授权 loopback，禁旧8088及公网；只用现有签名。
  - 一条可运行命令从仓库根目录启动；用真实 HTTP caller 发送中文/英文/emoji/Markdown/连续3段；真实目标证据、重复ID/冲突/队列/取消/隐藏/重复启动/退出和回收。
  - 不因 Webhook 接收成功宣称手机完成；对比独立 Go receiver-only 的实现/运维成本，输出复用与缺口证据。
- G2 宿主差量
  - 定向核查现有 LAN/证书/securestore/网络生命周期/route owner 与跨应用输入能力；最小设计独立 TLS listener/mux、可信身份与本地授权、有限 discovery、业务路由注册/注销和 worker 生命周期；只在 G1 实证缺口时修改宿主。
  - 维持既有 Webhook loopback 和管理面边界，不能仅改 bind addr，不能代理任意 script；不虚构 public API。按 voice-input API v1 对齐配对、health、delivery/status/undo；不新立手机协议。
  - 若选择外部窄桥则记录其取舍/删除双实现计划；若需真正统一多 App gateway，先以真实第二 app 和 owner/租约要求证明必要性。
- G3 端到端功能
  - SQLite durable inbox、ID/hash/sequence/epoch、真实 ACK；单目标执行 lease、目标身份+范围+版本、APPLIED/UNKNOWN；崩溃不可自动重放；取消/撤销、断网不自动补发，越权与错焦点拒绝。
  - 真实手机→OpenDesk→受控编辑器连续自动输入，验证LF/LB/DR并至少一项真实日常授权目标，未证范围不盲删/不冒充 APPLIED；未确认动作默认禁用，另列缺口。
- G4 性能与稳定性
  - 执行设计阈值、真实平台矩阵、8h长稳、丢ACK、重启、容量/权限/网络变更；记录可复现日志，区分 mock、构建、真实运行。macOS 优先，Windows实机未获得则标阻塞；不把交叉编译当真机。
- G5 交付
  - 测试资产归 tests/，公共 Runtime 行为用 tests/runtime-api/*.js，证据归 .runtime/tests/；一条启动命令、提交 diff/SHA/远端核验、每条 PASS/FAIL/BLOCKED/NOT_STARTED、剩余差量。设计评分与生产门禁分离，目标95+；任一否决不宣布完成。
  - 验证通过后才在 voice-input 仓库协调替换 R2 的 Go receiver-only 实现归属，保留既有协议和手机 UI/ASR。正式产品变更按 AGENTS 版本要求递增。
本轮不要重新设计整个 App Framework、重跑原 EXE 恢复、重写 ASR 或建立第二套 PRD。先让 G1 可实测，真实缺口驱动 G2。
