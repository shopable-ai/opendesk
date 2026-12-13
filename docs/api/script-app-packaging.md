---
title: Script App Packaging
description: 使用已安装的 OpenDesk Runtime，把 JavaScript 与 opendesk.app.json 组织成 App Mode 应用，并生成可双击启动的桌面产物。
order: 600
---

# Script App Packaging

Script App Packaging 面向 **OpenDesk App 开发者**：你已经安装了可用的 OpenDesk Runtime，希望只编写 JavaScript、资源和 `opendesk.app.json`，把自动化做成一个可以长期运行、带主窗口和 Tray/Menu 的产品应用。

普通 App 开发者不需要 checkout OpenDesk 源码，也不需要 Go、`make build`、`go build` 或修改 Runtime。

最短路径是：

```text
安装 OpenDesk Runtime
→ 创建 my-app/
→ 编写 main.js / 其他 JavaScript 模块
→ 编写 opendesk.app.json
→ opendesk app validate ./my-app
→ opendesk app doctor ./my-app
→ opendesk -app ./my-app
→ opendesk app build ...
→ macOS .app / Windows portable application
```

本文把 **普通 App 开发者路径** 作为默认路径。只有最后的“OpenDesk 源码维护者”一节涉及 OpenDesk 自身源码、`apps/opendesk` 和 release builder。

先用 [App Mode 与 App Shell](app-shell.md) 理解 `-app`、Manifest、App Shell 与脚本的关系；`automation.app`、Tray/Menu action、菜单状态和退出方法的完整 Reference 见 [automation.app API](automation-app.md)。Manifest 的 schema、版本、兼容性、路径安全和错误模型见 [App Package Format](../architecture/app-package-format.md)。使用已安装 Runtime 生成发布产物的详细规则见 [Installed Runtime App Builder](app-builder.md)。

## 1. 两类开发者

### 1.1 普通 App 开发者

普通开发者只把 OpenDesk 当成已安装 Runtime / SDK 使用：

```text
OpenDesk Runtime
    +
my-app/
├── opendesk.app.json
├── main.js
├── modules/*.js or *.mjs
└── assets/*
```

通常只需要理解：

- OpenDesk JavaScript API；
- Custom UI；
- `opendesk.app.json`；
- `automation.app`；
- `opendesk -app <package-dir>`；
- `opendesk app validate / doctor / build`。

不需要理解或修改：

```text
cmd/opendesk/**
pkg/appshell/**
internal/**
apps/opendesk/**
scripts/build_macos_app.sh
scripts/build_windows_distribution.ps1
Go Runtime implementation
OpenDesk official Script Runner / Recorder internals
```

### 1.2 OpenDesk 官方源码维护者

只有维护 OpenDesk 官方桌面产品和 Runtime 的开发者才需要理解：

```text
OpenDesk executable
→ bundled App Mode
→ apps/opendesk/main.js
→ OpenDesk main UI
→ Recorder / Scheduler / Runtime Log / Permissions
→ App Shell
→ macOS / Windows release staging
```

官方产品的 Script Runner / Recorder 页面关系、Tray ownership 和生命周期属于 OpenDesk 产品架构，而不是普通第三方 App 开发者的必修知识。维护者从以下文档进入：

- [OpenDesk Desktop Product Shell](../architecture/opendesk-desktop-product-shell.md)
- [App Mode Desktop Launch Contract](../architecture/app-mode-desktop-launch.md)
- [apps/opendesk/README.md](../../apps/opendesk/README.md)

## 2. Package 目录

普通应用的最小目录建议：

```text
my-app/
├── opendesk.app.json
├── main.js
└── assets/
    ├── tray.ico
    └── tray-template.png
```

业务代码可以继续拆成相对模块；App Mode package 本质仍然是普通 OpenDesk JavaScript，只是增加了应用 identity、主窗口、Tray/Menu 和生命周期契约。

一个 schema v1 Manifest 示例：

```json
{
  "schemaVersion": 1,
  "id": "com.example.my-app",
  "version": "1.0.0",
  "name": "My App",
  "runtime": {
    "minVersion": "0.1.0"
  },
  "entry": "main.js",
  "singleInstance": true,
  "window": {
    "mainId": "main",
    "closeBehavior": "hide"
  },
  "tray": {
    "enabled": true,
    "icons": {
      "windows": "assets/tray.ico",
      "macos": "assets/tray-template.png"
    },
    "tooltip": "My App",
    "primaryAction": "opendesk.open",
    "menuMode": "merge",
    "menu": [
      { "id": "run.menu", "label": "Run", "action": "run" },
      { "type": "separator" },
      { "id": "status", "label": "Status: ready", "enabled": false }
    ]
  }
}
```

