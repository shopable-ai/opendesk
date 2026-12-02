# GOAL：OpenDesk Image Batch R1 — 电商与创作者的本地图片批量交付
任务ID OD-IMAGE-BATCH-R1；建议目录 apps/image-batch/（候选，尚未创建）。
原始目标：让商家/内容运营选择一组本地图片，按目标平台规格一次性生成尺寸、格式、压缩质量和命名均可核验的输出包，支持AI/脚本复用预设，不需要上传。
默认技术候选 ImageMagick 7.1.2-36；先核对实际构建许可和安全policy；libvips v8.19.0仅做大图/内存对照，ExifTool只在元数据读取/去GPS有真实缺口时考虑。现有OpenDesk Image API适用部分优先复用。对照Filee/XnConvert/TinyPNG同任务，验证实际批量收益。
本轮关键任务：JPEG/PNG/WebP三格式，等比缩放、输出格式/质量、命名和独立输出目录、预设和前后对比；只处理授权本地图像。禁未批准的网络/URL、PDF/SVG coder、delegate、脚本等非MVP格式和危险参数，限制像素、内存、磁盘和时间；处理透明度/EXIF方向/ICC策略，明确默认不保留敏感GPS并避免丢失必要版权信息。业务接口 image.inspect、image.plan、image.execute、image.result，固定参数schema，不将AI原文直接交给CLI。界面左队列、右尺寸/格式/质量预设、底部运行/结果大小，优先复用已有UI。
独立验收：10张含透明、EXIF旋转、ICC、坏图、多尺寸、极大尺寸的许可样本；验证像素尺寸、格式magic、透明、方向、可解码、命名、体积与目标阈值、输出SHA256及源不变；要求体积达标而无法保持质量时明确失败/警告；异常路径/磁盘不足/取消/重复/100张批量不留孤儿进程。用独立解码器或独立检查脚本验证，不用单个magick退出码。三架构实测，不默认HEIC/RAW/生成式修图、批量覆盖源图或模型下载。
仓库 shopable-ai/opendesk，唯一分支 master。任务性质：技术可行性/独立产品最小闭环验证，而非通用Runtime研发。
开始前读取最新master、AGENTS.md、docs/research/engine-first-app-factory-r1.md、本研究目录 ENGINE-CATALOG.md / PRODUCT-OPPORTUNITIES.md / FACTORY-METHOD.md 及本NEXT；核对对应目录和并行提交，不回退、重复研究或覆盖修改。只在 Gate 0–1 证据通过后建立目标apps目录，否则只把阻塞、候选替代与实测要求写入本NEXT；本轮研究没有创建该目录。先在网页端完成正式可交接源码/文档（如果能真实验证），再由本地Codex完成引擎/窗口/双平台验证与修复；网页不可运行时不要假装技术gate通过。若只能静态开发，交付有范围的准备资料并把先行引擎试验交给本地Codex，不能批量建立假Demo。
- 读取现有 build-script-app Skill、相关docs/api/agent/README.md与选中正式API；使用现有App Mode、Custom UI、Command/Execution。禁止新建Runtime、固定服务端口、Electron默认宿主、假Manifest字段、任意shell/CLI参数代理。
- 上游入口只是候选；核对固定tag/资产hash、许可证/依赖/最低OS及 Mac Intel/ARM/Win x64，使用授权非敏感fixture和用户可信独立安装的引擎。无实机/权限记not run。先证实一个真实结果，比较免费竞品/现有原生能力，发现重复则收缩或停止。
- 合同为app私有业务core，UI与本地script共享；AI/MCP只有实际宿主授权和scoped业务语义已验证才接入。不自动联网、不覆盖输入、输出只在授权目录内，冲突fail/rename；路径/资源上限/恶意文件测试。失败、取消、超时及未知副作用必须区分。每个输出要独立核验；只发布已验证结果；不把exit0当成功。 
- 按 FACTORY-METHOD.md Gate 0–4：仅已过阶段可宣称完成；保存可复用fixture与正式文档，日志只入.runtime。若需本地Codex，明确第一条运行命令（以真实文档为准）、目标/fixture/Oracle、测试矩阵及修复范围。实际窗口截图和加载provenance必须与本次修改一致。
- 最终交付唯一NEXT、已完成/未完成、commit SHA和master回读、真实证据、8维产品评分及独立研发验收评分（100算术平均，95是目标，不造分）；不修改其他两个应用、screen-recorder、Runtime或本研究的已完成清单。