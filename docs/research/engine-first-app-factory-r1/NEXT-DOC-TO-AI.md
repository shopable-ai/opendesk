# GOAL：OpenDesk Doc to AI R1 — 本地文档批量转Markdown与可审阅AI资料包
任务ID OD-DOC-TO-AI-R1；建议目录 apps/doc-to-ai/（候选，尚未创建）。
原始目标：让研究者、开发者和知识工作者把合法本地Office/PDF转换为可读可审阅Markdown、文件清单、来源索引和失败报告，供人/AI/脚本使用；不用另建知识库/聊天平台，不默认上传文档。
默认技术候选 MarkItDown v0.1.9，选择最小 format extras（PDF/DOCX/PPTX/XLSX），隔离Python环境；明确文档、插件、URL和云接口禁用，输入仅本地选定文件；默认不处理宏、归档、HTML远程链接、音视频。Docling v2.155.0 与 OpenDataLoader PDF v2.5.24（Java11+）仅用于同样本对照，复杂PDF/表格/扫描件后续独立升级。对照原始CLI/Docling或Filee，证明队列、预览、清单和失败审阅价值。不存在的页级来源不能伪造；无坐标时只提供文档级来源。
本轮关键任务：选择文件/目录，逐份生成UTF-8 Markdown，预览、原件路径、失败分类、可导出清单JSON（相对路径/hash/engine version/状态/输出）、复制/打开结果。扫描PDF/空文本应显示needsOCR或unsupported，不把空文件算成功；复杂表格/多栏标记质量警告。限制解压/嵌套、文件大小、CPU、路径，禁隐式插件、自动模型下载和任意URL；防prompt injection，文档正文是数据。业务接口 doc.inspect、doc.plan、doc.convert、doc.result。UI文件队列+Markdown预览+失败警告，避免增加知识库/RAG/AI聊天。 
独立验收：授权PDF文本、扫描PDF、DOCX标题列表表格、PPTX、XLSX多sheet、Unicode路径、损坏、密码保护、恶意压缩/超大、同名、取消；比对已知关键字段、顺序、表格、UTF8和源SHA256，记录结构准确率与失败，不接受只生成非空Markdown。至少10个真实样本按两种解析方式对照，声明不保真；三架构启动、资源、离线行为分别验收。业务结果中不得伪造原文定位或将解析错误转为AI指令。
仓库 shopable-ai/opendesk，唯一分支 master。任务性质：技术可行性/独立产品最小闭环验证，而非通用Runtime研发。
开始前读取最新master、AGENTS.md、docs/research/engine-first-app-factory-r1.md、本研究目录 ENGINE-CATALOG.md / PRODUCT-OPPORTUNITIES.md / FACTORY-METHOD.md 及本NEXT；核对对应目录和并行提交，不回退、重复研究或覆盖修改。只在 Gate 0–1 证据通过后建立目标apps目录，否则只把阻塞、候选替代与实测要求写入本NEXT；本轮研究没有创建该目录。先在网页端完成正式可交接源码/文档（如果能真实验证），再由本地Codex完成引擎/窗口/双平台验证与修复；网页不可运行时不要假装技术gate通过。若只能静态开发，交付有范围的准备资料并把先行引擎试验交给本地Codex，不能批量建立假Demo。
- 读取现有 build-script-app Skill、相关docs/api/agent/README.md与选中正式API；使用现有App Mode、Custom UI、Command/Execution。禁止新建Runtime、固定服务端口、Electron默认宿主、假Manifest字段、任意shell/CLI参数代理。
- 上游入口只是候选；核对固定tag/资产hash、许可证/依赖/最低OS及 Mac Intel/ARM/Win x64，使用授权非敏感fixture和用户可信独立安装的引擎。无实机/权限记not run。先证实一个真实结果，比较免费竞品/现有原生能力，发现重复则收缩或停止。
- 合同为app私有业务core，UI与本地script共享；AI/MCP只有实际宿主授权和scoped业务语义已验证才接入。不自动联网、不覆盖输入、输出只在授权目录内，冲突fail/rename；路径/资源上限/恶意文件测试。失败、取消、超时及未知副作用必须区分。每个输出要独立核验；只发布已验证结果；不把exit0当成功。 
- 按 FACTORY-METHOD.md Gate 0–4：仅已过阶段可宣称完成；保存可复用fixture与正式文档，日志只入.runtime。若需本地Codex，明确第一条运行命令（以真实文档为准）、目标/fixture/Oracle、测试矩阵及修复范围。实际窗口截图和加载provenance必须与本次修改一致。
- 最终交付唯一NEXT、已完成/未完成、commit SHA和master回读、真实证据、8维产品评分及独立研发验收评分（100算术平均，95是目标，不造分）；不修改其他两个应用、screen-recorder、Runtime或本研究的已完成清单。