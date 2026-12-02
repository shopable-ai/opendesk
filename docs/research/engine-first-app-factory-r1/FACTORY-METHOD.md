# Engine-first 研发方法与公共能力边界
原始目标：利用现有OpenDesk App Mode、Custom UI、JS、Command、Execution、CLI/MCP以及优秀独立引擎，以小成本建设能独立分发的产品。不是新框架。起始 master 877aad3eb8a95d4cec264d6218b94a4e84e3dc27。

## 已有能力与不能假设的能力
- 根AGENTS.md规定原生owner automation/、JS组合polyfills/、正式API在docs/api/；本轮不改这些。
- README、docs/api/command.md：Command.run(command,args,options) 直接执行非shell；支持有界stdout/stderr、exit code、timeout、AbortSignal取消进程组、输出事件。input是一次性UTF-8并关闭；没有流式handle、PTY、IPC、交互stdin或detach。MCP/HTTP/Scheduler默认command禁用；可信宿主显式授权，客户端不可自行授予。读取实际契约，不猜JS Node环境。
- Execution/CLI提供结构化输入、artifact目录、事件；App Mode Shell生命周期、Single Instance、Tray和退出守卫见docs/api/app-shell.md、docs/api/automation-app.md。App Mode与普通Script/MCP Execution不共享handle，不能假装跨进程共享状态；业务core共享代码，跨实例控制若必要需正式契约与证明，不自设固定端口。
- 现有打包Skill workflows/script-app-packaging/skills/build-script-app/SKILL.md；macOS稳定签名身份、Windows portable staging，真实运行和发布资格区分。不擅建 MSI/MSIX、不改主产品。
- 历史研究 docs/research/desktop-automation/2026-11-30-ecosystem-evolution-r1.md 以及 commercialization/README.md、自动化商业化领域地图.md、个人自动化与Creator生态竞品研究.md 已有自动化/电商/Creator研究；本轮只新增独立工具引擎产品方向，不替换已有商业P0或浏览器/自动化修复结论。已核apps七个目录：ai-assistant、codex-prompt-shortcuts、example-explorer、inspector_web、opendesk、screen-recorder、voice-input-receiver。未定位另一个本仓库专用app-factory文件；已有入口就是上级md。录屏最新NEXT原生优先，保留其任务，不以OpenScreen整包为默认。
- 无本地Mac工作区访问、Windows实机测试或引擎运行，本轮只有研究资料和上游证据；没有建立apps新目录。

## 应用私有 vs 公共
|能力|当前Owner/复用|首批处理|何时公共化|
|---|---|---|---|
|UI/窗口/托盘/生命周期|App Mode/Custom UI|直接用|不重复|
|一次性CLI/事件/取消|Command/Execution|直接用，有界日志，逐文件任务|真实缺口才修owner|
|业务规则与结果|app/core + adapter|每个产品拥有类型化schema/校验/错误|不合并无关业务|
|进度/队列|现有事件与应用内队列|阶段进度或真实文件数；不假百分比|至少两个真实应用证明同缺口|
|依赖解析|私有manifest/lock与doctor|固定绝对可执行、版本、SHA256、architecture、license/NOTICE；用户独立安装|2+应用、同一解析/签名机制实测，才提出公共provider|
|长期服务/恢复|现有Command不足；不要伪造|优先有限任务；应用私有checkpoint|至少两个真实需要且共同语义稳定；先验证已有owner、stop/finalize/进程树、session/auth|
|权限|现有宿主授权+业务能力|文件夹scope、只读输入、显式输出、拒绝任意命令/路径|在当前安全owner内改进，不建第二权限系统|
|发布|Script App Packaging|开发态- app、独立staging；签名/版本回退|重用模板，不发布依赖管理器|
|跨App/MCP|既有App Automation或Runtime API|先Script同核；需求验证后开放scope明确的业务接口|不将命令代理作为通用MCP；核对实际注册与认证|

