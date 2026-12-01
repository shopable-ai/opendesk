# Voice Input Receiver · OpenDesk 小应用迁移 R1
当前增量：VOICE_BUFFER_R1_SOURCE_TESTED / DESKTOP_NOT_RUN；独立应用 0.2.0。原 R1.1 状态与记录如下，均为历史基线。
状态：R1.1_SOURCE_DELIVERED / DESKTOP_NOT_RUN；2026-12-01。框架审计基线 `5f6eb884931a58d488caa60f5cdf5ae8d81c837f`（master），手机及桌面需求基线 `7c4aae2db89ad7006c7c9d1a55ee80882d33990d`（voice-input/main）。本目录新增正式 App Mode 源码、SQLite 业务层与独立模拟客户端；未在真实 OpenDesk 桌面加载，不声称已打包或完成真机联调。

## R1.1 开发入口（从仓库根目录）
```bash
./dist/opendesk -app ./apps/voice-input-receiver -console-mode script
```
以上命令依据既有 App Mode 合同，尚未在本轮环境实际执行。需要与当前源码匹配的 OpenDesk 2.2.0 构建与 Custom UI host。窗口、独立托盘与单实例声明复用现有宿主。新应用版本 0.1.0，未改变主产品运行时版本，也未自动安装、加入官方菜单或开机启动。

打开后仅本地用户可启用测试设备、绑定受控文稿 30 分钟、暂停、撤权、修改或退出。现有 Webhook 绑定真实动态 loopback URL，不使用旧 8088；配置通过用户主动复制，含本机临时认证，不应记录于日志、仓库、同步剪贴板或截图。默认 LAN 关闭。文稿在用户数据根目录的 voice-receiver.sqlite 内，实际权限、持久落盘与 UI 回显需本机验收。

- [R1.1 实现与验收边界](R1.1-DELIVERY.zh-CN.md)
- [本地 Codex 接续合同](LOCAL-CODEX-R1.1.md)
- [独立模拟器命令](../../tests/voice-input-receiver/README.md)

## 正式产品目录与发布定位
本目录是独立小应用的 canonical source（`apps/voice-input-receiver/`），参照 `apps/ai-assistant/` 的 App Mode 产品组织。G1 技术验证直接在此目录演进，避免再建一套示例实现；可复用公共示例继续放 `examples/`。测试归顶层 `tests/`，公共宿主 API 归对应 Runtime/native owner。未来按 [OpenDesk 小应用安装指南](../../docs/maintenance/opendesk-mini-apps.zh-CN.md) 单独打包、安装与登记菜单；建议独立托盘常驻，关闭窗口隐藏，退出才停止服务。目录归属不等于已打包、已安装、内置启用或生产验收；R1.1 已增加源码；后续真实运行资格由本地 Codex 完成。

