# Windows 11 编译与提示词快捷栏验收 · 2026-12-24

**结论**　Windows x64 的主程序和五个独立应用已构建。提示词快捷栏已从本机 ZIP 登记到托盘，三个示例按钮实点通过。保存刷新修复后的最终 Runtime 已验证新增、保存、重启、独立剪贴板读回和加载已安装副本。锁屏后无法在最终 Runtime 上重复鼠标点击，故保留该复验项。

## 入口和版本

- Win11 的工作目录为 `D:\OD-20261224-1840`。当前主程序位于 `OpenDesk\opendesk-desktop.exe`，从系统托盘选择「OpenDesk → 提示词快捷栏」。首次安装见[安装说明](../../apps/codex-prompt-shortcuts/INSTALL.zh-CN.md)。请保留 ZIP 来源文件。
- `Release` 目录有两个 ZIP 和 `SHA256SUMS`。主程序为 2.23.1，快捷栏为 1.2.0-menubar.8，ID 为 `com.opendesk.prompt-shortcuts.dev`。采用便携目录，依赖 WebView2 Evergreen。App Builder 未添加发行签名或 MSI 安装程序。
- 个人词库位于 `%APPDATA%\OpenDesk\codex-prompt-shortcuts\library.json`。Windows 使用手动复制。新增的「本机验收」仅写入测试进程自己的 APPDATA。没有发送消息，也没有将内容粘贴进实际聊天框。
- 源码基于 `9ac48b3d7563fb340802a561aebf37129c745d36` 及现有未提交工作树。原工作区有 81 项变更，本轮未提交。Windows 源码副本缺少 ai-wechat 目录的 wcferry/sdk.dll，本轮六个应用均不依赖该文件。环境为 Windows 11 x64 26200.10251、WebView2 159、桌面会话 1，实点时屏幕为 3360 × 2100、缩放 150%。

## 构建目标与关键条件

| 目标 | 通过条件 | 实测 |
| --- | --- | --- |
| 主程序 | 全仓可编译，CLI、桌面与 UI host 架构正确，完整目录在仓库外、中文带空格路径能启动 | 通过。最终版便携验收还验证了删除测试副本的 UI host 后能明确报错 |
| 应用包 | 六份清单兼容，五个独立应用的构建记录均指向同一 Runtime 二进制 | 通过。AI 助手 0.6.0、提示词 1.2.0-menubar.8、TimeReview 0.4.2、语音接收器 0.13.1、录屏器 0.13.13-dev |
| 录屏器 | 单独区分 Windows 脚本包生成与录制能力 | 原清单依赖两个 macOS 专用程序及其许可证。使用 Windows 暂存目录排除三项 bin/macos 文件后构建，原清单未改。录屏未实测 |
| 文件一致性 | 文件锁排他，持有进程终止后能再次获锁，JSON 替换读写不损坏数据 | 单进程、跨进程竞争和异常退出释放均通过，JSON 测试 38/38 |
| 回归 | 拒绝不兼容的 2.23.0，接受 2.23.1，测试不出现失败 | 提示词 Node 回归 956 通过，4 跳过，0 失败。3 项需要外部 Browser 参照，1 项为可选下载测试。ZIP 离线菜单模拟 6/6 |

Win11 下 `go build ./...`、七个包的 `go test` 和 `go vet` 均返回 0。七个包为 pkg/runtimeversion、pkg/appshell、pkg/visionrun、internal/appcli、internal/linkapp、pkg/customui、pkg/scriptloader。未执行全仓 `go test ./...`，仓库根部旧测试仍引用 clawdesk。另编译 CLI 目录的 opendesk-mcp、opendesk-visual-runner、semantic-maintenance、timereview-core 和 visionrun。以上没有覆盖其他四个应用的端到端功能、外接 HID 硬件或 ARM64。

## 快捷栏使用验收

| 目标 | 关键条件 | 实际观察和证据文件 |
| --- | --- | --- |
| 托盘安装 | 本地应用 → 添加本地入口 → 核对名称、版本、来源 → 安装。安装结束不自动打开 | 通过。preview.png、installed.png、installed.txt |
| 安装内容 | 登记项、进程 -app 路径及包 ID 对得上，安装副本和独立包逐文件等于 ZIP | 20/20 文件在两处均逐项匹配。integrity-release.log、finalM2.txt |
| 单实例 | 从同一托盘项冷启动并二次唤回，保持相同 PID、窗口、执行记录，仅一条栏 | 通过。PID 5432，UI host 3472，HWND 132790，接收 second-instance 事件。coldM.txt、warmM.txt、integrity-release.log |
| 真实按钮 | 置前一个有选区的合成输入框，逐个实点总结、润色、下一步，独立读回全文并核对焦点、原文、选区 | 3/3 逐字匹配。选区 ABCD、草稿与焦点不变，原剪贴板 6 种格式恢复读回一致。copyLive.txt、toolbar.png |
| 管理器 | 栏顶图标打开管理，切换到润色，读回全文，关闭后栏可用 | 通过。manager.png、select3.txt。退出后从托盘重开，词库摘要保持一致。exitM.txt、reopen.txt |
| 保存与重建 | 在独立测试目录新增两行正文，保存后无需重启即可看到第四个按钮，重启后正文与换行保持一致 | 首测保存后出现 DUPLICATE_ID。修复后 revision=1、4 条、正文逐字相等，重启再次核对通过。newSave.txt、persistQA.txt |
| 最终版复制复验 | 在最终宿主再次通过实体按钮复制，覆盖新增多行文本 | **锁屏受阻**。最终版从测试词库读取两行正文，经 Runtime 复制并由独立 WinForms API 读回全文及 LF 通过。该测试使用 SSH 会话 0 内的空剪贴板，未触发桌面按钮。locksmoke4.log、whereQA.txt |

**版本取证边界**　实点时与最终交付用的是同一个快捷栏 ZIP。处理窗口重建后重新编译了 Runtime，虽然两次版本号均为 2.23.1，二进制有差异。最终版主程序 PID 19992，直接从登记目录启动的快捷栏 PID 14916，UI host 9332，HWND 329622，单栏及三个默认控件均可枚举，模式为 APP_TOOLBAR_COPY。最终版的托盘鼠标路径和按钮实点仍需在解锁桌面复验。未执行升级回滚、macOS 原生菜单或三款聊天应用的自动跟随、定向插入及发送测试。

## 修复与复核

修正 Windows 编译的旧模块导入、接口与 ESP32 编码依赖，补齐文件锁、追加截断和 JSON 替换，修正托盘生命周期、菜单文件身份和私有访问控制。Windows UI host 冷启动默认等待由 5 秒增至 20 秒。启动前协商可信窗口能力，并在脚本确认关闭旧工具栏后释放主窗口标识。修复前测试可复现 quit 策略下的重复标识，修复后 hide、quit 两组都通过。桌面压力较大时曾出现一次 20 秒超时，最终发行目录在交互会话复测通过。

[本地证据目录](../../.runtime/tests/win11-20261224-1840/Evidence/)含 release-checks.log、release-go.log、portable-distribution.json、应用清单验证和构建 JSON、安装及按钮记录。Node 测试见上一级的 prompt-final.log 和 check-new.log。[包校验值](../../.runtime/tests/win11-20261224-1840/release/SHA256SUMS)与 Windows Release 目录一致。两个 ZIP 分别含 558 和 20 个文件，已检验压缩完整性。