`window.mainId` 必须与入口脚本创建的 Custom UI 主窗口 `id` 一致。`id` 使用稳定的小写 reverse-DNS identity。`entry`、图标和其他 package 资源使用 package 内相对路径。

Manifest menu item 的 `id` 是菜单项自身的稳定定位键，`action` 才是点击后交给业务代码的 action；两者可以相同，但不应把它们当成同一个概念。

`opendesk.app.json` 不是 Secret storage，不要写入 API key、password、access token 或客户凭据。

## 3. 开发态：只需要 -app

如果 `opendesk` 已经安装并可从 PATH 调用，普通开发者直接运行：

```bash
opendesk app validate ./my-app
opendesk app doctor ./my-app
opendesk -app ./my-app -console-mode script
```

如果安装包没有把 `opendesk` 放进 PATH，直接调用已安装 Runtime 的可执行文件。以下命令从包含 `my-app/` 的目录运行，假设 macOS 官方产品安装在 `/Applications/OpenDesk.app`：

```bash
"/Applications/OpenDesk.app/Contents/MacOS/opendesk" -app "$PWD/my-app" -console-mode script
```

Windows 则使用安装或解压目录中的 `opendesk.exe`：

```powershell
C:\OpenDesk\opendesk.exe -app C:\work\my-app -console-mode script
```

这里不需要 OpenDesk 源码目录，也不需要 `./dist/opendesk`。仓库开发者当然仍可以使用自己刚构建出来的 `./dist/opendesk`，但那只是同一 Runtime 的源码开发入口，不是 App 作者必须遵循的流程。

`-app` 是显式 App Mode package 入口。普通 `-script`、`-script-text`、HTTP、MCP 或 Scheduler execution 不会因为附近存在 `opendesk.app.json` 就自动进入 App Mode。

Package loader 会在业务代码执行前完成 schema / semantic validation、Runtime compatibility、entry/resource containment 检查。绝对路径、`../` 逃逸、Windows drive path、symlink escape、缺失文件和目录型 entry 都会 fail closed。

## 4. App 代码仍然是普通 JavaScript

App Mode 不要求开发者切换到另一种编程模型。入口仍然可以直接使用 OpenDesk Runtime API，例如：

```js
const mainWindow = await ui.createWindow({
  id: 'main',
  title: 'My App',
  width: 720,
  height: 520,
});

automation.app.onAction(async event => {
  if (event.id === 'run') {
    // 调用普通 OpenDesk JavaScript 自动化能力。
  }
});
```

对于明确只作为 App Mode `main.js` 运行的代码，不需要先调用 `automation.app.getCapabilities()` 才能使用 `onAction()`。`getCapabilities()` 主要用于同一模块还会被 `-script`、Scheduler 等其他 execution 复用时的 capability / context 探测。

业务逻辑、UI、文件、HTTP、桌面自动化、Scheduler 等能力继续按对应 `docs/api/` Reference 使用。App Mode 主要增加的是应用级生命周期和产品外壳。

## 5. 开发、验证、构建的职责分离

```text
opendesk -app ./my-app
    开发和真实运行

opendesk app validate ./my-app
    快速静态 schema/package gate

opendesk app doctor ./my-app
    分阶段诊断和修复提示

opendesk app build ./my-app ...
    使用已安装 Runtime 生成桌面发布产物
```

`validate` / `doctor` 不执行 `main.js`、不创建窗口和 Tray。只有 `-app` 才真实运行应用。

完整 CLI 参数、JSON envelope 和错误码见 [App Package CLI](app-package-cli.md)。

## 6. 从已安装 Runtime 生成桌面应用

普通 App 开发者发布时仍然不需要 OpenDesk 源码。Builder 必须在目标平台运行：macOS Runtime 构建 macOS `.app`，Windows Runtime 构建 Windows portable directory；当前不支持 cross-build。

### macOS

从包含 `my-app/` 的目录运行以下命令。示例使用 `/Applications/OpenDesk.app` 内的 Runtime：

