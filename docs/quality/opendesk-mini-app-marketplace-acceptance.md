# 小应用市场本地验收

## 2.3.2 安装窗口复验

macOS 签名演示包保留三步安装窗口。通过独立 Chrome 测试档案从网页选中「演示便签」，同一 OpenDesk 进程直接显示第 2 步。实窗显示名称、版本、来源与一行权限说明。确认前安装登记未变；点击「安装小应用」后出现第 3 步、菜单路径及对应的 1.0.0 登记，演示便签尚未启动。[核对窗口](../../.runtime/tests/marketplace/mini-app-ffCO3e/browser-review.png) · [安装结果](../../.runtime/tests/marketplace/mini-app-ffCO3e/browser-result.png) · [协议与安装日志](../../.runtime/tests/marketplace/mini-app-ffCO3e/receiver.log)

替换窗口显示 1.0.0 和 2.0.0 以及保留数据的说明。展开来源详情后内容完整可见，点击「上一步」返回重新核对状态，安装登记校验和一致。相关 Go 回归与 Windows 安装窗口交叉编译通过。Windows 原生窗口本轮未运行。[替换窗口](../../.runtime/tests/marketplace/mini-app-ffCO3e/replacement.png) · [Go 回归](../../.runtime/tests/marketplace/mini-app-Lqu2j2/go-final.log)

## 演示命令与前期验收

从 OpenDesk 仓库根目录运行以下命令，打开输出的 `pageURL`。演示构建使用独立的 macOS 应用身份、协议和安装目录。网页点击「安装」后，在 OpenDesk 核对包内的应用名称、版本和来源，再点击「安装小应用」。若浏览器询问是否打开 OpenDesk，单独记录这次确认；安装后的「打开应用」是独立动作。[安装设计](../architecture/opendesk-mini-app-marketplace.md)

```bash
node tests/prototypes/tools/marketplace-mini-app-demo.mjs
```

本机 Go 位于 PATH 外。实际命令为 `GO_BIN=/Users/shopme/.local/opt/go1.25.13-amd64/bin/go node tests/prototypes/tools/marketplace-mini-app-demo.mjs`。使用独立 Chrome Profile 完成 macOS 协议交接，保持启动终端运行以供应测试 ZIP。冷启动、显式打开、切换、重复确认及原生键盘记录来自签名构建 2.3.1。热启动首装、初次取消、下载及校验失败和初次菜单待刷新记录来自 2.3.0。签名、运行二进制和窗口身份见 [构建输出](../../.runtime/tests/marketplace/mini-app-validation/build-final.log) · [窗口来源核对](../../.runtime/tests/marketplace/mini-app-probe/rebuilt-demo-preflight.json) · [原生接收日志](../../.runtime/tests/marketplace/mini-app-dNkZEG/receiver.log) · [下载请求日志](../../.runtime/tests/marketplace/mini-app-dNkZEG/http-requests.log)。

## 网页

| 用例 | 已观察的结果 |
| --- | --- |
| 安装与恢复 | 页面没有输入字段，点击后提示已请求打开 OpenDesk，显示重试入口。取消浏览器询问后未启动演示 App。注销演示协议后再次点击，网页仍给出请求反馈，安装结果由 OpenDesk 报告。[系统询问](../../.runtime/tests/marketplace/mini-app-validation/04-browser-prompt.png) · [取消记录](../../.runtime/tests/marketplace/mini-app-validation/05-cancel-app-absent.txt) · [处理器检查](../../.runtime/tests/marketplace/mini-app-validation/17-handler-unregistered.json) · [无处理器点击](../../.runtime/tests/marketplace/mini-app-validation/17-no-handler-click.log) |
| 外观与焦点 | 安装链接有可见焦点，长中英文标题在卡片内换行。Chrome 的独立临时 Profile 用于记录浏览器外部协议询问及交接。[浅色](../../.runtime/tests/marketplace/mini-app-validation/01-web-light.png) · [深色](../../.runtime/tests/marketplace/mini-app-validation/02-web-dark.png) |

## 原生窗口与安装记录

