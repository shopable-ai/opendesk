# macOS 小应用安装信任验收

2026-12-08 · Mac96 · Apple Silicon · OpenDesk 2.19.0

## 交互决策

普通使用者确认应用的名称、版本和来源。macOS 安装向导沿用同一张核对页，权限说明为「打开后，小应用会以你的 macOS 账户权限运行。」首装按「信任并安装」，更新或重新安装按「信任并替换」。包 ID、摘要和原生扩展信息可从详情查看。安装结果页的「完成」只结束向导。选择「上一步」或关闭核对流程均不发布候选包。

带私有扩展的受管包将确认绑定到当前安装副本。每次打开前重新核对登记、版本、整包内容和实际入口字节。扩展从按声明校验过的副本启动。运行中按路径读取的资源仍遵守 App Mode 的文件访问语义。授权在替换或移除后结束。旧版登记缺少核对过的基线，需从可信 ZIP 重新安装。独立 Finder 包保持每次新启动确认，开发入口保持显式允许。窗口恢复仅尝试曾成功打开且记录为可恢复的同一安装副本，也须经过打开前核对。

## 独立专家复评

**设计与源码复评 99/100**。用户文案与交互 24/25，安装确认与候选绑定 10/10，授权绑定与完整性 30/30，旧包迁移与启动路径 20/20，普通 App Mode 兼容性 15/15。核对页展开详情的箭头辨识度扣 1 分。评审分覆盖设计、实现与送审时可见的实测证据。后续的现场结果记录在下表。

## 代码和实际加载

版本三处对齐至 2.19.0。共享 master 的本地和 origin/master 均指向 4246c2baa7074293a1377e177891e579e4f5080c。本次保留工作区改动。Mac96 的 /Applications/OpenDesk.app 由本工作区构建，arm64，OpenDesk Local Development 签名。主程序和菜单启动 helper 均保留 SHA-256，最终包通过严格深度签名校验。升级从菜单正常退出后进行，保留两次本地回退副本。证据目录为 [.runtime/tests/macos-native-app-trust](../../.runtime/tests/macos-native-app-trust/)。

## 真实窗口与功能

| 实际入口 | 核对次数及结果 | 证据 |
| --- | --- | --- |
| 真菜单 → 小应用 → 安装小应用 → 首装 4.0.0 | 接受 1 次。安装阶段无脚本入口或扩展启动。返回和重开均验证 | [核对页](../../.runtime/tests/macos-native-app-trust/fresh/review.png) · [详情](../../.runtime/tests/macos-native-app-trust/fresh/review-details.png) · [完成页](../../.runtime/tests/macos-native-app-trust/fresh/installed.png) |
| 真菜单固定项 → 首次打开 → 关闭后再打开 | 两次打开各 0 次授权。每次都收到 Hello NativeProbe，按钮「再次运行」在同一窗口返回第二次成功 | [首次同窗重跑](../../.runtime/tests/macos-native-app-trust/fresh/pinned-first/result-2.png) · [关闭后重开](../../.runtime/tests/macos-native-app-trust/fresh/pinned-reopen/result-1.png) |
| 旧安装 → 打开 → 用原可信 ZIP 替换 | 打开旧安装收到迁移提示，入口和扩展均为 0。回到正常核对页，接受 1 次后写入新登记，替换阶段无执行 | [迁移提示](../../.runtime/tests/macos-native-app-trust/legacy/notice.png) · [替换后登记](../../.runtime/tests/macos-native-app-trust/legacy/reinstall/releases.ndjson) |
| 替换 4.1.0 和 4.2.0 | 4.1.0 改变扩展摘要，4.2.0 加入第二个扩展。每次替换确认 1 次，打开确认 0 次。返回再取消的尝试无登记或执行变化 | [替换取消](../../.runtime/tests/macos-native-app-trust/update/cancel/) · [4.1.0 结果](../../.runtime/tests/macos-native-app-trust/update/open/result-2.png) · [两个扩展的结果](../../.runtime/tests/macos-native-app-trust/added/open/result-2.png) |
| 损坏 ZIP 与安装后内容改变 | 坏 ZIP 无法进入确认。已装包加入未核对的文件后打开被拦截。两次均无入口或扩展启动 | [损坏 ZIP](../../.runtime/tests/macos-native-app-trust/invalid/invalid.png) · [内容变化](../../.runtime/tests/macos-native-app-trust/tamper/notice.png) |
| Finder 双击源码树外的独立 .app | 两次新启动各显示 1 次确认。取消后无脚本或扩展记录，再开并允许后收到 Hello NativeProbe。包 ID 与受管 QA 包相同，目录及入口各自独立 | [Finder 授权窗](../../.runtime/tests/macos-native-app-trust/finder/consent.png) · [结果与回执](../../.runtime/tests/macos-native-app-trust/finder/) |

