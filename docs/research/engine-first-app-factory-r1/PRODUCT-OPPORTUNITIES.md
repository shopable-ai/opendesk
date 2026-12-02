# 产品机会、商业证据与反方审计

## 1. 判断方法
8维100分制等权算术平均：市场付费证据 M、用户痛点频率 U、引擎成熟与可复用 T、跨平台 C、AI/脚本增量 A、许可 L、低研发/维护成本 K、分发/SEO D。高分代表相对有利，不代表预测收入或市场份额。90+必须有强上游/商业间接证据；没有访谈/真实运行/SEO量化/完整许可的方案不发95+认证。本表为一次模型分析的专家角色自评而非独立专家实测；目标不是凑分。市场体量和商业机会不同。工程评分和产品评分也不同。初筛硬闸门（许可/安全/三平台/用户价值/结果验证）有未过项，任何平均分不能覆盖。

|排序|产品|引擎|M|U|T|C|A|L|K|D|平均|建议|
|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
|1|PDF 批处理工作台|qpdf / pdfcpu / PdfCraft|92|91|95|95|86|94|92|82|90.88|P0 技术闸门|
|2|AI 文档转换工作台|MarkItDown / Docling / OpenDataLoader|92|93|90|83|98|94|85|89|90.50|P0 技术闸门|
|3|图片批量交付工作台|ImageMagick / libvips / ExifTool|92|92|94|90|89|86|90|90|90.38|P0 技术闸门|
|4|CSV / Parquet 运营数据清洗|DuckDB / qsv / jq|79|87|94|95|95|95|89|72|88.25|P1 候补|
|5|本地搜索及资料包|ripgrep / fd|78|85|94|95|86|95|89|65|85.88|P1|
|6|媒体批量交付|FFmpeg / MediaInfo|89|89|96|90|88|65|77|88|85.25|P1|
|7|本地字幕转写|whisper.cpp / faster-whisper|87|88|91|80|90|86|74|84|85.00|P1；与Voice Input边界|
|8|模板化报告生成|Typst / Pandoc|77|83|90|93|91|83|79|69|83.13|P2|
|9|PDF扫描件可搜索化|OCRmyPDF / Tesseract / PaddleOCR|85|85|89|78|86|72|69|88|81.50|P1；与PDF/文档模块边界|
|10|授权文件备份与迁移|rclone / restic / Syncthing|80|85|92|92|81|88|58|72|81.00|P2；数据风险|
|11|营销视频模板|HyperFrames|86|83|78|76|94|90|60|80|80.88|P2；高负担|
|12|元数据整理/去隐私|ExifTool|74|79|92|88|83|72|82|75|80.63|并入图片P0|
|13|重复文件审阅|Czkawka|83|79|85|70|80|90|73|82|80.25|P2；Intel与误删|
|14|图表/流程图导出|Mermaid CLI / Typst|70|76|87|82|88|91|76|72|80.25|P2；现有工具竞争|
|15|桌面/网页测试证据工具|Playwright / Robot / agent-desktop|77|82|90|77|93|92|61|62|79.25|P2；现有能力重叠|
|16|本地旁白和有声资料|sherpa-onnx / Piper|82|79|86|78|89|65|66|78|77.88|P2；声音/模型许可|
|17|本地模型管理器|llama.cpp / Ollama|78|78|88|72|91|80|57|59|75.38|观察；不造新聊天壳|
|18|通用全格式转换|Filee对照|82|82|85|72|76|80|58|67|75.25|不立项；高度同质化|
|19|授权文件下载管理|aria2|72|76|72|78|65|62|65|70|70.00|暂缓；维护/竞争|

前三（按等权分排序）是 PDF、图片、AI文档这组，均仅进入技术与市场验证。DuckDB数据清洗是紧邻候补，优先级若真实客户付费证据胜出可上调。跨平台高分只表示发行资产/文档支持，不表示OpenDesk的UI已实测。不同细分市场缺可靠用户数据，排序为假设。

## 2. 用户规模与真实商业证据
数据取自2026-12-02访问的供应方网站/发布档案，网站缓存和定价地区可能不同；供应方自报并非第三方审计。用户规模/MAU、安装、累计文件处理、PyPI下载、Stars不可混用。

