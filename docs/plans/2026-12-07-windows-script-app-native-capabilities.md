# Windows 小应用可信窗口与随包原生扩展

## 需求校正 · 2026 年 12 月 8 日

让独立 Windows 小应用的 JS 能调用应用包自带的 Native Extension，部署时省去单独向 Runtime 安装扩展。

用户在「完成微信客服方案选型报告」提出 Windows `ui.createTrustedWindow()` 和「在小应用里面可能需要包含类似的，嗯，扩展程序」两个问题（消息 `01a250fa-1404-7ef1-bc37-f7563fe237a7`）。下一条要求专家评分 95 分以上、明确目标和关键测试，并说「可能需要有一个测试 Demo」（`01a250fa-53b7-7821-8f23-28ce490e4b27`）。在「完善 Windows 可信窗口与小应用随包扩展」，用户再次指出「不缺普通的，嗯，小 Demo」，需要证明原生扩展能放进小应用本身（`01a25180-3abb-7b40-9d2b-f9a6b04a0a5b`）。离线加法是此前代理选的夹具，PRD 和原 W03 把点击回显放进随包能力的主验收，导致两个问题必须一起验证。本轮增加无窗口入口，将可信窗口保留为独立验收。

基线 `e95a42addaebca7d95b405655fedd870c443caa0` 已有普通小应用、Tray、Windows portable Builder。原 App Mode 自动启用 Runtime 级发现，运行时按可执行文件位置找扩展。即使把扩展和 App 装进同一发行目录，原 App 清单也没有私有依赖、版本或摘要声明。2.17.0 候选使用 App Manifest 验证包内扩展及授权，将绑定交给本 App 主 execution。

开发者把扩展放进小应用 → 声明版本、目标与文件摘要 → App JS 调用自己的扩展 → 搬移整份便携目录后复验相同调用。

| 用户要什么 | Demo 如何证明 | 现有证据／待验 |
| --- | --- | --- |
| 本 App 自带并调用扩展 | 无窗口入口从干净 Runtime 启动，核对 App 根、`app_private`、版本、摘要及 `hello` 回包 | 基线 macOS 真调用对照、Windows 包布局和摘要已验，Windows 开发真调用待验 |
| 搬移后仍可使用 | 复制或移动整份 portable，从新位置调用同一方法并核对来源。Explorer 另验取消和允许 | Windows x64 交叉构建、共享 staging、搬移和复制后的静态核验完成，Windows 两入口的运行待验 |
| 拒绝损坏、未授权或串用 | 破坏包内声明或产物，保留同名 Runtime 对照。两 App 用不同 PE 摘要区分，普通脚本验证无私有绑定 | 静态负例与主机回归覆盖校验和作用域，目标机拦截、授权及零子进程待验 |
| Windows 可信窗口 | 单独运行离线加法窗口，验真实 WebView2 消息往返和视觉 | 有目标宿主交叉构建与此前浏览器模拟，Windows 实窗待验 |

首版随包的是构建后的 Windows x64 单文件 one-shot EXE 和扩展清单。具有明确接口、能适配现有协议并独立完成每次请求的原生组件适用。需要捆绑 DLL 或持续运行的组件，要拿到具体接口和依赖再评估。业务源码可复用性取决于形态、接口、依赖与授权。「OpenDesk 微信客服开发方案与专家评审」及其落盘方案已有 JS、SQLite 和可选 Query API 路径，目前没有确认必须塞入小应用的特定原生模块。[微信开发方案](../../apps/ai-wechat/opendesk-development-plan.md)

Windows portable 是当前候选的分发入口。菜单 ZIP 在校验处拒绝私有扩展声明，菜单现场拒绝待验。当前 Builder 未提供 MSI/MSIX 系统安装器。签名及发行归档认证待验。[最小 Demo](../../examples/app-mode/windows-native-calculator/README.md) · [资格与证据](../quality/windows-script-app-native-capabilities-20261207.md)

### 独立自动化相关性评审

第一轮复核上一版计划与 Demo，第二轮由另一位代理直接复核原始消息、旧版源码、本轮 Demo 和落盘证据。相关性分数独立于此前 PRD 可读性 96/100 和框架技术资格 90/100。

