# Cross-App Voice Buffer R2.1 本机验收

任务 OD-CROSS-APP-VOICE-BUFFER-R2.1-GROUPED-LIVE。R2 源码基线 aa94dc0b50c0e98df470ea763f4718567fc46f4a。本轮从远端 master 的 24ceffe8f63f6283ceedfe0786a7e967925e80e2 创建分离工作树，保留并行的 R1.3 修改。

接收器在进程内存中保留明确未写入的合格语音原文。用户点击 macOS 快捷栏底部的麦克风复制全部缓存，再自行粘贴。复制后可再次取用，退出接收器即丢失。竖栏依次显示 OpenDesk 管理入口、原提示词区（含空库占位）、一条原生横线和唯一的麦克风。[产品要求](../codex-prompt-shortcuts/docs/requirements.zh-CN.md#独立语音恢复工具)

## 交付版本

- Runtime 2.6.0。macOS 原子替换允许在相邻按钮间声明原生分隔线，按声明顺序仅返回按钮 ID。支持 80 条提示词、管理入口和麦克风，分隔线使用独立的结构项名额。
- 快捷栏 0.3.1-dev，最低 Runtime 2.6.0。计数变化只更新麦克风。点击等待状态查询时若原绑定失效，取消尚未发出的复制请求。
- 接收器 0.4.1。状态查询检查完整读取授权，只有 metadata.read 时返回 PERMISSION_DENIED。现有 App Automation 继续传递操作状态与回执，接收器直接写系统剪贴板。

## 验收矩阵

路径以本轮分离工作树的 `.runtime/tests/voice-input-receiver/r2.1-live/` 为根。运行证据留在本地。R2 的网页 V8 与 R1.2 的 TextEdit 记录属于历史基线。

| 项目 | 状态 | 本轮证据 |
| --- | --- | --- |
| T1 分组、替换、容量和兼容性 | DONE | 签名构建和版本一致。当前 Runtime 原生定向 7/7，覆盖可见与隐藏替换、窗口身份、中心锚点、旧回调失效、纯按钮往返、82 按钮加分隔线及无效结构。见 `build-divider-fix.log` 和 `current-runtime-toolbar.log`。 |
| T2 原生实窗与数量 | DONE | `badge-{disconnected,0,1,9,99,100}.png` 和 AX 记录。单词条实窗为 60×193 pt，按钮为 42×42 pt，原提示词间距 48 pt，末提示词到麦克风 57 pt，原生横线约 40 pt。计数变化时窗口 ID 保持。 |
| T2 管理器和词库变化 | DONE | 实际打开、关闭管理器。菜单安装副本新增、上移、停用、启用和删除临时词条后，同一窗口仍保留底部麦克风与分隔间距。见 `dynamic-*-bar.ax.json`。源码入口点击正常提示词后，独立 AX 读回正常填写的合成草稿，剪贴板保持。 |
| T2 换窗、位置与满库 | PARTIAL | 真实 Runtime 验证 82 按钮加分隔线，80 条应用词库有 Node 覆盖。实窗证实可见替换及焦点保持。真实支持应用双窗口换窗、拖动偏移和 80 条实窗整栏策略为 NOT_RUN。 |
| T3 双应用真实复制 | DONE | `desktop-matrix.json` 记录合成 Markdown/Unicode 的 1、9、99、100 段与重复投递。真实鼠标点击后用系统剪贴板逐字节读回。100 段 7,900 字节，SHA-256 为 a7d62bb47f73f013cd0bc5a68d4538b2cd7e63ae4ab6eee012d081e26c7a90f2。覆盖剪贴板后重复制，缓存保持。 |
| T3 正式菜单入口和复制权限 | DONE | 通过隔离主产品的「小应用」安装、替换 ZIP，从菜单启动并核对 helper 实际加载路径和载荷。`final-menu-matrix.json` 记录点击已安装麦克风后从系统剪贴板读回原文，接收器保持隐藏，草稿与缓存保持。仅有元数据权限时麦克风禁用，恢复完整授权后仍可复制同一份缓存。 |
| T3 撤权、启动、退出和过期 | DONE | 旧 revision 返回 STALE_BUFFER，保留剪贴板和缓存。首份桌面脚本误判实际撤权返回码，`lifecycle-matrix.json` 补齐 PERMISSION_DENIED、禁用、重新授权、正常退出和新实例归零。接收器先启动、快捷栏先启动均有记录。 |
| T3 绑定隔离和成功写入 | DONE | 真实 TextEdit 非空选区使跨范围投递返回 409 SCOPE_MISMATCH，草稿保持。光标恢复后新投递及重复回执为 APPLIED。独立 AX 比对草稿增量等于投递原文，原缓存仍为 1 段。见 `fixtures/final-scope-rejected.json`、`fixtures/final-applied.json`、`applied-after-status.json`。 |
| T3 UNKNOWN、剪贴板故障与替换超时 | PARTIAL | UNKNOWN、剪贴板写失败和等待期间绑定失效由 Node 覆盖。真实 UNKNOWN、系统剪贴板故障与原生替换回执超时为 NOT_RUN。既有驱动在替换回执超时时可能出现跨层按钮 ID 分叉，现场未触发。 |
| T3 性能 | PARTIAL | 4 个批次的回执完成到 badge 可观察为 0.788–1.427 s，源码入口点击到剪贴板读回 301–372 ms，最终安装副本 319 ms。状态 CLI 10 次，p50 65.40 ms，最大 81.33 ms，含进程包装开销。四次有追踪的 1 秒主进程快照中，接收器 0–0.3%、快捷栏 3.6–12.3%。稳态基线及子进程成本分摊为 NOT_RUN，轮询频率沿用 2 s / 4 s。 |
| 日用安装 | BLOCKED | 已验收同一真实 macOS 桌面会话下的隔离安装。日用 OpenDesk 2.3.5 低于新版快捷栏所需 Runtime，正式本机升级待单独安排。 |
| 手机硬件、LAN 与 Windows | NOT_RUN | 本轮投递使用独立 loopback 客户端。 |
| 原生替换超时后的跨层恢复 | TODO | 属于既有进程驱动的回执恢复机制。本轮没有通过故障注入验证该机制。 |
| 自动化回归 | PARTIAL | 接收器 Node 19/19、快捷栏 R2 定向 5/5、Go customui 和 Runtime 版本测试、API 合同检查通过。更广的快捷栏回归有在同一基线复现的旧填写失败。完整 Custom UI 门禁未通过。 |

原生定向测试复用 `tests/runtime-api/custom-ui.js` 的 case loader，装入 replace、vertical、negative、label、primitives 五个正式 case 文件，在签名 Runtime 执行。ZIP 构建入口从仓库根运行 `/bin/bash scripts/package_prompt_shortcuts_macos.sh --linked-app`。用 OpenDesk 菜单复核实际加载的安装包，并按[本机授权](CROSS-APP-VOICE-BUFFER-R2.zh-CN.md#一次性授权从仓库根macos)核对接收器实例和运行权限。投递、系统剪贴板读回与编辑器校验由独立工具完成。

## 六位独立评审

各角色独立记录评审时看到的设计、源码和实测证据。评审快照横跨修复及补测阶段，以下保留原分。各列为六人算术平均，总均分 85.17。

| 角色 | 设计 | 源码质量 | 已见实测 |
| --- | ---: | ---: | ---: |
| 产品 | 96 | 94 | 98 |
| UI/UX | 95 | 91 | 100 |
| 架构 | 92 | 84 | 70 |
| 安全 | 89 | 74 | 59 |
| 性能 | 88 | 81 | 56 |
| 测试 | 90 | 82 | 94 |
| 平均 | **91.67** | **84.33** | **79.50** |