## 建议的业务契约（设计，不是已实现API）
输入: schemaVersion=1、requestId、operation、inputFiles[]（已授权绝对路径或受限引用）、options（白名单）、outputRoot、collisionPolicy=fail/rename；没有shell字符串和任意CLI args。每任务绑定引擎版本、源文件hash、options hash和输出路径；敏感路径/文档正文不上传。
结果: schemaVersion、jobId、status、inputManifest、artifacts[{path,sha256,size,mediaType,verification}]、warnings、errors[{code,message,retryable}]、engineVersion、startedAt/endedAt。状态 QUEUED/RUNNING/VERIFYING/SUCCEEDED/PARTIAL/FAILED/CANCELED；若副作用无法确认保留 OUTCOME_UNKNOWN 不重试。唯一发布条件：通过独立验证、同文件系统临时文件原子rename、不覆盖原件；清理仅当前任务own临时目录。
Human UI、AI Agent、Script共享core；可先实现 plan/execute/result 语义（应用私有函数命名），不是承诺已存在OpenDesk公共方法。大输出写artifact，不把数MB/隐私日志发MCP。用户确认或scope检查先于任何外部调用；取消返回不得声称已完成，不保证编码引擎已finalize；对可恢复批任务以文件为单元checkpoint，重启只重做经核验未成功的项。长期进程必须验证正常stop与强制cancel区别、父子进程、重复请求和恢复原job，不创建固定服务端口。支持局部失败及显式警告，不把 exit0等同业务成功。
错误分类：ENGINE_MISSING/UNSUPPORTED_PLATFORM/INVALID_INPUT/PERMISSION_DENIED/INPUT_CHANGED/OUTPUT_CONFLICT/ENGINE_FAILED/TIMEOUT/CANCELED/VERIFY_FAILED/OUTCOME_UNKNOWN。设计字段先由各app测试，未落地不要写入docs/api。
 
## 最小研发步骤（每个产品单独完成）
1. 从最新master核查既有目录、AGENTS、正式API、用户需求、已有UI和许可；明确真实任务fixture、竞品/原生替代与成本对照。选择一个固定引擎版本，不把GitHub latest当可再现锁。
2. Gate 0：各架构读取发行资产、来源hash/signature、license/SBOM、最低OS和实际可执行；Mac Intel/Apple Silicon/Win x64 分列。优先用户独立安装。不自动安装或下载未授权组件。授权样本上跑无GUI的help/version和一个真实输入输出，失败先定位。没有目标设备记录 not run；没有证据不能称完全技术可行。
3. Gate 1：同样本对照免费CLI/竞品及既有OpenDesk。结果可解析、独立核验、文件hash不变；只有解决额外真实需求才创建apps/<name>，先写PRD、ENGINE-LOCK、contract、fixture/验收、NEXT。原生能力足够时不引入新依赖。
4. Gate 2：业务core+适配器+UI（少而清晰）。网页/仓库阶段可提交正式源码和可审阅原型、自动化fixture和本地测试提示词，不声称真实窗口已加载。按已有build-script-app Skill本地运行验证固定入口、App ID、单实例、UI截图和退出。
5. Gate 3：在真实Mac Intel、ARM、Windows x64 各执行正常、异常、取消/超时、重启恢复；路径Unicode/空格、符号链接、同名、只读、空输入、坏数据、磁盘不足、并发、权限拒绝；源文件不变，独立验证结果。没有某设备则明确not run，不用编译代替实测。大文件/100文件/30min用例测内存、CPU、磁盘、时间（p50/p95，记录次数）、残留进程。开发依赖、下载、安装、共享宿主、增量应用包、模型、缓存、结果单独测。MVP小包目标 app自身ZIP<=1MB（研究目标，不含宿主/引擎/模型）；不得保证外部引擎<20MB，实测和竞争替代再定。
6. Gate 4：正式分发前供应链、许可审查、每平台签名/公证/installer资格、引擎更新/回退与安全测试。先完成Gate 0-3和真实用户试验，才做商业发布。每阶段留正式证据链接、任务状态、下一唯一NEXT；一次性测试日志只入.runtime。

## 公共能力的准入
记录至少2个真实运行应用在相同接口出现相同故障/重复成本，并用复现、目标用户收益和最小方案证明必要性。必要时在原owner修复已有能力：最优先考察有界engine discovery+license/manifest、标准化错误映射和结果artifact；其次按真实用例讨论任务取消/进程正常结束与进度。只有D类两个产品共同需要且现有机制不足，才提议长期进程supervision。先保留应用级JS，不提前建Runtime、公共UI、服务端口或引擎市场。公共化后必须有双平台实际使用、兼容和回归测试、版本迁移及失败回退。若对照未胜出，则保留私有适配或停用，不强制公共化。

## 证据质量评审（单次模型自评）
研究覆盖85、元数据可信92、独立接口/架构88、商业证据75、许可审计78、真实运行证据45、后续执行可操作性93，等权平均 = 79.42857142857143（约79.43）。自评量尺不是独立专家分；未满足95分交付目标。缺失：逐仓90天增长、固定发行版逐架构运行与许可清单、竞品真实活跃/成交、SEO与获客实验、实际宿主兼容。不得将研究分、候选产品分、生产验收分混用。下一轮按缺口有针对性补证；不要重新开展全量研究。