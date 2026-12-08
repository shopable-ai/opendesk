# 强强 AI 1.5.2 普通文本动作与媒体分支

样本为 Windows x64 主程序，SHA-256 为 `dc014b5ca2b9ecea0e461ee728cc4959fad46709ba5d0fe8f0a086a5a723555e`，安装包 SHA-256 为 `9dcc8ebf7ef44d3e5fc9d0f81fd88f0089a530f6ba261b11d94a5f9b9cd81241`。下文地址均为相对于镜像基址 `0x140000000` 的 RVA。证据来自本地 PE 指令、Nuitka 常量和注册代码，行为验证使用合成 Node 输入。 [样本哈希](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/sample.sha256) · [主反编译档案](static-decompilation.md)

## 自研接入契约

从 [reference/text-actions/index.mjs](reference/text-actions/index.mjs) 导入同步函数 `matchTextActions(message, rules, options = {})`。

| 输入 | 字段及约定 |
| --- | --- |
| `message` | `content` 为字符串，空值按空串处理。`msgType` 为数字，缺省为 `1`，显式传入其他值时返回空数组。提供 `isGroup`、`isPrivate` 和已解码 ID `senderId`、`fromId`、`roomId`、`conversationId`。省略 `isPrivate` 时按 `!isGroup` 读，`isGroup` 缺省视为私聊。根据目标类型提供对应 ID。 |
| `rules` | 按配置顺序传入普通规则数组。`enabled` 为布尔开关，`solitaireEnabled` 为已解码的接龙开关。`targetType` 可为 `all`、`friend`（缺省）、`room` 或 `multi`。`targetId`、`targetIds: string[]`、`roomId` 为目标范围，`memberIds: Set<string>` 为已准备的多目标会话集合。 |
| 规则正文与回复 | `blockWords`、`andKeywords`、`keywords`、`replies`、`privateReplies` 都是可省略的字符串数组。`extractPattern` 为可省略的正则字符串。`delay` 以秒计，`privateDelay` 以毫秒计，传入已解析的数值或十进制数值字符串。可选布尔字段为 `atSender`、`quoteReply`、`concatEnabled`、`useAi`，可选字符串为 `concatLocator`、`imagePath`。已准备的 `voiceConfig` 携带 `enabled` 以及可选的 `digitMode`、`yao`、`fallbackText`，命中时随动作返回。 |
| `options.config` | 可省略。`lengthMin`、`lengthMax` 为非负整数，0 禁用单侧长度限制。`listenSenders`、`excludeSenders` 为会话已解析的成员字符串数组。`shieldWords` 为以斜线或换行分隔的字符串，`escapePairs` 为有序的 `{src, dst}` 字符串对象数组。`extraDelayMin`、`extraDelayMax` 为整数毫秒，`notifyOnly` 为布尔值。`workHours` 内用 `work_hours_enabled`、`work_start_min`、`work_end_min`、`work_weekdays`（周一为 0）。 |
| `options` 测试接缝 | `now: Date` 控制工作时间和模板回调时钟。`choose(pool)` 返回池中的字符串，`delayRandint(min, max)` 返回闭区间内的整数。`search(pattern, content)` 返回 JS 匹配数组或 `null`，`SyntaxError` 按正则拒绝处理。`funcRegistry` 为 Map 或具名自有键的对象，回调接收 `(content, date, groups)`。`why` 为可选数组，用于收集正则或渲染拒绝的 `[rule, reason]`。 |

返回 `[]` 或 `[{rule, message, text, delay, atWxid, quote, ttsReply, notes, hitKeywords, notifyOnly}]`。`rule` 和 `message` 是原输入引用。`text` 是字符串或 `null`，`delay` 为秒。`atWxid` 和 `ttsReply` 为可空字段。`notes` 和 `hitKeywords` 为字符串数组。配置仅通知且规则成功时仍会产生动作，即使没有回复正文。集成层按动作数组是否为空做后续优先级判断，并处理仅通知、延时调度、TTS、发送等分发行为。

## 普通规则与动作证据