已逐张核对首装、替换及结果窗。主流程的技术细节默认折叠，说明和按钮完整可见，双扩展结果窗完整显示两行身份。临时登记通过「管理小应用」移除。原 Native Probe 4.2.0 随后完成同版本替换，沿用原应用 ID 与菜单固定位置。 [原 ZIP](../../.runtime/tests/macos-native-probe-visible/release-menu/removed-origins/v3.zip)

## 原 Native Probe 安装复验

复验时系统运行的是 `/Applications/OpenDesk.app` 2.19.0。主程序和小应用启动器的 SHA-256 与最终构建的安装记录一致。原 4.2.0 归档的 ZIP 摘要与上次回执一致，包内六个文件逐一与旧安装副本比对。经系统菜单「小应用 → 安装小应用」点一次「信任并替换」，原登记写入新的版本键和包摘要。之前的运行回执已存入本次证据目录。 [核对实窗](../../.runtime/tests/macos-native-app-trust/installed-native-probe-followup/review.png) · [替换登记](../../.runtime/tests/macos-native-app-trust/installed-native-probe-followup/installed-release.json)

从「管理小应用」直接打开，随后点击同窗的「再次运行」。关闭后从 OpenDesk 一级菜单重新打开，由新的进程加载同一份安装副本。三次运行中，两个私有扩展都返回 `Hello NativeProbe`，实际可执行文件摘要和清单声明一致。复验期间提示词快捷栏 1.0.12 仍由原进程运行。 [首次打开](../../.runtime/tests/macos-native-app-trust/installed-native-probe-followup/result-first.png) · [再次运行](../../.runtime/tests/macos-native-app-trust/installed-native-probe-followup/result-retry.png) · [从菜单重开](../../.runtime/tests/macos-native-app-trust/installed-native-probe-followup/result-reopen.png) · [重开回执](../../.runtime/tests/macos-native-app-trust/installed-native-probe-followup/native-probe-result-reopen.json)

## 回归和待验范围

Go 五包测试与 API 文档检查通过。开发入口显式允许、无允许拒绝、同 ID 隔离和普通 Script Mode 隔离列入 CLI 矩阵，当前 Runtime 25 项与 2.16.0 对照 4 项共 29/29 通过。测试架构审计仍有与前一轮逐项相同的 91 条诊断。Windows amd64 和 Linux amd64 仅交叉编译 Native Extension 测试二进制。 [回归日志](../../.runtime/tests/macos-native-app-trust/cli-matrix.log) · [Go 测试](../../.runtime/tests/macos-native-app-trust/go-final.log)

首轮首装与重复打开来自最初的 2.19.0 构建，替换、拦截、Finder、CLI 和原 Native Probe 安装复验来自包含 Marketplace 同版修复的最终构建。Marketplace 普通同版本结构损坏修复通过测试，尚未从真实 Marketplace 页面复验。重启 OpenDesk 后的窗口自动恢复仍待实窗复验。发行阶段待验 Developer ID、Apple 公证、正式渠道下载的 Gatekeeper、未预装 OpenDesk 的同架构 Mac。