```bash
mkdir -p release
OPENDESK="/Applications/OpenDesk.app/Contents/MacOS/opendesk"
"$OPENDESK" app validate ./my-app
"$OPENDESK" app doctor ./my-app
"$OPENDESK" app build ./my-app --target macos --output "$PWD/release/My App.app"
```

最终产物包含自己的 App Mode package：

```text
My App.app/
└── Contents/
    ├── MacOS/opendesk
    ├── Helpers/OpenDesk UI.app/Contents/MacOS/opendesk-ui-host
    └── Resources/
        └── AppMode/
            ├── opendesk.app.json
            ├── main.js
            └── ...
```

用户在 Finder 双击整个 `.app`，Runtime 自动加载内置 App Mode。私有扩展随应用放在 `Contents/Resources/AppMode/native-extensions/<id>/`。OpenDesk 2.18.0 起，Apple Silicon 和 Intel 应使用各自架构的完整 Runtime 模板。启动时用户确认本次原生代码授权。发布者先签扩展，再从签名后的原件生成摘要，最后封装、签名及公证整个 `.app`。 [App Builder](app-builder.md)

将完整 `.app` 搬到源码树外后，双击验收内置 Runtime 和 `Contents/Resources/AppMode/` 中的应用。使用开发签名完成本机验证后，分别核对发行版的 Developer ID 签名、Apple 公证、下载后的 Gatekeeper 行为，以及同架构且未预装 OpenDesk 的 Mac 上的 Finder 首次运行。 [Native Probe 的独立包复跑步骤](../../examples/app-mode/macos-native-probe/README.md#finder-copy-outside-the-checkout)

### Windows

```powershell
$opendesk = 'C:\OpenDesk\opendesk.exe'
& $opendesk app validate .\my-app
& $opendesk app doctor .\my-app
& $opendesk app build .\my-app --target windows --output (Join-Path $PWD 'release\MyApp')
```

最终产物是必须整体搬移和分发的 portable directory：

```text
MyApp/
├── opendesk-desktop.exe
├── opendesk.exe
├── ui-host/
├── app-mode/
│   ├── opendesk.app.json
│   ├── main.js
│   └── ...
└── app-build-provenance.json
```

用户从 Explorer 启动 `MyApp\opendesk-desktop.exe`，Runtime 自动发现 `app-mode/`。声明了 [私有 Native Extensions](app-shell.md#windows-独立-app-的私有-native-extensions) 的包需要在启动时确认本次原生代码授权。当前 Builder 不生成 MSI、MSIX、installer、Start Menu shortcut、desktop shortcut 或 auto-update。

包内的 `native-extensions/<扩展 ID>/` 会随应用进入 `MyApp/app-mode/native-extensions/<扩展 ID>/`。解压或复制到其他位置时，扩展随完整的 `MyApp/` 一起移动。开发包、便携包和菜单 ZIP 的磁盘布局见 [随包扩展示例](../../examples/app-mode/windows-native-calculator/README.md#开发发布和安装后的目录)。

Builder 的详细前置条件、签名边界、provenance 和 CI 规则见 [Installed Runtime App Builder](app-builder.md)。

## 7. Single Instance 与多应用

`singleInstance: true` 表示同一个稳定 package identity 不重复创建第二套应用 Runtime；第二次启动会激活已有实例。

不同 App 应使用不同稳定 `id`。不要使用固定 localhost 端口作为应用 identity，也不要在 Manifest 中发明未公开的 `port` 字段。Runtime endpoint ownership 与 App Mode 生命周期是不同层的能力。

## 8. 普通开发者发布前检查

至少确认：

1. `opendesk.app.json` 是有效 schema-v1 Manifest。
2. `entry` 和所有声明资源都在 package root 内。
3. `opendesk app validate ./my-app` 通过。
4. `opendesk app doctor ./my-app` 没有未处理的阻塞项。
5. `opendesk -app ./my-app` 可以真实打开主窗口和 Tray/Menu。
6. 主窗口 `id` 与 `window.mainId` 一致。
7. `singleInstance`、关闭/隐藏、重新打开和 Quit 行为符合预期。
8. 在目标 macOS / Windows 环境做真实桌面验收。
9. 发布产物从源码目录之外启动，不能偷偷依赖开发仓库路径。

### 通过 ZIP 分发和安装

macOS 2.18.0 起可从菜单安装带私有扩展的同架构 ZIP。打包时保留 `native-extensions/<id>/` 内可执行文件的执行位。已安装包根是 `<OpenDesk 数据目录>/linked-apps/app-<版本键>/`。OpenDesk 2.19.0 起，确认移到安装和替换的核对页。经过核对的副本可直接从菜单打开。Windows x64 私有扩展继续随独立便携目录交付。 [macOS 声明和授权](app-shell.md#macos-小应用的私有-native-extensions) · [Windows 声明和授权](app-shell.md#windows-独立-app-的私有-native-extensions)

可以把 App Mode 目录压成普通 ZIP，通过本地文件分发，或发布到 HTTPS 地址。把 Manifest、入口脚本和资源放在 ZIP 根目录，或一起放在唯一的第一级目录中。ZIP 不接受符号链接、重复或冲突的路径；最多 4,096 个条目、32 MiB 压缩体积和 128 MiB 解压体积。

在 macOS 上打开菜单栏的 **OpenDesk 图标 → 小应用 → 安装小应用**。选取本地 ZIP，或在来源框输入本地 ZIP 的绝对路径或 HTTPS 链接，再按「继续」。核对应用名称、版本和来源，按「信任并安装」，然后按「完成」。安装只保存本地副本。可从 OpenDesk 菜单的应用名称或「管理小应用」打开已安装的副本，源 ZIP 可以移走。

本地 ZIP 更新沿用「小应用 → 安装小应用」。新包保留原应用的 Manifest `id` 并提升版本号。核对新版本后按「信任并替换」。从菜单打开新版本会校验这份副本。若安装包读取或校验失败，已安装记录保持原状。准备回退时保留旧 ZIP，使用同一安装入口替换。

从 2.18.x 升级且已装带私有扩展的小应用时，请从可信 ZIP 重新核对并替换一次。如果已安装副本的完整内容与核对时不一致，也通过替换恢复。带私有扩展的 ZIP 请保持安装目录为固定内容，将运行时生成的文件放在应用数据路径或 `Execution.artifactDir`。 [Native Probe 普通 ZIP 与三条启动路径](../../examples/app-mode/macos-native-probe/README.md)

## 9. OpenDesk 源码维护者专用路径

以下内容不是普通 App 开发者要求，而是 OpenDesk 官方 Runtime / Desktop 产品维护流程。

OpenDesk 官方产品源码位于：

```text
apps/opendesk/
```

开发态可以从源码仓库运行：

```bash
make build
./dist/opendesk -app "$PWD/apps/opendesk" -allow-recorder-capture -console-mode script
```

正式 OpenDesk Desktop 再由源码 release builder 将官方 package staging 到：

```text
macOS:
dist/OpenDesk.app/Contents/Resources/AppMode/

Windows:
app-mode/
```

macOS 官方产品的安装路径和源码构建选择见 [App Mode Desktop Launch Contract](../architecture/app-mode-desktop-launch.md#macos-released-app)。普通 App 开发者使用的 `opendesk app build` 仍按 `--output` 指定的路径生成自己的应用。

官方产品的主 UI、Recorder、Scheduler、Runtime Log、Permissions、Tray ownership、release allowlist 和 Recorder materialization 属于 OpenDesk 自身产品架构，不应暴露成第三方 App 开发的必需概念。

源码维护者继续阅读：

- [OpenDesk Desktop Product Shell](../architecture/opendesk-desktop-product-shell.md)
- [App Mode Desktop Launch Contract](../architecture/app-mode-desktop-launch.md)
- [App Package Format](../architecture/app-package-format.md)
- [apps/opendesk/README.md](../../apps/opendesk/README.md)

## 相关入口

- [App Mode 与 App Shell](app-shell.md)：`-app`、Manifest、App Shell 与脚本 API 的职责关系。
- [automation.app API](automation-app.md)：当前 App Mode 应用的 lifecycle、Tray/Menu action 与运行时菜单状态方法。
- [Installed Runtime App Builder](app-builder.md)：无源码/无 Go 的 artifact 构建、CI 与发布限制。
- [App Package CLI](app-package-cli.md)：`validate`、`doctor`、`build` Reference。
- [App Package Format](../architecture/app-package-format.md)：Manifest schema、compatibility 和 path security。
- [Examples: App Mode](../../examples/app-mode/README.md)：最小可运行示例。
- [受保护包 CLI](protected-packages.md)：`.odpkg` 源码保护与 License 流程。
