# OpenDesk 原生接管 Chrome Native Messaging（实施 R1）

日期：2026-10-10。状态：**Go Host 源码实现 + Linux/macOS 单元验证 PASS + macOS 发行二进制模拟 Chrome 互通 PASS；真实 Chrome 与旧安装迁移仍未验收。**

当次可核验候选：OpenDesk `41311e8bab78c71645958abd090f6e71a697cac2`、Browser 测试驱动 `c4633bf19e4a66523d37a607d6ed611e98dc267b`。证据：[GitHub Actions #37980235403](https://github.com/shopable-ai/opendesk/actions/runs/37980235403)：`transport (ubuntu-latest)`、`transport (macos-latest)`、`Real OpenDesk executable against simulated Chrome` 全部 PASS。此处的“Chrome”是帧协议**模拟客户端**，没有实际浏览器页面、网站授权、Sidebar 任务或 Node→Go 生产安装切换证据。

适用：`shopable-ai/opendesk` 的 `opendesk browser` 子命令及 `shopable-ai/opendesk-browser` 的现有 Chrome 扩展。

日常连接、目录工作区和旧版授权撤销请先看[桌面菜单使用指南](desktop-browser-connection.zh-CN.md)。

> **R17 当前增量：** 裸 `opendesk browser` 现用于当前目录直连，`opendesk browser dev [dir]` 与 Node `opendesk-dev [dir]` 共用一个 Resolver；新增多来源协商，旧 Go 单文件、长期 Workspace 和高级 MCP 保持独立。此文其余 R1 安装/单 Provider 介绍保留历史口径。直接使用见 [R17 说明](local-directory-cli-r17.zh-CN.md)。架构前置审计见 Browser 仓库 `docs/architecture/browser-framework/opendesk-native-takeover-r1.zh-CN.md`。

## 同一安装的多个 Chrome Profile 与扩展（2026-11-04，Mac 开发实现）

同一份 OpenDesk 安装可供多个真实 Chrome Profile 同时连接。每个 Chrome Native Port 自动取得随机连接 ID、独立凭据、私有 socket 和授权目录，用户无需编辑 socket、重复 setup 或安装多份 OpenDesk。连接 ID 是 Native 身份，不是可信的 Chrome Profile 名称，不能用来启动或猜测操作系统 Profile。Controller 继续遵守 Browser 原有单执行槽。

沿用首次 setup 的主扩展 ID；额外扩展必须先从 Chrome 读取真实 ID，再通过原安装事务精确批准。最多主 ID 加七个额外 ID，manifest 与 Host 都核对完整 `chrome-extension://<id>/` Origin，扩展自报的 ID 不构成批准：

```sh
# 使用已安装并放在 PATH 的 opendesk；命令不依赖当前工作目录。
opendesk browser extension approve --extension-id <第二个真实扩展ID>
opendesk browser extension list
opendesk browser connections
opendesk browser --connection <32位连接ID> bridge.status
```

在两个 Profile 中各自通过原 Native Agent 设置授权并连接即可；不同获准 ID 也可在同一个 Profile 并存。发现连接只做认证，不授予目录权限。仅一个候选时普通命令可以自动选择；多个候选（含 legacy socket）返回 `E_CONNECTION_REQUIRED`，未就绪候选不会被悄悄跳过。也可设置 `OPENDESK_NATIVE_CONNECTION=<连接ID>`，该环境变量只选择身份，不承载凭据。显式选择消失或未就绪的连接会失败，绝不切到剩余连接。

```sh
opendesk browser --connection <32位连接ID> dev --read-only /absolute/project
opendesk browser --connection <原连接ID> request.get --file /absolute/reconcile.json
opendesk browser extension revoke --extension-id <第二个真实扩展ID>
```

`request.get` 的文件参数仍遵守 Browser 原请求合同；未知结果必须显式选择原连接。旧单 Host 的只读对账可显式选择 `--connection legacy`，没有 selector 时即使只剩 legacy 也拒绝对账。Go/Node scoped Workspace CLI 保持租约并输出精确 URL，须在所选连接所属的 Profile 打开；当前不能自动识别并启动该 Profile。原 legacy 启动行为保留。

关闭或撤销一个 Port 不会关闭其他连接。重连使用全新 scope，旧 project/workspace 授权不继承；撤销后即刻重新批准也不会复活旧 scope。scope 发布与批准/撤销共用安装锁，过期的安装快照不能创建连接。批准/撤销先完成事务预检，再永久退役旧 scope；后续失败的错误消息会说明扩展 ID、确认退役数量和安装状态待检查，不能删除 marker 恢复旧授权。修复安装状态后需重新连接和授权。主 ID 不能单独 revoke。CLI 对安装锁竞争保留两秒有界等待；新版存活 Host 则持有原帧等待安装发布，直到自己的 Port 关闭可取消，不能因两秒等待耗尽而关闭其他浏览器的 Host，也不能绕过撤权检查。

超时请求释放活跃容量，保留独立、有界的未知结果围栏，避免十二个丢失回执耗尽正常对账/停止槽位。迟到响应只处理自己的 requestId；不得换 ID 自动重放未知效果。本节是核心开发合同，真实证据必须另行绑定当前候选；不表示正式发布、全浏览器矩阵或 Windows Native Host 已通过。

### 多连接期间滚动更新（2026-11-09，源码候选）

日常连接并存不要求关闭浏览器。新版沿原 `opendesk browser update`、安装锁及 wrapper/config/manifest 三文件事务更新默认可执行路径：**已经运行的连接继续保留原版本、凭据和 scope；之后的新连接使用新版本。** 不断开、迁移或重发旧连接的请求，不另建 Broker、daemon 或授权库。选择独立构建的持久版本路径，保留旧运行版本及其配套资源；此事务不覆盖、删除或回滚可执行文件本身，不能把外部原地覆盖 App 文件也解释为已受本机制保护。

新 Host 发布 `ConnectionUpdateVersion=1`。只有全部活动 scoped Host 支持此合同，才允许保留连接更新；旧单 socket 或任何不支持的活动 Host 仍返回 `E_SOCKET_IN_USE`，安装文件保持不变。连接目录可被默认安装与命名实例共享；更新仅在验证另一实例的私有安装、wrapper、manifest 与完整 scope 绑定后排除其连接，不因自报 ParentRoot 跳过。无法校验且不能用 lifetime lock 证明已退休的记录返回 `E_CONNECTION_NOT_READY`。首次从旧版迁移要等相关任务正常结束，再通过原入口安全重连；不要求关闭浏览器或对话，也不以 `pending=0` 猜测未知任务已结束。本轮没有实现自动空闲交接或替用户断开旧连接。

当前安装的 `retainedConnections` 只记录至多八个活动 scope 的精确配置摘要，不授权可执行路径通配或新连接。保留记录也不绕过 extension Origin、父凭据、Profile、私有路径与撤权检查；批准、撤销和再次批准仍使用原永久退休标记。连接清单新增 `liveUpdateSupported`、`runtimeCurrent`；更新结果新增 `activeConnectionsPreserved` 和 `runtimeActivation:"new-connections"`，不能把“默认运行路径已更新”解释为“所有旧连接已换版本”。

v1 摘要是冻结 JSON 字符串数组的 SHA-256，顺序为：域标记 `opendesk.native-connection-runtime.v1`、ApprovedExtensions、ConnectionID、ParentRoot、ParentCredentialDigest、Name、ExtensionID、Browser、UserDataDir、SocketPath、ClientCredential、InstallRoot、Provider、Executable、CreatedAt、InstalledAt。空值保留为空字符串；后续增加 Installation 字段不能改变 v1 摘要。它绑定 scope 配置，不是二进制签名或运行中进程的字节证明。CLI 另核对实际 `os.Executable`，更新前启动的旧 launcher 不能冒充新运行时发布连接。

定向验证覆盖：更新前请求在更新后收到原回包、新旧连接同时可用、连续更新剔除退休 scope、精确绑定与身份负例、旧版/未知活动记录拒绝、取消恢复原 retained 集合、撤权再批准不复活、命名实例并存，以及安装锁争用超过两秒不关闭 Host。当前 race 定向回归 29 个顶层测试、36 项含子测试通过。新编译 CLI/Native 的临时 HOME 联调也通过：两个真实 Native 子进程更新后完成原请求，官方 wrapper 启动新版，独立实例更新不干扰默认实例，关闭后的显式选择不回退；Chrome 端为模拟帧客户端，未使用真实浏览器。原始结果、二进制摘要与隔离 overlay 在 `.runtime/tests/native-rolling-update-20261109/verification.json`。独立源码复审未发现未解决的 P0/P1/P2，复审者未独立运行测试。真实浏览器迁移、真实模型持续推理、签名 App 部署及 production 均为 `NOT_TESTED`。

**签名候选已准备，未部署：** 独立持久路径 `~/.opendesk-browser/native-agent-r1/build-native-rolling-update-20261109/OpenDesk.app` 包含本次 Native 修复及原已审计 CLI 0.162.1；复用同基线、已核验的配套资源，在副本中更新主程序后使用现有固定开发证书重新签名，未修改旧 App。深度严格签名验证通过，`browser ai doctor` 返回 `READY_FOR_TURN / inferenceVerified:false`。另在临时 HOME 中使用真实旧签名 App 与新候选验证：旧活动 Host 拒绝更新且三个安装文件摘要不变、旧请求仍可响应、正常 EOF 后原官方更新成功、wrapper 启动新版并完成请求；Chrome 端仍为模拟帧客户端。证据在 `.runtime/build/native-rolling-update-20261109/candidate-evidence.json` 与上述测试目录的 `legacy-candidate-smoke.json`。日常两条连接仍为能力版本 0，不能用本候选的就绪状态证明它们已迁移，亦未发送模型请求。

> **Mac 本地实施入口 R5（2026-10-10）**：重新编译完整 OpenDesk.app、安装到长期固定路径、让 Chrome 按需启动 Go Native Host，以及通过 Codex CLI 联调真实网页的操作说明见 [Mac 构建、安装与测试](native-mac-build-install-test-r5.zh-CN.md)。可直接复制的本地 Codex GOAL 见 [R5 提示词](../../../prompts/automation/native-messaging-host-mac-codex-r5.zh-CN.md)。该文档不会把模拟 Chrome 或旧 Node Host 的成功外推为真实 Go/Chrome 全链路验收。

## 范围冻结：只接管 OpenDesk Browser Native Messaging Host

2026-10-10 用户澄清：**需要替换的是浏览器扩展 Native Messaging 的独立 Node.js 配套 Host，而非 OpenDesk 或 opendesk-browser 项目中的所有 Node.js 功能**。本实现负责 Native manifest、Chrome stdio 帧、用户私有 IPC、配套 CLI 和必要的设置/诊断兼容。它不得为了“去 Node”而改写/删除 WXT/Vite/webpack/npm 编译体系、浏览器 JavaScript、原 Desktop/MCP/Flow、用户脚本及其他独立服务。

旧 Node Host/安装器是迁移期的兼容与回滚对象；`native-agent/local-dev/` 的 Node MCP、Resolver 与多文件 ESM/npm/HTTPS 开发工作流具有真实消费者。Go 单文件 Provider 可作为 Native 链路的增强，但**不构成对这些独立功能的删除授权**。只有同候选的完整功能等价、真实 Chrome / 本机安装回滚、安全权限与历史消费者验收通过后，才考虑精确退役已被 Go 完全接管的 **Native Host 专属运行路径**；不可删除整套 Node 源码目录。

## 一句话决策

**生产端不再让最终用户为了 Chrome Native Messaging 安装 Node.js。** Chrome 直接启动现有 OpenDesk 原生可执行程序的 **`browser native-host` 纯传输模式**，由程序本身承担 Native 帧、独立权限校验与进程生命周期。当前扩展中的 Sidebar RunHost / Controller / Worker / 存储、网页授权、documentId、结果和 Stop 全部保持原权威。

本方案不是“Go 里面运行 Node”，不启动 HTTP、localhost 服务、浏览器 CDP 旁路，也不调用 OpenDesk 桌面坐标自动化来处理网页 DOM。OpenDesk 桌面启动或关闭不影响 Chrome 自动管理 Native Host 的生命周期。

```text
用户 Chrome Extension（当前账号/当前真实标签页）
    ↕ chrome.runtime.connectNative
Chrome 自动启动：opendesk browser native-host（无 UI；无 Node）
    ↕ 已认证的用户级 Unix Socket
opendesk browser CLI（未来统一 MCP / OpenDesk Agent client）
    ↕ 原 Native request/response
Extension SW → 既有权限/Admission Ledger → Sidebar RunHost → Controller/Worker
                                                       ↘ 原持久 Run/Result
```

## 首次安装（新的独立安装，无 Node Host）

1. 将 **同一 OpenDesk 程序**安装在持久的绝对路径上（不要依赖容易被清理的临时 `go run` 路径）。
2. 当前开发包尚未固化真实的 Chrome Web Store 发行 ID，因此在首次本机开发测试中，从 `chrome://extensions` 读取实际的 32 字符扩展 ID；正式发行版将由安装器自动提供该身份。
3. 首次开发测试时在终端执行一次：

   ```sh
   # 使用已安装且放在 PATH 的 opendesk；不需要 node。
   opendesk browser setup --extension-id <你实际安装的扩展ID>
   opendesk browser doctor
   ```

4. 打开扩展的 **Native Agent 设置**，从真实 Chrome 页面点击「授权并连接 OpenDesk」，然后打开 Sidebar 工作台；再次 `opendesk browser doctor` 观察 `connected:true`。**doctor 连接成功不代表已经运行任意脚本或授权某个网站。** 真实执行仍需要对应站点权限和用户主动发起。

Chrome for Testing 可以在一个明确测试 Profile 内安装（不影响普通 Chrome）：

```sh
opendesk browser setup --extension-id <实际扩展ID> --browser cft --user-data-dir /absolute/profile/path
```

`--user-data-dir` 必须是**已经存在且能解析的绝对目录**。目标 CFT 的 Profile/扩展 ID/manifest 必须匹配。不要把 `--browser cft` 当成浏览器实际正在使用该目录的证据。

**日常使用：** 已有合法 Go Host 安装时，再次调用 `opendesk browser setup` 或 `opendesk browser update` 可以完全省略 ID、browser、profile 参数，安全复用已保存的精确绑定；正式用户不应需要运行这些命令，后续由 OpenDesk 安装器接管。未绑定官方 ID 的全新开发环境仍需高级显式 ID 或待实现的 GUI 配对，不能声称已零配置。Chrome 自己启动 `opendesk browser native-host`；用户无需单独运行 Node、本地代理 daemon、占用固定端口或打开桌面 App 主界面。若要进入 OpenDesk 桌面 GUI，照常启动原程序，二者是独立模式。

**实例隔离：** 默认实例只在 `OPENDESK_NATIVE_INSTANCE` 未设置时使用既有 `~/.opendesk-browser/native-agent-r1`，不会迁移或覆盖现有 Node Host。设置为空字符串或不匹配 `^[a-z][a-z0-9-]{0,31}$` 会返回 `E_INSTALL_INSTANCE`，不会回退默认实例。合法命名实例写入 `~/.opendesk-browser/native-agent-instances/<name>`，并且必须使用 `--browser cft` 与显式 `--user-data-dir`，否则返回 `E_INSTANCE_PROFILE`。生成的 Chrome launcher 会固定安装时实例，默认实例会清空外部 selector，命名实例会显式导出该 selector，避免 Chrome 继承污染环境。

## 开发者与 AI 调用

原始请求 API 完全沿用 Browser 原合同：`bridge.status`、`target.current`、`script.save`、`run.start`、`run.get`、`run.stop`、`page.preview`、`page.get`、`page.dispose`、`request.get`。请求可加 `--file <request.json> --request-id <id>`，CLI 返回浏览器原生 response JSON，不重新包一层 Go API。失败后 **不得盲目换新 requestId 自动重放**；效果未知则只按原 admission ID 做只读恢复。

```sh
opendesk browser bridge.status
opendesk browser target.current --file ./request.json
opendesk browser run.get --file ./run.json --request-id read-existing-run-1
```

现有 `native-agent/local-dev/mcp.mjs` **仍是 Node.js 的开发辅助程序**（项目解析、npm/HTTPS 模块构建等）；R1 的目标是取消 **普通用户的 Native Host 配套 Node 依赖**，而不是宣称所有开发时 npm、WXT、Codex 工具都已去 Node。此 Go Host 已兼容 `provider.register/dev.request/dev.response` 传输合同；后续可单独把开发者 MCP/provider 合并进 OpenDesk CLI/MCP，但需保持现有 JS Resolver、锁文件和沙箱语义且走独立证据验收。

## 安全与生命周期边界

- 只允许安装事务精确批准的 `chrome-extension://<id>/` Origin；manifest `allowed_origins` 和进程 argv 双重校验。用户必须主动授予扩展 Native 权限；调用页面必须另行授权对应网站。
- 使用原 `com.shopable.opendesk_browser.agent`、wire v1、最大 61440 字节 Native/IPC JSON、8 client/12 inflight、10s hello/welcome、3s IPC 认证、138s Host/145s CLI 超时，保留 `E_EFFECT_UNKNOWN / OUTCOME_UNKNOWN` 和 Browser SW 持久栅栏。
- 安装根与 Socket 是当前用户私有资源（0700/0600）；凭据只保存在模式 0600 的 `install.json`，不入命令行、环境变量或日志；Socket 存在即拒绝抢占，清理仅移除自己拥有的 inode。
- 本机 Host 不拥有浏览器页面权限、脚本业务执行、录制、Flow 发布、跨运行结果库或 Desktop Scheduler。
- `doctor` 区分 `installed`、`socketExists` 和真实 `connected`，不得把套接字存在当作可用连接。

## Go 原生单文件项目读取（Node-free R4 候选）

Go Host 新增最小的 `projects.list / project.resolve` 单文件 Provider，不需要额外启动 Node MCP。该 Provider **只读取用户明确授权的真实 JS 文件**，并沿用 Browser 原有 Native/Sidebar/RunHost 权限和结果接口；Go 不执行网页脚本。

```sh
# 已完成真实 Extension ID 的 Go Host 首次安装后，用户/AI 显式授权：
opendesk browser project add --path /absolute/path/to/example.js --runtime-kind controller --site-origin http://127.0.0.1:43111
opendesk browser project list
# 使用上条真实返回的 bindingId 进行撤销：
opendesk browser project revoke --binding-id local-xxxxxxxxxxxxxxxxxxxx
```

仅支持 `.js/.mjs` 单文件：Controller 的 `async-main`，或 Page 的 `--runtime-kind page-userscript --entry-format async-main|classic-userscript`；最多 8 个文件，48 KiB 单文件上限。每条授权绑定**精确文件 inode、网站 origin、执行种类、extensionId 和 Native credential**。路径符号链接、目录、文件替换、无效来源、超限或非 UTF-8 均拒绝；不会扫描整个项目、发送文件路径、执行 npm 脚本或自动运行 Browser。

授权持久化于用户私有 0600 文件。已连接的 Go Host 会接收经过凭据校验的 `project.changed` 只读授权变化通知，轮换 Provider epoch，让 Sidebar 刷新项目而非运行网页代码。命令输出 `providerNotified: true` 表示 Host 已确认通知；为 false 时代表可能尚无活动 Native Host，下一次正常连接会读取持久授权。撤销后旧 epoch 不能重新获得原项目源码。卸载 Go Host 时授权一并销毁，不让另一扩展身份继承。

Node.js 的价值因此进一步收缩：**普通浏览器草稿本来就不需要 Node；现在受权单文件也不需要 Node 运行服务**。原 `native-agent/local-dev` 的 Node MCP/webpack 仍用于多文件 ESM、npm/HTTPS 锁定依赖、开发 source map 等高级能力；浏览器扩展自身的 JS 和 WXT/Vite 构建工具也必须保留。未来只有证据证明这些高级消费者已有可靠 Go 等价能力才能退役其 Node 实现。

正式 Go 文件选择/目录授权 GUI、Chrome Web Store 固定 ID 的零参数安装、开发版安全配对、旧 Node→Go 安装备份/回滚、多 Profile、真实 Chrome 页面 Run/Stop 以及 Windows Native Host 均需单独验收。项目 Provider 的 stdio 模拟 Chrome 测试不能被升级为真实网页执行证据。

## Node 旧安装与正式迁移

`opendesk browser setup/update` **绝不会静默覆盖**现有 Node Host 安装：检测到旧 `install.json`、launcher 或冲突 manifest 返回 `E_MIGRATION_REQUIRED` / `E_MANIFEST_CONFLICT`。绝不可因为 Socket 不存在就判断 Node 没有未决副作用。

既有用户应保留旧 Node provider，直到符合这些条件：当前运行完全停止、相关 admission 的 `OUTCOME_UNKNOWN` 均已核实、Node 安全/断线基线与 Go 对照协议通过、原安装的 manifest/wrapper/install.json 与文件缺席状态已逐字节加密/私有备份。迁移需显式交接，不能调用新 `setup` 当作无风险升级。旧 Node CLI 的 `cleanup` 只适合明确完成退役并已备份的安装；原 request 不能因切换/回退重放。

新安装可以独立使用 Go；只有确认真实 Chrome + Codex 调用 + 重启/撤权/断线矩阵通过后，才能把 **默认生产入口**从 Node 旧实现改为 OpenDesk。

## 验收口径（不可造假）

| 检查 | 当前最低必需的证据 |
| --- | --- |
| Go 源码与单元 | `go test ./internal/browserbridge ./internal/browsercli`；明确工具链版本 |
| 同二进制入口 | `go test ./cmd/opendesk` / 真实发行程序，无 AppKit 窗口/daemon/HTTP |
| 无 stdout 污染 | 读取原始 Chrome Native 4-byte frame，不允许任何 Go/C 初始化日志 |
| 协议 / Socket | 当前 Node 相同输入，Go 实际子进程、鉴权、断开、乱序/迟到 ACK、限额 |
| Browser 互通 | Browser 仓库 `tests/environment/opendesk-native-provider.test.mjs`，设置 `OPENDESK_BROWSER_BINARY` 为实际 Go 二进制（模拟 Chrome，不是真浏览器） |
| 真实 Chrome | 原本可信 Options 权限按钮 + 当前网页授权 + Controller durable result + Stop released + 断线 + 重启 |
| 迁移与回滚 | 逐字节安装备份、原 owner 交接、切换/恢复完整回执，不覆盖其他 Host |
| Windows | 当前 `E_PLATFORM`，待平台专属 registry/Native Messaging 验收；不可声明兼容 |

与本次实现关联的测试，未实际运行前必须标为 `NOT_TESTED`，不得仅凭源码存在评为 95+ 工程验收通过。