| 项目 | 首评 | 复评 | 扣分和处理 |
| --- | ---: | ---: | --- |
| 原始需求可追溯 | 16 | 20 | 原版未把用户要求和代理所选的 HTML 演示路径分别追溯。本轮补原话和消息 ID。 |
| 旧能力与新增能力准确 | 19 | 20 | 原版缺真实目录和来源对照。本轮补原 HEAD 的两次实跑及新包布局。 |
| Demo 对核心缺口的证明力 | 12 | 19 | 原版把 HTML 列为必经，缺有同名 Runtime 扩展时的坏包反例。复评仍扣 1 分，负例步骤需跨章节拼装。 |
| 范围及微信背景 | 17 | 19 | 原版未充分描述微信背景和支持形态。复评仍扣 1 分，通用菜单 ZIP 指南缺私有扩展例外。 |
| 交付判据与证据真实性 | 18 | 19 | 原版缺来源、进程及结果绑在同一调用的验收路径。复评仍扣 1 分，未串起首轮 macOS 临时目录失败。 |
| 合计 | **82** | **97** | 第一轮因依赖 HTML 主验收未通过。复评达到 95 分，四项相关性硬失败均未触发。 |

复评后追加无窗口复跑命令、菜单 ZIP 的明确例外和本机回归失败缘由。第三轮由第二位代理独立复核差异，给出 **99/100**，五项依次为 **20、20、19、20、20**。第四、五轮仍为 **99/100**，复核分别指出 Runtime 对照的子串匹配可能放过 420，以及 PowerShell 隐式转换可能放过布尔值。命令改成检查退出码、解析唯一 JSON 并精确检查问候文字与整数 42 后，第六轮静态复核确认该扣分结清，最终 **100/100**，五项均 **20/20**。Windows 实机和发布签名的验收仍待补证。

## 交付目标

让开发者使用 OpenDesk 的 JavaScript Runtime 开发可独立分发的 Windows x64 小应用。应用可以在自己的原生窗口运行受控的本地交互页面，并调用随该应用分发、经 Runtime 验证的 Native Extension。交付框架实现、公共契约、一份可复跑的离线 Demo 和对应证据。首版分发验证以 Windows portable 为基线。若 OpenDesk 菜单 ZIP 安装走不同的信任与加载路径，独立核对其支持范围。MSI/MSIX 安装器按现有产品范围报告。

设计经独立技术评审达到 **95/100 或以上**，且关键安全、兼容性与验收项具备证据。设计通过、代码通过、Windows 打包通过与 Windows 实机通过分别登记。

## 已确认的基线

- Windows 已有 WinForms/WebView2 UI host，普通 HTML surface 禁用页面脚本。在基线 `e95a42a`，Runtime 和 driver 将 `ui.createTrustedWindow()` 限定在 macOS。现有客服 React 页面使用这个 API。[当前 Runtime](../../automation/custom_ui_trusted.go) · [Windows WebSurface](../../pkg/customui/winhost/WebSurface.cs) · [UI 契约](../api/ui.md)
- 基线 App Mode 已启用 Native Extensions。V1 从 Runtime 可执行文件旁或宿主发布包内的目录发现扩展，由 Runtime 生成不可变 JS binding，并在调用时启动 one-shot 子进程。基线 App Mode Manifest 无私有扩展声明，默认发现器也无 App package root。两种真实目录的对照见本页的需求校正和资格记录。[当前 App Mode Runtime](../../cmd/opendesk/app_mode.go) · [Manifest](../../pkg/appshell/manifest.go) · [Discovery](../../pkg/nativeextension/discovery.go) · [Native Extension 契约](../api/native-extension.md)
- 独立可搬移的 portable artifact 已有 App Builder 契约。OpenDesk 菜单 ZIP 安装、portable 发布和系统级 installer 各有独立入口与验收。[App Builder](../api/app-builder.md) · [Script App Packaging](../api/script-app-packaging.md)

## 设计必须回答的问题

