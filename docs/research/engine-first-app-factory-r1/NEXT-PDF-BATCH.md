# GOAL：OpenDesk PDF Batch R1 — 本地PDF批处理与可复用文档工作流
任务ID OD-PDF-BATCH-R1；建议目录 apps/pdf-batch/（候选，尚未创建）。
原始目标：让办公/行政用户安全地对本地PDF执行合并、拆分、提取和重新排序，AI能通过同一业务core完成重复任务；保护原件、可审阅、可验证、跨平台轻量。
默认技术候选 qpdf v12.4.2；以固定tag验证安装和许可；pdfcpu v0.16.4 / PdfCraft v0.23.1仅对照，不默认同时安装。
本轮关键任务：验证 qpdf --pages/--json/--check，输入页数、顺序、输出可打开；与系统Preview/免费PDFsam同任务对照。MVP支持多文件添加/重排/明确页码范围/输出目录/批量运行/结果列表；页数与顺序可核，坏PDF警告和退出码单独处理。只做合并/拆分/提取，暂不OCR、内容编辑、解密、表单编辑、签名/压缩质量优化。检测加密、签名、复杂表单/书签，无法保证保留即拒绝或明确告知并经确认；签名文件默认拒绝修改。业务入口建议 pdf.inspect、pdf.plan、pdf.execute、pdf.result（产品级设计，不是Runtime API），计划明确输入有序页码和输出路径。界面左文件和页码、右/底部结果操作；不做完整PDF阅读器。
独立验收：样本A/B带可区分每页标记、合并/逆序/非连续页、拆分、页范围越界、空白页、Unicode路径、签名/加密/损坏、重名/只读目录、取消/超时/100份批量、输出渲染/页数/标记，源SHA256不变，重复请求不会重复覆盖。用独立PDF解析或渲染检查，不仅调用qpdf check。三架构分别记录版本/安装/窗口/结果/尺寸。
仓库 shopable-ai/opendesk，唯一分支 master。任务性质：技术可行性/独立产品最小闭环验证，而非通用Runtime研发。
开始前读取最新master、AGENTS.md、docs/research/engine-first-app-factory-r1.md、本研究目录 ENGINE-CATALOG.md / PRODUCT-OPPORTUNITIES.md / FACTORY-METHOD.md 及本NEXT；核对对应目录和并行提交，不回退、重复研究或覆盖修改。只在 Gate 0–1 证据通过后建立目标apps目录，否则只把阻塞、候选替代与实测要求写入本NEXT；本轮研究没有创建该目录。先在网页端完成正式可交接源码/文档（如果能真实验证），再由本地Codex完成引擎/窗口/双平台验证与修复；网页不可运行时不要假装技术gate通过。若只能静态开发，交付有范围的准备资料并把先行引擎试验交给本地Codex，不能批量建立假Demo。
- 读取现有 build-script-app Skill、相关docs/api/agent/README.md与选中正式API；使用现有App Mode、Custom UI、Command/Execution。禁止新建Runtime、固定服务端口、Electron默认宿主、假Manifest字段、任意shell/CLI参数代理。
- 上游入口只是候选；核对固定tag/资产hash、许可证/依赖/最低OS及 Mac Intel/ARM/Win x64，使用授权非敏感fixture和用户可信独立安装的引擎。无实机/权限记not run。先证实一个真实结果，比较免费竞品/现有原生能力，发现重复则收缩或停止。
- 合同为app私有业务core，UI与本地script共享；AI/MCP只有实际宿主授权和scoped业务语义已验证才接入。不自动联网、不覆盖输入、输出只在授权目录内，冲突fail/rename；路径/资源上限/恶意文件测试。失败、取消、超时及未知副作用必须区分。每个输出要独立核验；只发布已验证结果；不把exit0当成功。 
- 按 FACTORY-METHOD.md Gate 0–4：仅已过阶段可宣称完成；保存可复用fixture与正式文档，日志只入.runtime。若需本地Codex，明确第一条运行命令（以真实文档为准）、目标/fixture/Oracle、测试矩阵及修复范围。实际窗口截图和加载provenance必须与本次修改一致。
- 最终交付唯一NEXT、已完成/未完成、commit SHA和master回读、真实证据、8维产品评分及独立研发验收评分（100算术平均，95是目标，不造分）；不修改其他两个应用、screen-recorder、Runtime或本研究的已完成清单。