## 目标与唯一需求来源
将手机作为独立语音输入设备，将已定稿 Markdown 可靠投递给授权电脑并自动输入明确绑定的编辑目标；用 OpenDesk App Mode 复用常驻/托盘/输入/存储/事件能力，避免第二套通用桌面自动化框架。保留手机 R1.22 交互与 R1.24 ASR，不重新设计手机 UI。
- [历史功能恢复与 MD 需求基线](https://github.com/shopable-ai/voice-input/blob/7c4aae2db89ad7006c7c9d1a55ee80882d33990d/apps/prototype-preview/LEGACY-DESKTOP-RECEIVER-FUNCTIONS.zh-CN.md)：LF01–LF18、LB01–LB10 已存在；原始三个文件 SHA-256 与本轮附件完全一致，不重复提取整份 PRD。
- [桌面端 PRD](https://github.com/shopable-ai/voice-input/blob/7c4aae2db89ad7006c7c9d1a55ee80882d33990d/apps/prototype-preview/DESKTOP-RECEIVER-PRD.zh-CN.md)、[R2 设计](https://github.com/shopable-ai/voice-input/blob/7c4aae2db89ad7006c7c9d1a55ee80882d33990d/apps/prototype-preview/DESKTOP-RECEIVER-R2-DESIGN.zh-CN.md)、[API v1 候选](https://github.com/shopable-ai/voice-input/blob/7c4aae2db89ad7006c7c9d1a55ee80882d33990d/apps/prototype-preview/DESKTOP-RECEIVER-API.zh-CN.md)、[验收矩阵](https://github.com/shopable-ai/voice-input/blob/7c4aae2db89ad7006c7c9d1a55ee80882d33990d/apps/prototype-preview/DESKTOP-RECEIVER-TEST-MATRIX.zh-CN.md) 仍是业务与通信需求来源。
- [宿主差量设计](HOST-CAPABILITY-DESIGN.zh-CN.md) 仅增加 OpenDesk 接入决策、技术缺口、权限、性能和实施门禁；[下一轮执行合同](NEXT-R1.md) 是续作入口。旧 R2 建议 Go receiver-only，不能同时维护两套 receiver；在本轮接入验证通过后另行同步业务仓库的实现归属，尚未修改 voice-input。

## 本轮附件指纹与证据
| 文件 | SHA-256 | 依据 |
|---|---|---|
| main.py | de55356275cae3ae0c0e4a1c16878da8791b5b7fb48c17b051ba2b75c5beab81 | 重建 Flask handler、格式化、全局 lastText |
| TextHelper.py | bbd07478abfd3c816deab634944a46690078a58edc5fcb921ea35166e3aa0877 | 重建按键/剪贴板/删除 |
| config.txt | d62ae53ff98e05e5fb8d4a9d64c801b962135e55c23128ff34be22dbb8fab7b8 | 10 条旧规则：4 搜索、3 应用、3 项目路径 |
| README(1).md | 16d313b9f8e6383e25949b3251fa73c18579856098a04fbb74839a1c6f1e3245 | 恢复说明、旧接口与历史测试叙述 |

恢复记录自述原始 EXE 是 2020 年 Windows x64 PyInstaller/CPython 3.7，SHA-256 78226e86c968ec270e0aad7be136ff5b30bd571eb00d6af8d990a39e5c22f9b9；报告反编译、指令对照和 13 个 Flask 模拟场景。旧 R2 另记录20个隔离断言。二者来源与层级不同，不相加为生产覆盖。本轮仅核对附件源码和哈希、现有文档与远端源码，未取得 EXE、未重做恢复流程、未实际运行 Windows/手机。README 所述备份没有手机网页源码、模板或 ASR；历史手机另有来源在 LF 基线中，不能由这四件文件推导所有 ASR 行为。未上传附件原文及旧个人路径。

## 从代码到功能合同的摘要（历史行为，不是现代安全合同）
| 能力 | 来源 | 追踪/迁移 |
|---|---|---|
| 同 Wi-Fi、显示电脑 IP、监听 8088 | main.py 7–28、118–121 | LF01–03；安全发现/配对，禁止旧全网卡明文服务、启动时外传 IP |
| GET /text/check、GET /text/input、GET / | main.py 20–115 | LF02；新协议健康、接收、结果查询分离 |
| text/origin/action append/replace | main.py 38–40、92–101 | LF04–06；最终快照、顺序、同 ID 去重、条件范围修订 |
| prefix/postfix/wrapper、标点、前后回车 | main.py 42–78、102–108 | LF07–09；手机是格式真相，换行作为文字、不得远程 Enter 提交 |
| doDelete=1 按标点/换行向左选择，其他正数退格 | main.py 53–58；TextHelper.py 38–99 | LF10–11；已确认段条件逆操作，不盲删；历史最多100轮每轮固定20ms |
| 快捷搜索、打开应用/路径 | config.txt 1–10；main.py 80–90 | LF13–14；本地白名单和独立显式意图，默认关闭，不以正文执行 |
| 剪贴板+Ctrl+V | TextHelper.py 12–18 | LF15；优先事务 adapter；真实输入结果与发送键区分 |
| 未调用的 delTextArray、delStrByAll | TextHelper.py 21–30、102–133 | LF16；不列为已证需求，不迁移 .length 等错误 |
| 无鉴权、全局 lastText、无持久化与重复防护 | main.py 14–17、31–110 | LF18/LB01–10；全链路反向回归 |

旧输入先删除、前回车、格式化、匹配命令，再 append/replace，最后后回车。命中命令提前返回 open ok；缺 action 时可返回 done 却未插入；wrapper 覆盖 prefix/postfix，replace 不使用 wrapper；str.replace 非前缀增量；按原始长度退格不含格式；日志包含正文；配置匹配及 lstrip 易误判。不得以 bug 等价为目标。


## Voice Buffer R1（0.2.0）
明确未应用的新收件进入进程内临时缓存，主窗口新增一个「语音缓存 N」按钮；主动点击复制全部，默认保留。托盘菜单可清空。复制不代表已粘贴。1 MiB UTF-8 正文 / 4096 段上限；超限不覆盖旧缓存，原有可靠投递记录保留。撤权清空旧 epoch 缓存、退出清空、隐藏窗口保留；不从 SQLite 重建。外部编辑器仍未资格化。详见 [Voice Buffer R1 合同与验收](VOICE-BUFFER-R1.zh-CN.md)。