|领域|已观察的竞品商业证据|能支持/不能支持|
|---|---|---|
|PDF操作|[Smallpdf pricing](https://smallpdf.com/pricing) 自报自2013年以来1.7 billion people使用/信任；[iLovePDF press](https://www.ilovepdf.com/press) 自报累计处理超过5亿文件、百万级社区（未标统计时点）；[iLovePDF](https://www.ilovepdf.com/pricing) Premium 年付60 USD；[PDFsam Enhanced](https://pdfsam.org/download-pdfsam-enhanced/) Standard 69 USD/年、Pro 89、OCR Advanced 129|PDF用户覆盖广、已有免费+专业收费，非桌面MAU、非新产品可得市场|
|OCR|[ABBYY FineReader](https://pdf.abbyy.com/pricing/) Standard 99 USD/年、Corporate 165、Mac 69；Corporate自动处理限5000页/月（指定版本/计划）|企业文档处理有付费档位；真实转化率、付费人数未知|
|图片|[XnConvert](https://www.xnview.com/en/xnconvert/) 私人/教育免费，单商业许可15 EUR；[TinyPNG](https://tinypng.com/compress) Pro 39 USD/年，Ultra149 USD/年|批量、自动化和商业使用可作为收费功能；实际活跃与收入未知|
|文档转换|[MarkItDown](https://github.com/microsoft/markitdown)、[Docling](https://github.com/docling-project/docling)；[第三方2026-12-01包下载统计](https://sobalabs.ai/blog/most-used-ai-document-parsers/) 引述 PyPIStats 过去一月 MarkItDown约2262万下载、Docling约433万；未独立重放该API|开发工具采用的代理指标，自动CI/重复下载混入，不能算用户数；免费引擎/已有GUI压价；付费须验证|
|音视频|[Shutter Encoder](https://www.shutterencoder.com/) 自报累计下载逾408.7万，明确基于FFmpeg；[HandBrake](https://handbrake.fr/) 免费|成熟转换需求，直接转换GUI免费竞争；商业付费需单独证明|
|ASR|[MacWhisper](https://www.macwhisper.com/) Pro 64 EUR一次性，含CLI/批量/自动化等功能，亦有免费版本；[支持文档](https://docs.macwhisper.com/article/40-macwhisper-whisper-transcription-difference) 云服务可另订阅|本地ASR专业工作流有定价，MAU/实际销量未知；AI+CLI本身不是独特功能|
|TTS|[ElevenLabs](https://elevenlabs.io/pricing) Starter常规6 USD/月、Creator 22，配额/商用条件需核；观察到促销已至12月1日，不采用促销价|专业旁白有按量/订阅模式，不说明本地产品市场份额|
|文件搜索/去重|[Everything](https://www.voidtools.com/support/everything/installing_everything/) Windows便携；[FAQ](https://mail.voidtools.com/en-uk/faq/) 免费；[MacPaw](https://macpaw.com/store) Gemini 2 年订阅展示1.95 USD/月|免费索引竞争；去重审核可能有付费，但用户数未知|
|同步/备份|GoodSync、FreeFileSync、Syncthing、restic；本轮未核GoodSync等实时定价/下载|高后果场景，备份恢复证据比UI优先；付款数据不足|
|数据|[Modern CSV](https://www.moderncsv.com/buy/) Personal 39 USD一次性，Business 59 USD起/席（页面显示批量价格）；[DuckDB CLI](https://duckdb.org/docs/2.0/clients/cli/overview) 免费开源|专业CSV工具存在付费产品；大文件、可复现处理需用户验证|
|自动化/测试|[现有商业/生态研究](../desktop-automation/2026-11-30-ecosystem-evolution-r1.md) 与现有OpenDesk能力；Playwright、BrowserStack、UiPath为对照，未复核外部价格|不另造测试Runtime；用户规模、实际获客成本待核|
|模板视频|[HyperFrames CLI](https://github.com/heygen-com/hyperframes)；[HeyGen商业方市场比较](https://www.heygen.com/en-in/blog/ai-video-generator-pricing) 2026-11-19列自身Creator 29 USD/月，生成式服务与本地模板非同一产品|商业模式参考，不套用云生成视频收入；MAU未知|
|模板排版/图表|[Typst](https://typst.app/pricing/) Pro 7.99 USD/月，自报3500+大学/实验室及1000+企业有成员使用；[Mermaid](https://mermaid.ai/pricing) Plus 10 USD/人/月年付|机构覆盖不等于付费席位；可售模板、协作与自动化，不必做通用编辑器|
|本地模型|[LM Studio官方公告](https://lmstudio.ai/blog/free-for-work) 2025-07-08起允许免费工作使用，企业控制另收费|基础模型UI免费竞争激烈；不另立项|
|元数据|ExifTool、Adobe Bridge；未核用户规模/定价|图片业务附属价值，单独获客弱|
|下载|[IDM](https://secure.internetdownloadmanager.com/buy_idm2.html) USD页面一年11.95、终身24.95，页面较旧且地区价波动；近期GBP页另见 https://secure.internetdownloadmanager.com/buy_idm.html|有付费，但引擎维护与竞争、授权边界使其暂缓|
|多格式|[Filee](https://github.com/KnifeLemon/Filee) MIT，独立CLI、Mac preview、Windows；[引擎表](https://github.com/KnifeLemon/Filee/blob/main/docs/ENGINES.md)|高热度是竞争信号，非可得用户；不要开发全格式替代品|

**用户规模**：PDF、图片、媒体转换属于广覆盖使用场景，PDF的供应方规模信号最强；但缺同口径MAU/下载，因此不能断言用户总量排行。**付费/AI增量**：文档/OCR、数据批处理、专业字幕/媒体和垂直B2B模板可能价值更高。**自然流量**：PDF/image/video任务词明确，但竞争强、免费网页多；AI文档词规模待测但专业意图清晰。

## 3. 逐类机会假设与获取渠道
以下频率、差异化、关键词和成本是待实证的方向，不是搜索量或客单价事实；关键词包含英文、中文和日文，后续分别验证意图。

|产品/谁需要及频率假设|可验证结果与AI差异|SEO/自然获客词示例|成本与主要反证|
|---|---|---|---|
|PDF批处理；行政/财务/学校/合同助理每周|可复用合并/拆分/重排计划，页数与顺序核验，隐私本地|merge pdf offline, split pdf batch, PDF 合并, PDF 結合|低；Preview、iLovePDF和PDFsam已能做基础功能；差异必须是批量审阅与复用|
|图片批处理；电商、设计、运营每周/每日|按平台规格一键生成图片包、结果尺寸/透明/体积校验、预设复用|bulk resize images, batch image converter, WebP変換, 商品图片压缩|低中；XnConvert/Filee/TinyPNG强；质量、色彩、HEIC等编解码分发风险|
|AI文档转换；研究、开发、知识管理每天/每周|批量把文件变为Markdown、索引清单和失败标记，原文定位可作为升级|pdf to markdown offline, docx to markdown, documents for RAG, PDF Markdown変換|中；免费MarkItDown本身足够，复杂表格/OCR和隐私最难；需要证明审阅/批量收益|
|CSV数据；电商、分析、财务每日/周|数据预览、字段类型、过滤/去重/连接/差异报告、审计日志|large csv editor, parquet to csv, CSV 去重, CSV 結合|低中；Excel/PowerQuery及免费CLI；AI任意SQL高风险|
|媒体批量；创作者/运营每周|平台预设、目标规格、ffprobe验证、任务队列|compress mp4 offline, batch convert video, video compressor|中高；编解码/专利、免费转换器、耗时和存储|
|字幕转写；记者/教师/创作者每周|本地SRT/VTT+原音对齐、批量、可校订|offline transcription, generate srt, 文字起こし|中高；模型资源，MacWhisper、已有Voice Input；不重做实时听写|
|搜索；研发/知识工作者每日|限定目录搜索、匹配位置、文件清单供AI引用|search text in files, local markdown search|低中；Everything/Raycast/rg免费；不做无证据的全盘索引|
|OCR；档案/财务每日或批次|可搜索PDF、副本保留、识别率和页数对照|searchable pdf, OCR PDF offline, 扫描PDF文字识别|中高；复杂文档、许可证和语言；延迟到PDF/文档基础稳定|
|模板报告；小团队/开发每周|数据到可重复PDF模板，字段验证|generate pdf report from csv, invoice template|中；Word/Typst，模板支持持续成本；不直接生成财务决策|
|去重；摄影/IT按月|先生成重复组、hash、恢复预览；默认不删除|duplicate file finder, 重複ファイル|中；误删与符号链接；Intel包缺失|
|模板视频；电商/市场每周|商品素材到固定比例视频，截图/时长验证|product demo video maker, HTML to MP4|高；浏览器渲染/素材授权，HeyGen/Canva；不做全编辑器|
|备份迁移；IT/小企业定期|只读plan、copy、verify、restore drill|cloud migration, file backup verification|高；丢数据不可接受，凭证与长期任务复杂|
|TTS；内容创作者每周|授权文本与声音、旁白分段、字幕配套|offline text to speech, batch voiceover|中高；声音授权和模型；不做未授权克隆|
|测试；QA/开发持续|同一真实任务的证据、报告、回归|desktop automation test, UI test report|高；现有Runtime重叠，先做替代对照|
|图表；开发/产品偶发|批量图表导出、文档引用|mermaid to png, diagram to svg|中；免费编辑器强，浏览器负担；适合作能力|
|元数据；摄影/电商批次|去GPS、保留版权/色彩、结果审阅|remove exif metadata, bulk photo metadata|低中；并入图片，不重复立项|
|本地模型；开发/隐私用户每天|受控业务调用和版本固定，不做模型商店|local AI model offline|高；LM Studio/Ollama免费、硬件和模型成本|
|下载；普通/IT偶发|授权传输、hash核验、恢复|download manager, resume downloads|中高；aria2维护、IDM成熟；不绕过限制|
|全格式转换；普通办公偶发|不另做平台，针对任务专用预设|file converter offline|高；Filee免费且已有CLI，多引擎维护成本|

## 4. 首批产品：可落地且能否决的实验
- PDF：最先用qpdf做合并/拆分/重排和check；样本PDF有嵌套书签、签名、表单、加密、损坏，不能支持的标明。PDFcpu备用，PdfCraft对照。界面仅文件队列、页码/顺序、输出目录、运行与结果。目标独立产品而不是编辑器。
- 图片：ImageMagick先覆盖JPEG/PNG/WebP、尺寸/质量/元数据策略和结果报告；libvips用于大图对照，ExifTool按需。产品面向电商交付规格，而不是500格式菜单。界面左侧文件、右侧预设、底部输出及前后比较。
- AI文档：MarkItDown的最小格式依赖，默认本地 PDF/DOCX/PPTX/XLSX 转 Markdown；扫描件显式unsupported/needsOCR，Docling/OpenDataLoader同样本对照。界面文件夹/文档队列、原文件、Markdown预览、错误和导出。源路径/文档内容不发送外网，不把文档文字当指令。
- 三者MVP均是独立应用+同一业务core，均先做用户已有可信引擎路径，不含自动下载/第二Runtime/云服务。各自执行合同见NEXT文件。首批目标不是功能数量，而是任务可独立核验、安装简单、低内存、复用收益。

## 5. 反方专家审计和获客实验
反方1（产品）：已有免费引擎和GUI，AI接口不是护城河。以实际用户任务步骤/时间/结果一致性比较Filee/XnConvert/PDFsam/CLI；没有改善即停止。
反方2（商业）：供应方累计人次/文件和包下载都不是付费数据；广告CAC、关键词搜索量、留存未知。不要买广告或承诺收入，先同一条件落地页。
反方3（技术）：OpenDesk UI和Command在三个目标架构上的真实运行未确认；强依赖Python/Java/Chromium或多份Runtime会侵蚀体积优势。测整棵进程树、磁盘、输出及退出，不以静态包表过关。
反方4（许可/安全）：许可初筛不能替代具体分发包SBOM；解析器、命令参数、路径、宏、网络、模型均有攻击面。许可不明、无法限制访问、可造成不可恢复副作用即拒绝。
反方5（替代）：若Filee现有CLI已覆盖同任务且体验/维护总成本更好，不立项/改定位；若现有OpenDesk API足够，不增外部依赖。录屏、语音输入与已有项目重复则禁止。

市场验证采用预注册、可调整的实验门槛（不是本轮实际结果）：每应用10名目标用户的真实重复任务；同样本记录手动耗时、失败/纠正、愿付价格；至少6/10独立完成，至少5/10愿重复使用，至少3/10对具体付费方案作正向承诺（不是成交）。不足则调整或停止。每应用先试3个高意图SEO落地页，说明平台和真实功能，不承诺未实现转换；收集Search Console自然曝光/点击、下载启动、激活、7/30天复用、付费意向和真实成交；至少100个合格访问才比较转化，样本不足不出CAC。关键词量需 Keyword Planner/Trends 等按地区、语言、时间获取真实数据；本轮没有量化。CAC=(渠道现金支出+可归属获客人时成本)/新增真实付费客户，LTV以实际毛利和留存测，不造数。试验价假设：PDF免费基础+19–39 USD一次性或团队许可，图片19–39 USD，AI文档29–59 USD或团队价，须通过访谈和成交校正。不要把现有竞品的定价当用户实际愿付。
