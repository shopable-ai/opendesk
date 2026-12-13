# macOS Native Probe

Native Probe 离线运行，用 AppKit 窗口显示随包 `go-basic` 原生扩展的实际回包。已安装 OpenDesk 2.19.0 或更高版本的开发者，可以从源码构建 ZIP 并通过「小应用」导入。 [从源码运行](#从源码运行)

## 用已安装的 OpenDesk 体验

**安装内置 Native Probe** 出现在 OpenDesk 2.20.0 macOS 候选包中。「关于」可核对 OpenDesk 版本。2.20.0 正式安装包尚无公开下载入口。Apple Silicon 已完成候选包实机验证，Intel 已完成构建和验签。

1. 打开 OpenDesk，点 macOS 菜单栏的 OpenDesk 图标，选择 **小应用 → 安装小应用**。
2. 点 **安装内置 Native Probe**。核对应用名称 **OpenDesk Native Probe**、版本 **4.0.0** 以及来源 **OpenDesk 内置示例**，再点 **信任并安装 → 完成**。这一步授权小应用在打开时以你的 macOS 用户权限运行随包的原生扩展。
3. 回到菜单栏，选择 **小应用 → 管理小应用**，点 **OpenDesk Native Probe** 所在行右侧的第一个箭头图标（打开）。结果窗口会显示 **成功 · 第 1 次** 和 `Hello NativeProbe`。点 **再次运行**，同一窗口会显示 **成功 · 第 2 次** 和新的 `Hello NativeProbe` 回包。

已登记 Native Probe 时，可直接从「管理小应用」打开。

英文界面的入口是 **Apps → Install App → Install Bundled Native Probe**。确认后从 **Apps → Manage Apps** 打开。

## 从源码运行

将整个 `examples/app-mode/macos-native-probe/` 复制到工作目录，进入复制后的 `macos-native-probe/`。准备 Node.js 20+、Go 1.21+、macOS 自带的 `zip` 和 `codesign`，以及同架构的 OpenDesk 2.19.0 或更高版本。构建 ZIP 和安装到已有 OpenDesk 均无需 Apple Developer ID 证书。以下命令以 Apple Silicon 为例，Intel 的产物路径中使用 `darwin-amd64`。

~~~sh
node stage.mjs --run quickstart
~~~

脚本编译随包扩展并写入文件摘要，生成 `.runtime/examples/macos-native-probe/darwin-arm64-quickstart/v1/` 和同级的 `v1.zip`。

### 安装到 OpenDesk 的小应用菜单

1. 在菜单栏点 **OpenDesk → 小应用 → 安装小应用**，选取刚生成的 `v1.zip`。也可输入它的绝对路径后点「继续」。
2. 核对 **OpenDesk Native Probe 4.0.0** 和来源 **本地 ZIP · v1.zip**，点 **信任并安装 → 完成**。OpenDesk 会保存受管副本和本次安装的信任记录。
3. 从 **小应用 → 管理小应用** 打开 **OpenDesk Native Probe**。看到 **成功 · 第 1 次** 和 `Hello NativeProbe` 后点「再次运行」。同一窗口应显示 **成功 · 第 2 次** 和同样的回包。

### 从开发目录直接启动

仍从复制后的源码目录运行。可以把 `OPENDESK_BIN` 设为兼容的隔离安装入口。下列命令显式授权此开发包的原生调用。

~~~sh
OPENDESK_BIN=/Applications/OpenDesk.app/Contents/MacOS/opendesk
"$OPENDESK_BIN" -app .runtime/examples/macos-native-probe/darwin-arm64-quickstart/v1 -allow-app-native-extensions -console-mode script
~~~

构建从 `stage.mjs` 所在目录读取源码，把产物写入**当前工作目录**的 `.runtime/examples/macos-native-probe/`。从仓库根目录也可运行 `node examples/app-mode/macos-native-probe/stage.mjs --run quickstart`。将 Go 加到 `PATH` 或在命令前指定 `GO=/path/to/go`。重复构建时换一个未使用的 `--run` 后缀，并同步调整启动和 ZIP 路径。

如需打包供外部分发的独立 Finder 应用，可从复制后的目录用已安装的 Runtime 生成发布暂存包，再按发行流程签名及公证。本地 ZIP 安装直接使用上一步生成的 `v1.zip`。

~~~sh
"/Applications/OpenDesk.app/Contents/MacOS/opendesk" app build .runtime/examples/macos-native-probe/darwin-arm64-quickstart/v1 --target macos --output "$PWD/.runtime/Native Probe.app" --json
~~~

## 源码与 App 包内相对路径

| 文件 | 在哪里修改 |
| --- | --- |
| JS 入口 | [main.js](main.js) 读取同目录的 `opendesk.app.json`，通过 `NativeExtensions.get(pin.id).hello({ name: 'NativeProbe' })` 调用扩展 |
| 应用清单模板 | [app-manifest.json](app-manifest.json) 设置 App ID、版本和入口，由构建脚本追加当前目标和文件摘要 |
| 随包扩展的 Go 源码 | [main.go](native-extensions/com.example.go-basic/main.go) 是唯一 Go 源文件，实现 `hello` 和 `add` |
| 随包扩展的 Go 模块 | [go.mod](native-extensions/com.example.go-basic/go.mod) 定义模块名和 Go 版本 |
| 随包扩展清单 | [extension.json](native-extensions/com.example.go-basic/extension.json) 声明扩展 ID、版本、可执行文件名和方法 |
| 构建脚本 | [stage.mjs](stage.mjs) 从本示例目录编译扩展，将可执行文件放到产物的扩展清单旁，并按编译后的实际文件写入应用清单 |

源码目录 `native-extensions/com.example.go-basic/` 只有上表列出的三个维护文件。`native-ext-go-basic` 是编译产物。修改源码或扩展清单后重新运行 `stage.mjs`，再安装生成的 ZIP。

生成的 `opendesk.app.json` 所在目录就是包根。打包时保留下面的相对布局和扩展文件的执行位。Apple Silicon 使用 Go 链接器自动生成的 ad-hoc 签名。在 macOS 上构建 Intel 版本时，`stage.mjs` 用 `codesign --sign -` 补签，再计算 SHA-256。

~~~text
<App 包根>/
├── opendesk.app.json
├── main.js
└── native-extensions/
    └── com.example.go-basic/
        ├── extension.json
        └── native-ext-go-basic
~~~

开发态的包根是输出目录下的 `v1/`。菜单安装默认复制到 `$HOME/.opendesk/apps/com.opendesk.desktop/linked-apps/app-<版本键>/`。使用自定义 OpenDesk 数据目录时，它下面的 `linked-apps/app-<版本键>/` 就是实际安装包根。独立 Finder 应用的包根是 `Native Probe.app/Contents/Resources/AppMode/`。 [Finder copy outside the checkout](#finder-copy-outside-the-checkout)

普通 `opendesk -script` 使用独立 Runtime 示例的 Go 源码、清单和可选类型声明。该扩展安装在独立 CLI 的 `native-extensions/` 或 macOS 应用的 `Contents/Resources/NativeExtensions/`。两个示例使用同一个教学扩展 ID，测试 Native Probe 时请使用未加载同名 Runtime 扩展的 OpenDesk。 [Runtime 级 Native Extension 示例](../../native-extensions/README.md)

## What you should see

The **Native Probe** window shows the app version, the ID and version of each bundled extension, and a numbered run status. While waiting for the reply it shows **第 1 次运行中** (run 1 in progress) and disables **再次运行** (Run again). A fast call may go straight to **成功 · 第 1 次** (run 1 succeeded) and display the extension's actual reply, `Hello NativeProbe`. Click **再次运行** to make a fresh call in the same window and see **成功 · 第 2 次**. If a call fails, the window shows **失败 · 第 N 次** and the reason. Use **再次运行** to retry.

Close the window with the macOS close control to exit. Reopen from the same entry to start at run 1 in a new execution. Returning from the menu installer review keeps the installed copy. Canceling the standalone Finder prompt exits before the entry or extension runs. To try again, double-click **Native Probe** in Finder.

## Maintainer acceptance

The app manifest template declares OpenDesk 2.18.0 as the minimum Runtime. The acceptance commands below use OpenDesk 2.19.0. The default stage copies `main.js` verbatim. With `--evidence`, the stager adds marker paths to the entry and uses `process-witness.go.tmpl` to write process evidence. `control.js` provides an ordinary Script Mode comparison. [CLI regression and fixture checks](../../../tests/extensions/macos-app-private/README.md)

The `v1/`, `v2/` and `v3/` directories and their ZIPs share app ID `com.opendesk.example.macos-native-probe`. Their manifest versions are **4.0.0**, **4.1.0** and **4.2.0**, respectively. v2 updates `com.example.go-basic` from 0.1.0 to 0.2.0 and changes both SHA-256 pins. v3 retains that extension and adds `com.example.go-basic-extra` 0.1.0. Each run calls every declared extension once. The ZIPs preserve execute bits. `fixtures.json` indexes the generated paths and pins. Staging requires a fresh output directory. Reuse an existing stage for the same source, or choose an unused `--run` suffix and use it in the paths below.

### Stage and run with witnesses

Run the commands below from the OpenDesk repository root. The example commands use Apple Silicon. For Intel use `darwin-amd64` for staging, `GOARCH=amd64` for the product build, and the corresponding output directories. Staging uses Node.js 20+, Go 1.21+, and Info-ZIP. Building the Runtime also requires the toolchain specified in [go.mod](../../../go.mod), Xcode, the repository build dependencies, and the configured development signing identity. Add Go to `PATH`, or set `GO` for staging and `GO_BIN` for the product build. [macOS build and signing](../../../docs/maintenance/release-artifact-workflow.md)

This delivery cross-built the Intel extension, packaged its ZIP, and verified the extracted binary with `codesign --verify --strict`. Launch and reply on Intel hardware remain unverified. The Finder `.app` was staged for release signing and notarization. The installed-menu reply was verified on Apple Silicon with OpenDesk 2.19.0.

For the interactive acceptance run, stage `visible-r2` with a writable witness directory outside macOS privacy-protected folders. Keep this directory until you collect the process evidence. The ordinary ZIP staging command is in the menu section below.

~~~sh
probe_witness=$(mktemp -d /private/tmp/opendesk-native-finder.XXXXXX)
node examples/app-mode/macos-native-probe/stage.mjs --target darwin-arm64 --run visible-r2 --evidence --marker-dir "$probe_witness/markers"
node tests/extensions/macos-app-private/check-stage.mjs .runtime/examples/macos-native-probe/darwin-arm64-visible-r2/fixtures.json
~~~

Build OpenDesk with the current checkout and its official product identity, then use its Runtime for development. The build stages the bundle under `.runtime/`.

~~~sh
env -u APP_MODE_PACKAGE -u BUNDLE_ID GOARCH=arm64 CGO_ENABLED=1 DIST_DIR="$PWD/.runtime/tests/macos-native-probe-visible/product-final" bash scripts/build_macos_app.sh
./.runtime/tests/macos-native-probe-visible/product-final/opendesk app validate .runtime/examples/macos-native-probe/darwin-arm64-visible-r2/v1 --json
./.runtime/tests/macos-native-probe-visible/product-final/opendesk -app .runtime/examples/macos-native-probe/darwin-arm64-visible-r2/v1 -allow-app-native-extensions -log-dir "$PWD/.runtime/tests/macos-native-probe-visible/development-final" -console-mode script
~~~

The development command explicitly allows native code for the staged package. In the window, expect app `4.0.0`, `com.example.go-basic 0.1.0`, and `Hello NativeProbe`. Each successful run also logs `APP_NATIVE_PROBE_OK` with the path to that run's receipt.

## Finder copy outside the checkout

From the repository root, build the standalone bundle from the generated `visible-r2/v1` package, then copy the entire signed bundle to a fresh directory outside the checkout.

~~~sh
GOARCH=arm64 CGO_ENABLED=1 DIST_DIR="$PWD/.runtime/tests/macos-native-probe-visible/standalone-final" APP_MODE_PACKAGE="$PWD/.runtime/examples/macos-native-probe/darwin-arm64-visible-r2/v1" BUNDLE_ID=com.opendesk.example.macos-native-probe.standalone bash scripts/build_macos_app.sh
probe_finder=$(mktemp -d /private/tmp/opendesk-native-finder.XXXXXX)
ditto "$PWD/.runtime/tests/macos-native-probe-visible/standalone-final/OpenDesk.app" "$probe_finder/Native Probe.app"
codesign --verify --deep --strict "$probe_finder/Native Probe.app"
open -R "$probe_finder/Native Probe.app"
~~~

Double-click **Native Probe** in Finder. In the permission dialog, check version `4.0.0` and the package root at `$probe_finder/Native Probe.app/Contents/Resources/AppMode`, then allow the launch. Expect the same window and reply as in development. The moved bundle's Runtime is `$probe_finder/Native Probe.app/Contents/MacOS/opendesk`. Compare the running executable path and the receipt's `scriptDir` with those two paths.

## 维护者验证菜单 ZIP 导入

要准备本地测试 ZIP，从仓库根目录生成 `visible-release`。再从 `.runtime/examples/macos-native-probe/darwin-arm64-visible-release/` 导入 `v1.zip`、`v2.zip` 或 `v3.zip`。需要子进程证据时，改用 `darwin-arm64-visible-r2/` 中的 ZIP，并保留该次构建使用的证据目录。

~~~sh
node examples/app-mode/macos-native-probe/stage.mjs --target darwin-arm64 --run visible-release
~~~

以下命令从仓库根目录启动已安装的 OpenDesk 2.19.0 的隔离副本。应用及测试数据放在新的 `.runtime` 目录。短路径用于满足 macOS 的 Unix socket 路径长度限制。直接启动副本的可执行文件可以避免通过 Finder 唤回日常实例。

~~~sh
mkdir -p .runtime/tests
probe_test=$(mktemp -d "$(pwd -P)/.runtime/tests/macos-native-probe-menu.XXXXXX")
ditto /Applications/OpenDesk.app "$probe_test/OpenDesk.app"
mkdir -m 700 "$probe_test/h" "$probe_test/d" "$probe_test/t"
probe_short=$(mktemp -d /tmp/np.XXXXXX)
ln -s "$probe_test" "$probe_short/m"
(cd "$probe_test" && env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin USER="$(id -un)" LANG=en_US.UTF-8 HOME="$probe_short/m/h" OPENDESK_APP_DATA_DIR="$probe_short/m/d" TMPDIR="$probe_short/m/t" "$probe_test/OpenDesk.app/Contents/MacOS/opendesk")
~~~

1. 从刚启动的副本选择 **小应用 → 安装小应用**，选取 `v1.zip`，核对应用名称、版本和来源，再点 **信任并安装 → 完成**。检查安装期间没有启动小应用或原生扩展。
2. 从 **小应用 → 管理小应用** 打开并点「再次运行」。核对两次回包。副本使用自己的 `OpenDesk.app/Contents/Helpers/opendesk-linked-app` 打开 `$probe_test/d/linked-apps/app-<版本键>/` 内的包。
3. 如需验收替换，核对 `v2.zip` 后先返回，验证 v1 仍登记且没有新执行。再选择 v2，点击「信任并替换」并验证打开后的扩展版本。用 `v3.zip` 验证同 App 的两个扩展。每次替换之前保留回包和摘要。

核验后用测试副本菜单的「退出」关闭它，再运行 `rm "$probe_short/m" && rmdir "$probe_short"` 移除本次使用的短路径。测试数据仍在 `$probe_test`。

## Read the evidence

The entry writes `native-probe-start.json` and a receipt for each successful run to `Execution.artifactDir`. Run 1 writes `native-probe-result.json`. Runs 2 and later write `native-probe-result-2.json`, `native-probe-result-3.json`, and so on. The filenames follow the window's attempt counter, so a failed attempt leaves a gap. Successful attempts in one window share the same `executionId`. Each receipt includes the app version, actual package and entry paths, script SHA-256, declared pins, `app_private` bindings and actual replies. Match the visible run number and receipt to the `native_extension_call` events in that execution's `events.ndjson`. [Execution.artifactDir](../../../docs/api/execution.md#executionartifactdir) · [Native Extension evidence](../../../docs/api/native-extension.md#nativeextensionserrors-和-evidence)

Evidence staging also writes `markers/entry/<fixture>/<execution-id>.json` and `markers/process/<build>.ndjson`. The entry marker locates the execution artifact directory. The process record includes the child PID, parent Runtime PID, executable path, and SHA-256 read from the running extension. On Darwin the child runs from a temporary verified copy. Match its SHA-256 to the package pin, and separately hash the original executable and `extension.json` in the actual package root.

For a denial, record the entry files and process rows before the attempt. After the denied Runtime exits, check both sets for zero new records. Allow the next launch on the same path to verify the witnesses. Save the markers with the screenshots and receipts under `.runtime/`. Each instrumented package keeps the witness path used when it was staged. Use `--cli-regression` only for the separate noninteractive verifier matrix. [CLI regression](../../../tests/extensions/macos-app-private/README.md)

## Signing and release checks

本地源码 ZIP 使用 ad-hoc 签名后计算扩展摘要。OpenDesk 的「信任并安装」授权的是本次受管副本。每次打开时 Runtime 校验已安装包的内容和清单，macOS 上的 `app_private` 扩展从校验后的临时可执行副本启动。

维护者构建独立 `.app` 时，外层应用可沿用本地开发签名身份。正式发布给其他 Mac 时，按 OpenDesk 的发行流程先对扩展做 Developer ID 签名，再计算摘要、打包并签外层 `.app`，随后公证和贴票。在目标架构 Mac 上，从公开下载入口保留下载隔离属性并验证 Gatekeeper 行为。 [OpenDesk 发行流程](../../../docs/maintenance/release-artifact-workflow.md#macos-安装包内置-native-probe)

[Mac96 acceptance, evidence and remaining release checks](../../../docs/quality/macos-script-app-native-extensions-20261208.md)