1. **Windows 可信窗口。** 优先评估沿用现有可信窗口 API 与 host 协议，在 Windows host 中提供相同或明确声明的平台子集。固定页面包内来源、内容校验、导航与网络边界、窗口与会话隔离、有界双向消息、能力协商和生命周期。普通窗口继续按现有契约关闭页面脚本。
2. **App 私有扩展。** 分别证明开发态 `-app` 和独立 portable 产物中的依赖选择与载入。复用现有 manifest/digest、执行权限、超时和子进程收尾。Package 写入范围、声明来源、应用/发布者信任、目标平台、版本与冲突行为须进入公开可测契约。复制应用资源或安装时的结构校验本身不能授予执行许可。One-shot 扩展的持续服务需求单独评估。
3. **兼容及发布。** 评估对已有无扩展 App、Runtime 级扩展、macOS 可信窗口、菜单 ZIP、打包签名及升级回退的影响。每条入口只宣布已经核验的能力，避免要求开发者手工复制全局插件或改 OpenDesk 源码。

## 最小 Demo

复用 `go-basic` 和同一个 staging 脚本。随包验收入口只运行 App JS，调用 `hello`，输出来源与回包并退出。A/B 使用相同的扩展 ID 和不同 PE 摘要。验证可信窗口时另启用原离线加法入口，在 HTML 与 App JS 间往返消息。两种模式均无账号、外网或真实聊天数据。

## 关键测试条件

| 编号 | 条件 | 可独立核对的证据 |
| --- | --- | --- |
| W01 | Windows 开发入口加载当前 Demo HTML 并能在真实窗口双向交互。缺运行时或宿主版本不兼容时给清晰诊断。 | 记录 Runtime/host 版本、包路径、页面哈希、实际进程和截图。按钮操作返回正确计算值。 |
| W02 | 受限窗口继续关闭页面脚本。可信桥只接收授权窗口的有界消息。变更内容、非法资源来源、未授权导航、越界消息和跨窗口投递按契约拒绝。 | 正反例各有独立断言及消息计数，失败路径无扩展调用。 |
| W03 | 在干净 Runtime 用 `-app` 调用私有扩展。Windows Builder 和发行脚本的完整 portable 搬到源码目录外后复跑。Explorer 单独验证授权。 | 包布局、版本和摘要、实际包根和 `app_private` 调用事件、方法回包，以及 Explorer 允许和取消证据。 |
| W04 | 包内缺失、改动、不兼容、摘要不符、冲突或未授权时拒绝。Runtime 有同名可用扩展时仍拒绝坏包。A/B 独立使用各自副本。 | 无入口启动记录、零扩展子进程、同名 Runtime 扩展正常调用对照、A/B 各自 PE 摘要及普通脚本和旧 App 查找结果。 |
| W05 | 超时、崩溃、关闭、退出、重新启动和单实例重唤醒遵守生命周期。 | 调用收到明确结果或错误，退出后无遗留扩展进程、窗口或旧会话。 |
| W06 | 维护已有 macOS 可信窗口、普通窗口、既有 Runtime 级扩展及无扩展 App 的兼容性。 | 正常入口的既有回归和对应构建证据。Native Extension 的 Linux/Windows 跨平台验收范围按仓库要求记录。 |
| W07 | Windows 主窗口的尺寸、留白、完整文字与键盘可用性过关。签名、移动后启动和安装路径按声明的发行范围核查。 | 当前构建的真实窗口截图与实际操作证据。便携构建、菜单 ZIP 安装和正式 installer 各自登记。 |
| W08 | 文档命令从声明工作目录原样运行。可诊断所用宿主、App 与扩展版本，失败可复现。 | 保留命令、运行与构建结果、已知限制和可清理的本地证据路径。 |

## 专家评审与完成状态

独立评审按十项等权评分，每项 0–10 分，总分为十项算术平均乘以 10。检查契约复用、Windows 可行性、页面隔离、扩展可执行信任、应用隔离、兼容、打包发布、生命周期、测试可复现性、维护成本。以 0 代表缺失，5 代表已有方向但存在关键缺口，8 代表设计与主要证据可核对，10 代表本评审层级的合同、失败行为及验收完整。记录逐项原始分、理由、缺陷修复和独立复评结果，注明实际专家或自动化独立评审代理。