| 用例 | 已观察的结果 |
| --- | --- |
| 冷启动首装 | 网页点击和原生确认共两次产品操作。原生核对自动显示名称、版本、HTTPS 来源；填表、复制粘贴和选文件均为零。演示目录写入一个 `1.0.0` 条目。[网页点击](../../.runtime/tests/marketplace/mini-app-validation/18-cold-fresh-click.log) · [原生核对](../../.runtime/tests/marketplace/mini-app-validation/18-final-cold-review.png) · [安装记录](../../.runtime/tests/marketplace/mini-app-validation/19-final-first-install.json) |
| 热启动首装 | 同一演示进程自动核对；确认后安装登记和已展开的系统菜单中均可找到同名小应用。[原生核对](../../.runtime/tests/marketplace/mini-app-validation/07-warm-review.png) · [安装记录](../../.runtime/tests/marketplace/mini-app-validation/10-warm-install-record.json) · [系统菜单](../../.runtime/tests/marketplace/mini-app-validation/10-menu.png) |
| 用户主动打开 | 修复后的夹具在点击「打开应用」前没有进程，点击后启动并显示 `1.0.0` 的真实小应用窗口。早期 ZIP 使用 Custom UI 不支持的 `<h1>`，重新构建的夹具使用 `<strong>`，并已核对安装脚本哈希。[启动证据](../../.runtime/tests/marketplace/mini-app-probe/rebuilt-explicit-open-audit.json) · [实际窗口](../../.runtime/tests/marketplace/mini-app-validation/20-explicit-open.png) |
| 放弃与切换 | 关闭核对窗口可以退出。回退后可重新核对，登记保持原样。切换到另一个应用并快速重复点击时，保留同一个原生窗口并显示新选应用。定向测试覆盖切换后拒绝旧核对页的确认。[关闭后窗口列表](../../.runtime/tests/marketplace/mini-app-validation/08-warm-native-closed.json) · [回退](../../.runtime/tests/marketplace/mini-app-validation/22-back-paused.json) · [切换与重复点击](../../.runtime/tests/marketplace/mini-app-ZU9GZL/switch-dedup-and-back-audit.json) · [定向测试](../../.runtime/tests/marketplace/mini-app-go.OZzoz3/targeted.log) |
| 原生键盘 | Tab 从核对标题移至来源详情按钮。Esc 关闭原生窗口，登记未变。焦点位于「安装小应用」时按 Enter，窗口进入「应用已安装」。重复请求的演示便签仅产生一条安装登记，菜单出现对应入口。[Tab 焦点](../../.runtime/tests/marketplace/mini-app-validation/23-focus-after-tab.json) · [Esc 后窗口列表](../../.runtime/tests/marketplace/mini-app-validation/23-after-escape.json) · [Enter 后的原生窗口](../../.runtime/tests/marketplace/mini-app-validation/24-after-enter.json) · [安装登记](../../.runtime/tests/marketplace/mini-app-validation/24-duplicate-install-records.json) · [系统菜单](../../.runtime/tests/marketplace/mini-app-validation/25-final-menu.json) |
| 同版本与替换 | 同版本提供「管理小应用」。替换核对同时显示 `1.0.0` 和 `2.0.0`，明确确认后同一 App ID 只登记 `2.0.0`。菜单待刷新时显示已安装，仍可打开小应用，并提示重新启动 OpenDesk 刷新菜单。[同版本](../../.runtime/tests/marketplace/mini-app-validation/15-already-installed.png) · [替换核对](../../.runtime/tests/marketplace/mini-app-validation/16-replace-review.png) · [替换记录](../../.runtime/tests/marketplace/mini-app-validation/16-replaced-install-records.json) · [菜单待刷新](../../.runtime/tests/marketplace/mini-app-validation/16-menu-pending.png) |
| 菜单刷新恢复 | 独立 2.3.1 验证中，替换成功后模拟菜单刷新失败。原生结果页显示「重试刷新菜单」，仍可通过「打开应用」打开新版。恢复测试条件后再次点击刷新，原生结果更新为可用菜单路径。[刷新失败](../../.runtime/tests/marketplace/mini-app-refresh-evidence.K02iB1/v2-menu-failed.png) · [新版窗口](../../.runtime/tests/marketplace/mini-app-refresh-evidence.K02iB1/v2-direct-open.png) · [刷新成功](../../.runtime/tests/marketplace/mini-app-refresh-evidence.K02iB1/v2-refreshed.png) |
| 下载与包校验失败 | 404 后点击「重新核对」发起第二次下载。摘要与版本不符时明确提示回市场重新选择。[原生与网络记录](../../.runtime/tests/marketplace/mini-app-probe/cold-install-and-negative-ui-audit.json) |

## 回归与待补证据

Go 测试使用隔离 TLS 客户端覆盖手动 HTTPS 的下载、核对和回退，以及本地 ZIP 同版本手动替换。Flow Marketplace 包测试和 Runtime 版本一致性测试通过。[Go 回归日志](../../.runtime/tests/marketplace/mini-app-go.OZzoz3/final-regression.log)

网页已在 ego 中核对深浅色、可见焦点和 Enter。ego 0.6.4.22 的此次点击没有交给 macOS 协议处理器，原生交接使用独立 Chrome Profile。原生浅色窗口的双语名称、核对和结果布局已通过窗口截图复核。原生深色模式和极长中英文名称、手动 HTTPS 和系统文件选择器、浏览器策略级拒绝唤起及实际 Flow 协议调用仍缺实测记录。