| 行为 | 来源与恢复深度 |
| --- | --- |
| 注册与返回基数 | `rules_engine.match` 在 `0x2a115f3` 取址 `0x2a05450`，`0x2a11626` 构造函数。普通动作在 `0x2a0d35e` 构造，`0x2a0d44a–0x2a0d476` 分配长度 1 的列表并写入动作，`0x2a0d489` 跳到清理返回。候选失败从 `0x2a08f5e` 等路径继续遍历。没有全匹配收集路径。 |
| 与首条关键词探针的区别 | `first_keyword_hit` 在 `0x2a11311` 取址 `0x29fe480`。`0x29feff0`、`0x29ff0d0`、`0x29ff11e` 检查启用和正向词列表，`0x29ff50d` 走首条规则返回路径，耗尽经 `0x29ff85e` 返回 None。普通 `match` 调 `_text_matches`（`0x2a0b062`、`0x2a0b09d`），允许无正向词的兜底规则。两者接口和语义各自保留。 |
| 时间、成员、长度及屏蔽 | `0x2a055ae`、`0x2a055f5` 调配置归一化及时间门控，次序随后为发送者门控（`_sender_is_listened` 入口 `0x2a01870`）、转义替换（`0x2a08e7a`）、长度与屏蔽检查（`0x2a08763`、`0x2a0ad12`）。`_passes_length`（`0x29fc4b0`）按 Unicode 码点比较含端点范围。非空监听名单优先于排除名单。 |
| 目标与关键词 | `_target_matches`（`0x2a00540`）在 `0x2a00600` 读取类型，`0x2a00856` 读取 multi 的成员集合。`0x2a015be`、`0x2a0167d`、`0x2a017eb` 分别支撑私聊来源、群房间及群发送者匹配。启用及接龙配置检查见 `0x2a0b24f`、`0x2a0b30a`。沿用既有 `textMatches`（`0x29f7ef0`），先查阻断词，再要求全部必选词，最后查任意可选词。 |
| 正则搜索与拒绝 | `match` 的正则调用与异常处理见 `0x2a0e156`、`0x2a0e5cf–0x2a0e69b`。伪 C 将异常类型解析为 `re.error` 并合流到 `0x2a0e1d0`。无匹配走同一拒绝块，有正向词时可记 `why`，然后检查下一候选。其他搜索异常沿错误出口传播。 [带常量注释的伪 C](../../../.runtime/analysis/qiangqiang-1.5.2-business/rules/continued/match.annotated.c#L2397) |
| 私聊池、基础延时和抖动 | `Rule.pick_reply`（`0x286ddb0`）在 `0x286e0a0` 读取私聊池，在 `0x286e02c` 读取随机选项。`Rule.delay_seconds`（`0x286cd90`）在 `0x286ceda`、`0x286d57f` 读取普通与私聊延时，非空私聊池绑定私聊毫秒延时，非正值归零。私聊来自 `Message.is_private`（`0x2867450`），`0x2867500` 读取群标志。`0x2a077e7`、`0x2a07896`、`0x2a09320` 读取额外延时边界和 `randint`，构造时再以 `1000.0` 换秒相加。 |
| 模板、拼接与输出替换 | `0x2a09880` 跳过缺省模板的提取渲染，`0x2a09967` 调 `apply_extract`（入口 `0x2a02030`，包装器转调点 `0x2a021bf`）。`0x2a09999` 比较 Python None，空串继续，None 拒绝并可查询缺失函数（`0x2a09aa8`）。固定回复保留模板字面量。有正则结果时，`render_template`（`0x17593e0`）依次处理函数、数学和捕获组。普通拼接读取 `0x2a0c25a`、`0x2a0daa3`，输出转义在 `0x2a0d9a9`。 [模板与工作时间证据](../../../.runtime/analysis/qiangqiang-1.5.2-business/rules/template/report.md) |
| 动作字段 | `0x2a0d2b7` 的关键字表明确列出 `rule, message, text, delay, at_wxid, quote, tts_reply, notes, hit_keywords, notify_only`。`0x2a0cd51`、`0x2a0d816`、`0x2a0d89a` 读群标志、提及开关与发送者。`0x2a0d0a6` 读取引用开关，`0x2a0d0e9–0x2a0d1c6` 在非 None 正文上附加已启用的 TTS 配置。`_hit_keywords`（`0x29fcb00`）按必选词再可选词首次出现顺序去重。`use_ai` 和 `image_path` 在此仅产生说明（常量槽 99–102）。 |
| 通知与分发 | `0x2a0d262` 读取配置的 `notify_only`，构造后仍返回动作。Bot 入口 `0x15e3f70` 在 `0x15e465a` 调规则，在 `0x15e7a01` 读取动作的仅通知标志。`_run_actions`（`0x15d4a40`）在 `0x15d740b` 再读该标志，`0x15d7460` 分支进入通知路径。专用 AI 规则填入 `ai_question` 的调用链由集成层处理。 |

[规则与模型反汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/asm/) · [前序 Bot 优先级与分发](../../../.runtime/analysis/qiangqiang-1.5.2-business/caller/priority-report.md)

## 图片、语音和接龙的恢复深度

| 分支 | 门控及动作 | 覆盖与缺口 |
| --- | --- | --- |
| 入站图片与卡片 | `Message.is_image`（`0x2865e80`）检查类型 3 和 `image_xml`（`0x286607a`）。规则入口在 `0x2a075f9` 读图片属性，类型和 OCR 判定共享 `0x2a07683` 的 `ocr_text` 真值。OCR 有文本时走通常的长度、屏蔽、关键词与提取门控，匹配使用已填充的 `content`。无 OCR 时跳过长度及屏蔽，候选必须没有正向词和提取正则（`0x2a094c2–0x2a095dc` 附近）。命中构造通常的 `ReplyAction`。联系人卡片（`0x2866f90`）和应用卡片（`0x2866740`）共享上述匹配路径，见 `0x2a090de`、`0x2a09158`。 | 解码后门控和动作已有前序合成覆盖，文本入口在 `msgType` 边界将它们排除。`Bot._recognize_image`（`0x15cef60`）读 `image_ai_enabled`、`image_ocr_enabled`（`0x15cf228`、`0x15cf6a0`），经 `0x15cfaf0` 的 `_apply_image_text` 进入识别结果回填。识别提供方、媒体读写、出站图片附件及真实回填未做行为验证。 |
| 入站语音与出站 TTS | `Message.is_voice`（`0x28662e0`）检查类型 34 和 `voice_xml`（`0x28664da`）。真值在 `0x2a07760` 跳至 `0x2a08b5c`，按长度 0 建表并返回。出站 TTS 则是通常回复动作的可空配置。`rule_voice.config_of`（`0x29ee4b0`）由 `0x29f4c39` 注册并在 `0x29ee570` 读已准备的 `_tts_reply`。 | 入站普通规则拒绝与出站配置投影已覆盖。原样本的旧语音字段迁移、语音附件、合成限额、超时与失败改发文字属于分发恢复范围。 |
| 接龙 | `Message.is_solitaire`（`0x286b610`）要求应用卡片和 `app_kind == '接龙'`（`0x286b822`）。`match` 在 `0x2a06e20`、`0x2a06e7b` 读取接龙和群标志，在 `0x2a07cbb` 取接龙信息，使用归一化标题检查屏蔽词，再要求 `rule_solitaire.config_of`（`0x29b74c0`）启用及共同的规则门控。专用语义通过 `ReplyAction` 的 `solitaire`、`solitaire_sid` 字段表达。 `0x2a0c425` 格式化接龙条目，`0x2a0c523` 使用普通延时，`0x2a0c770` 的参数表附加专用字段并将提及和 TTS 置空、引用置假，`0x2a0c823` 构造，`0x2a0c90e` 建单元素列表。 | 前序合成参考覆盖 XML/事件回退、标题切分、参与人及 SID、动作参数。Bot 调用去重（入口 `0x15c0710`，调用 `0x15e683d`），出站入口 `0x159cf50` 在 `0x159d6be` 查最新消息，在 `0x159e87e` 取原始内容，`0x159e8be` 查 `join_solitaire`。去重占用的释放、重试、UTF-16 边界和接龙提交协议仍需独立恢复与验证。 |

[媒体模型、接龙解析和动作原始证据](../../../.runtime/analysis/qiangqiang-1.5.2-business/rules/media/) · [Bot 媒体关键函数反汇编](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/asm/)

## 验收与剩余边界

从仓库根目录运行以下命令。

~~~sh
ref=apps/ai-wechat/qiangqiang-ai-1.5.2/reference
node --test "$ref/rules-reference.test.mjs" "$ref/retrieval-reference.test.mjs" \
  "$ref/queue/"*.test.mjs "$ref/queue/caller/"*.test.mjs "$ref/queue/lifecycle/"*.test.mjs \
  "$ref/text-actions/"*.test.mjs
~~~

- 参考档案的 63 项通过，含交接基线的 34 项以及本轮新增目录的 29 项。新增断言覆盖候选顺序、无词兜底、两种正则拒绝、两种回调拒绝、工作时间和目标门控、私聊延时、仅通知、空回复与缺省回复的差异、音频配置和媒体入口拒绝。 [参考回归](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/baseline-and-text-tests.tap)
- 前序 `rules/continued`、`rules/media`、`rules/template` 的 42 项合成测试复跑通过，样本字节复核了 32 个已有机器码引用。 [前序回归](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/prior-rule-tests.tap) · [已有引用复核](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/prior-anchor-verification.txt)
- 从主程序字节另行复核了 59 项注册取址、字段槽、控制流边和列表长度。 [新增复核](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/action-anchor-verification.txt) · [复核脚本](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/verify-action-anchors.py)
- 回读前序归档的函数注册和两份回归日志。前序词法检索的 10 项合成测试在原目录复跑通过。 [前序注册](../../../.runtime/analysis/qiangqiang-1.5.2-archive.nC41Ne/registration.txt) · [前序基线](../../../.runtime/analysis/qiangqiang-1.5.2-archive.nC41Ne/archive-tests.txt) · [词法复跑](../../../.runtime/analysis/qiangqiang-1.5.2-completion/rules/prior-lexical-tests.tap)
- 参考入口采用 JS Unicode RegExp，Python 特有语法可由 `options.search` 适配。模板算术从已验证的有限实数子集移植，Python 任意精度整数、全部数值字面量与格式化边界仍有差异。注入 `now` 同时控制模板时钟是合成测试适配，样本的包装器没有向模板传递该值。
- 文本动作按通常构造器投影。类声明中的默认字段 `voice_path`、`solitaire`、`solitaire_sid`、`ai_question`、`ai_instruction` 没有作为普通构造参数传入。原始配置解包、多目标集合准备、会话配置选择及全局暂停由调用方负责。全局门控外显为 `[]`，诊断数组目前只覆盖正则和模板拒绝。
- 非文本分支已恢复到主要门控和动作构造，媒体验收深度以表格为准。涉及真实渠道、识别提供方或接龙状态更新的行为仍待验收。