未经授权的可执行内容可加载、页面可越过桥权限、应用间串用扩展、现有平台行为回归，均为硬失败。缺 Windows 用户会话时可完成源码、离线回归和可取得的构建/打包验证，W01、W03 的真实 Explorer 启动与 W07 视觉证据仍标为待验。独立审查通过后再记录达到 95 分，实机状态单独写。

## 待评审设计

### Windows 可信窗口

复用 `ui.createTrustedWindow()`、现有固定字节传输、窗口 handle 及 NDJSON 的 session/window 路由。首版支持有系统标题栏的普通窗口及 `OpenDeskApp.postMessage/onMessage`。拒绝仅 macOS 支持的无边框、宽度调整、圆角、焦点与菜单扩展。普通 WebSurface 仍使用现有的禁脚本配置和固定桥。Windows 在协议 hello 用可选 `capabilities.trustedWindow` 宣告实现且可找到 WebView2 Runtime，附原因诊断。旧 host 仍可服务普通窗口。Windows 创建前启动宿主并等待真实 hello，公开异步能力探测主动获取协商状态，同步查询读取快照。共享 UI 主机和 Job 生命周期沿用现有设计。

Windows TrustedWebSurface 使用随机独立 HTTPS `.invalid` 源、每窗独立临时配置、仅一次完整 URL 导航。以 WebView2 请求拦截提供已经验证的文档字节与响应头 CSP，覆盖所有请求来源，拒绝其余请求。拦截先于导航注册，拦截器失效则不加载页面。CSP 禁连接、frame、worker、form、object、eval、外部脚本和资源，也阻止预连接及 DNS 预取。禁用主机对象、下载、弹窗、权限、DevTools 和外部协议。仅顶层、确切 URL、当前 surface 的随机 nonce 且已完成桥握手的消息可进入 Runtime。两侧校验 64 KiB UTF-8 JSON、深度 32、4096 个值及有限数字。Go 额外核对目标确为可信窗口。最大发送帧覆盖 8 MiB HTML 的 JSON 转义。关闭时释放 WebView、profile 和原有 session 路由。WebView2 实现依据 Microsoft Learn WebView2 Security best practices 与 WebResourceRequested 三参数重载。

### App 私有可执行内容

严格 schema v1 增加可选 `nativeExtensions` 数组，首版每项包含 `id`、精确 `version`、`target: "windows-amd64"`、`manifestSha256`、`executableSha256`。只检查 `<appRoot>/native-extensions/<id>/extension.json` 指向的同包 PE x64 exe。V1 manifest/protocol/namespace/method 规则、固定路由、每次调用重验和证据继续由 Native Extension owner 处理。拒绝同包 DLL、路径注入、链接和重解析点。这个保留目录只接受精确声明的 bundle 和 manifest/可执行文件，拒绝未声明文件。PE 校验、版本、两份摘要、大小上限及保留 namespace 分别在执行前校验。普通 Script Mode 忽略此来源。只在已授权 App 根 execution 的 registry 合并，拒绝与 Runtime 级扩展重复的大小写折叠 ID 或 namespace。旧 App 无声明时走原 Runtime 发现路线。辅助 execution 不继承私有 registry。

显式 `-app` 要求新的 `-allow-app-native-extensions`；无参数 `opendesk-desktop.exe` 启动同目录 `app-mode` 时，Windows 原生授权对话框列出规范化路径、App ID/版本、扩展 ID/版本与摘要，默认拒绝，每进程有效。现有 App JS 执行模型、菜单安装授权和构建成功均不能替代此授权。启动前用同一注册表快照绑定被批准的内容。调用时重新验证并复制核对已批准字节到私密的独立目录，以仅包含单个可执行文件的工作目录启动。使用现有 Windows Job Object 的原子分配技术实现 one-shot 进程清理，正常、出错、取消、父进程异常退出都释放 Job。该授权允许用户账户下的原生代码能力，仅定义路由和同包内容完整性。发布者真实性依赖渠道签名与整个发行归档的认证，App Builder provenance、文件哈希及单一 Runtime exe 的签名不授予执行许可。

### 分发与验收

维护者 distribution 与已安装 Windows Builder 都通过 App Mode staging，验证生成的确切文件。macOS Builder、菜单 ZIP 安装和已有菜单条目启动均拒绝私有扩展声明。保留现有模板的 Runtime 级扩展政策并检查私有扩展冲突。MSI/MSIX 维持现有产品范围。两种 Demo 都复用 go-basic 并记录 PE 和 manifest 摘要。可信窗口模式还记录 HTML 摘要，使用 WebView2，在带系统标题栏的表单中测试标签、键盘提交和结果回显。随包扩展验收记录版本、摘要、进程、回包、拒绝路径、搬移后调用和 Explorer 启动，窗口集成验收另留截图。自动化覆盖源与 staging、旧宿主、负例与清理。macOS 上运行本机回归并交叉构建目标，实机项按 W01–W08 逐项记录。

## 独立初评与设计修订

首次独立自动化设计评审为 **61/100**。评审按 W01–W08 对照原实现。原始分和处置如下。

| 项目 | 原始分 | 问题和修订 |
| --- | ---: | --- |
| 契约复用 | 8 | 异步能力探测主动协商 Windows hello，同步查询读取快照。协议扩展保持可选，使用既有窗口、事件和 V1 扩展 API。Windows 入帧上限包含 8 MiB 文档的最坏 JSON 转义。 |
| Windows 可行性 | 6 | 固定 WebView2 SDK 1.0.2903.40，检测至少 Runtime 131.0.2903.40。宿主再实际安装所需 COM 拦截并验证 InPrivate、初始导航和握手。已发现 Runtime 与页面成功加载分别判断。 |
| 页面隔离 | 5 | 独立 WebView2 控制器、严格响应头及请求拦截、确切顶层 URL 与窗口 nonce。离开固定 URL、进程失效、关闭或消息限流会禁用桥。页面资源与导航按此约束，系统和浏览器维护流量须独立观测。 |
| 扩展可执行信任 | 5 | 授权绑定已加载入口、规范化包路径和确定的 registry 快照。Windows 从拒绝重解析的源文件句柄复制并重验，使用受限本地目录和禁止写入、删除的启动文件句柄。仅传系统目录环境及 stdio，拒绝任何命名数据流，限制 DLL 搜索与映像载入策略。授权范围为私有扩展绑定。 |
| 应用隔离 | 5 | 私有实例键由包 ID、大小写规范化的包根、规范化 manifest 与入口字节计算。仅当前根 execution 获得快照。同 ID 更改或移动后重新授权，无声明 App 保留原实例键。 |
| 兼容 | 7 | 新字段要求 Runtime 2.17.0 或以上。旧 Runtime 按既有严格解析拒绝新字段，旧 Windows host 保留普通窗口。无扩展 App 保持现有流程，包内 native-extensions 目录保留给显式依赖。 |
| 打包发布 | 6 | 两条 Windows 构建路径共享目标 staging 和校验。Windows Builder 校验模板声明和拷贝后 Runtime 根冲突。发布时签最终 PE、更新 pins、认证完整归档。Preflight 记录扩展 PE 签名，归档认证单独验收。菜单 ZIP 无此执行入口。 |
| 生命周期 | 6 | 可信窗口失效撤销能力并关闭 surface。私有调用在单进程 Job 内启动，限制后代、管道和收尾耗时，父进程异常退出依赖 Job 回收进程。被强制结束时受保护磁盘快照及浏览器临时配置可能遗留。 |
| 测试可复现性 | 6 | Demo 生成纯 Go PE、manifest 和 HTML pins。验证命令和用例分开记录普通启动、两种 staging、真实 Explorer、键盘、进程寿命及拒绝。 |
| 维护成本 | 7 | Package owner 定义声明和结构停点。Runtime 负责启动来源、确认和作用域，本地扩展 owner 管理启动码，Windows UI host 管理页面授权与回收。 |

参考依据为 Microsoft Learn 的 WebView2 Security best practices、CoreWebView2.AddWebResourceRequestedFilter 三参数重载、WebMessageReceived 及 Source、ProcessFailed、CreateProcess/STARTUPINFOEX 进程属性、Job Objects 与 Windows 文件流文档。浏览器背景流量及目标 Windows 实况以独立取证为准。

## 独立复评与交付审查

第二位独立自动化代理评分 **83/100**。十项原始分依次为 **9、8、8、9、8、8、7、8、9、9**。扣分项包括探测与初始化的区别、最低和当前 WebView2 矩阵、页级出站证据、目录大小写别名、无声明包的兼容、两条 staging 路径的一致性、来源标记的停点与强制退出恢复。

交付审查另由独立自动化代理完成。指出私有扩展复查在方法时限之外、文件选择器的页面事件拦截无法覆盖闭合 shadow DOM、无 Console 入口无法显示部分 Manifest 错误、Windows 原生测试缺少 CI 入口。随后将 App 根绑定卷与文件 ID，并在调用前重验；恢复无声明旧包行为；用共享 staging 校验两种构建的 Runtime 扩展冲突；提供早期来源标记拒绝和原样命令；将复查加入方法截止时间并限制固定本地卷；在 Chromium 端启用固定文件选择器拦截；保留扩展诊断字段并补充 Windows CI。资格状态继续以独立复核和目标机证据为准。

### 目标机判定与恢复

- 可信窗口测最低支持版本及待发布的 Evergreen。旧宿主、无可用 WebView2、受管 executable/profile/arguments/channel 覆盖，以及创建时 COM 安装失败分别记录。对后一组保留诊断、零页面桥事件及零扩展子进程的独立跟踪。
- 页级外联使用专用离线 Windows 会话。以本机受控 HTTP 端点和进程网络事件记录普通启动与探测的差值。负例须记录 connect、外部脚本、相邻资源、导航、iframe、popup 与文件选择器的阻断及消息数。WebView2 或 OS 自发流量单独分类，不以页面桥结果推断系统零外联。窗口 URL 变更、桥初始化失败或主动关闭时不得出现后续扩展调用。
- 同 ID 的多个目录以真实目录身份区分，包括 Windows 大小写敏感目录。受限固定本地卷失败时报告路径错误。旧包保持行为，未声明扩展不会被发现，显式请求私有授权却无声明时在入口前拒绝。
- 强制退出使用进程跟踪和磁盘记录分别验收。进程/Job 退出后，下次启动须分配新 profile 与快照，旧文件不会进入新实例。自动清理范围为当前实例正常收尾。验收机只清理已经确认归属且无对应进程的残留文件。
- 认证顺序为签最终 PE、据此生成 pins、打包、独立认证完整归档、在 Windows 验证发布者和归档、提取后运行 release preflight、Explorer 授权。标记拒绝或发行策略拒绝保持待验，直到发布方满足其渠道的签名与来源要求。

第三位独立自动化代理复评 **84/100**。原始分为 **9、8、8、9、9、8、8、8、8、9**。目录身份的修订得到确认。扣分集中在 Windows 真实 WebView2 与兼容矩阵、完整归档与两条 Windows CI、同步 I/O、初始化晚到结果与 GUI 错误。在此轮意见后补齐版本传递、所有 Windows portable 启动错误的原生提示、晚到环境清理、受限的校验 worker、闭合 shadow DOM 文件选择器验收和乱序测试说明。详见 [资格记录](../quality/windows-script-app-native-capabilities-20261207.md)。

第四位独立自动化代理复评 **87/100**。分项为 **9、9、9、9、10、8、8、8、8、9**。独立复算七份产物摘要一致。此轮指出缺失 portable 清单的启动回退、快照准备的同步 I/O、可运行的出站和文件选择器验收、以及签名后重新核验 provenance 的问题。已补齐启动判定、快照准备 deadline、实窗等待和本地端点对照步骤，并让源码分发可在生成最终摘要前签名。

第五轮独立自动化复评 **90/100**。分项为 **9、9、9、9、10、9、9、8、9、9**。未发现已证实的硬失败，四项硬门槛均需 Windows 运行证据。复核后增加缺清单三条入口的回归，Builder 发布预检复算包内文件与聚合摘要，磁盘清理统一持有有界 worker 槽位。此后尚需 Windows 上的停滞注入、原生确认、文件选择器、出站和 Explorer 等目标验收，以及发布方签名和归档认证。未达到 95/100。
