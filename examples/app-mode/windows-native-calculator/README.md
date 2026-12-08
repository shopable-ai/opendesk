# Windows 小应用随包原生扩展

用同一个可构建的 `go-basic` 扩展验证两条路径。无窗口入口验证 App JS 能使用自己包里的扩展。离线加法窗口单独验证 Windows 可信 HTML 与 App JS 的消息往返。两种模式均使用合成数据，运行无需账号或外网。

## 开发、发布和安装后的目录

应用包根就是 `opendesk.app.json` 所在目录。开发自己的小应用时，可以放在仓库的 `apps/MyApp/`，将编译好的扩展放在 `apps/MyApp/native-extensions/<扩展 ID>/`，和入口 JS 一起校验和打包。清单用扩展 ID 声明依赖，Windows Runtime 从该 App 包根解析相对路径。仓库下的 `apps/` 是源码组织方式。

本 Demo 的源码位于当前示例目录。生成命令会把下面四个文件写到仓库的 `.runtime/examples/windows-native-calculator/probe/`。二进制是生成产物。

```text
probe/
├── opendesk.app.json
├── probe.js
└── native-extensions/
    └── com.example.go-basic/
        ├── extension.json
        └── native-ext-go-basic.exe
```

**独立 Windows 便携发布。** Builder 将整个应用包放进发行目录的 `app-mode/`。例如解压或移动到 `D:\Apps\NativeProbe` 后，源码包内部的相对位置保持一致，扩展的持久副本就在该 App 下。

```text
D:\Apps\NativeProbe\
├── opendesk-desktop.exe
├── opendesk.exe
├── ui-host\
└── app-mode\
    ├── opendesk.app.json
    ├── probe.js
    └── native-extensions\
        └── com.example.go-basic\
            ├── extension.json
            └── native-ext-go-basic.exe
```

发行目录外层与 `opendesk.exe` 同级的 `D:\Apps\NativeProbe\native-extensions\` 是旧的 Runtime 级查找位置。本 Demo 的扩展在 `app-mode\native-extensions\`。便携模式由用户选择解压或复制路径。运行时系统本地应用数据目录内的 `OpenDesk.NativeExtension-*\extension.exe` 是单次调用的临时执行副本，应用包内的 EXE 仍随应用目录保留。

**OpenDesk 菜单安装 ZIP。** 普通小应用安装后，包副本位于 `<OpenDesk 主程序数据根>\linked-apps\app-<版本键>\`，默认 Windows 路径见下。`entries.json` 中相应应用的 `current.key` 对应当前包目录。若设置了 `OPENDESK_APP_DATA_DIR`，以运行中的 OpenDesk 实际数据根为准。默认用户目录优先取 `HOME`，其次为 `USERPROFILE`。

```text
<用户主目录>\.opendesk\apps\com.opendesk.desktop\linked-apps\
├── entries.json
└── app-<版本键>\
    ├── opendesk.app.json
    └── main.js
```

当前菜单 ZIP 安装会拒绝声明 `nativeExtensions` 的包，因此该入口没有本 Demo 的安装后私有扩展目录。Windows 便携构建也未提供 MSI/MSIX 安装器。当前工作区的实际 Windows 布局是交叉构建候选，Windows 启动仍待验。

## 无窗口验证随包扩展

从 **OpenDesk 仓库根目录**生成 App Mode 包。需要本地 Node.js 20+ 和 Go 1.21+。示例使用同一份 `go-basic` 源码构建 Windows x64 PE，产物只包含 JS、声明和编译后的扩展 bundle。

```powershell
node examples/app-mode/windows-native-calculator/stage.mjs --probe
```

从 Windows x64 仓库根目录运行以下一行。这里假设 `C:\OpenDesk\opendesk.exe` 是兼容的 OpenDesk 2.17.0 或更新的 Runtime。它自己的 `native-extensions` 中须没有 `com.example.go-basic`。此模式不加载 HTML，也不需要启动 WebView2。

```powershell
& 'C:\OpenDesk\opendesk.exe' -app .\.runtime\examples\windows-native-calculator\probe -allow-app-native-extensions -console-mode script
```

预期打印 `APP_NATIVE_PROBE_OK` 和 `Hello com.opendesk.example.windows-native-probe`，并自动退出。核对同一条记录的 App 根、Runtime 可执行文件、Runtime 根下缺失的 bundle、App 包内的预期文件路径、声明版本及 SHA-256、实际注册类型 `app_private` 和注册的可执行文件 SHA-256。用 `Get-FileHash` 独立计算包内的 manifest 与 PE 摘要，再查 `events.ndjson` 的 `native_extension_call` 事件是否记录同一摘要与成功状态。Windows 进程从核验过的临时快照启动，跟踪其父 PID 时以记录的 Runtime PID 为准。

从 Windows 仓库根目录构建便携目录。Builder 需要完整 Windows SDK/portable 模板，目标目录需要尚不存在。

```powershell
& 'C:\OpenDesk\opendesk.exe' app build .\.runtime\examples\windows-native-calculator\probe --target windows --output (Join-Path $PWD '.runtime\examples\windows-native-calculator\probe-portable') --json
```

维护者也可从同一目录使用 Windows 源码发行脚本。以下命令使用新的输出目录。

```powershell
pwsh -NoProfile -File scripts/build_windows_distribution.ps1 -Runtime win-x64 -AppModePackage (Resolve-Path .\.runtime\examples\windows-native-calculator\probe).Path -OutputDirectory (Join-Path $PWD '.runtime\examples\windows-native-calculator\probe-portable-source')
```

保留构建记录和摘要，将整份便携目录移到源码树之外，例如 `C:\OpenDeskDemos\NativeProbe`。保持原输出路径为空，从移动后的目录运行以下一行。预期得到相同版本、摘要和方法结果，App 根和 Runtime 路径指向移动后的目录。另双击同目录的 `opendesk-desktop.exe` 验证原生授权。先取消一次并确认没有探针启动和扩展进程，再确认信任并允许。在 App 数据根的 `.runtime/runs/<execution-id>/` 查看该次的 `stdout.log` 和调用事件。数据根说明见下方 Windows 验收章节。

```powershell
.\opendesk.exe -app .\app-mode -allow-app-native-extensions -console-mode script
```

### 隔离与拒绝

从仓库根目录另生成一份 `node examples/app-mode/windows-native-calculator/stage.mjs --probe --name probe-b --app-id com.opendesk.example.windows-native-probe-b`。两包使用相同扩展 ID 和版本。按目录生成的 Go build ID 使 PE 摘要不同。用开发命令分别运行，核对各自的注册摘要与实际文件和声明一致。互换 bundle 后均应拒绝。

以下 PowerShell 7 命令从仓库根目录运行，使用新的用例目录和已搬到 `C:\OpenDeskDemos\NativeProbe` 的便携产物。先开启进程启动跟踪，再分用例核对 Runtime 父 PID 对应的扩展启动次数。脚本保留命令输出；期望错误用来排除无关的启动失败。

```powershell
$Clean = 'C:\OpenDesk\opendesk.exe'
$Probe = (Resolve-Path .\.runtime\examples\windows-native-calculator\probe).Path
$Cases = (New-Item -ItemType Directory -Path .\.runtime\examples\windows-native-calculator\probe-cases -ErrorAction Stop).FullName
$RelativeBundle = 'native-extensions\com.example.go-basic'
$ScopeCheck = Join-Path $Cases 'scope.js'
@'
if (NativeExtensions.list().some(x => x.rootKind === 'app_private')) throw new Error('Unexpected private binding');
try {
  NativeExtensions.get('com.example.go-basic');
  throw new Error('Unexpected go-basic binding');
} catch (error) {
  if (error.code !== 'unknown_plugin') throw error;
  console.log('NO_APP_PRIVATE_BINDING ' + error.code);
}
'@ | Set-Content -LiteralPath $ScopeCheck -Encoding utf8NoBOM
$Legacy = (New-Item -ItemType Directory (Join-Path $Cases 'legacy')).FullName
'{"schemaVersion":1,"id":"com.opendesk.example.windows-native-legacy","version":"1.0.0","entry":"check.js","window":{"mainId":"main","closeBehavior":"quit"}}' | Set-Content (Join-Path $Legacy 'opendesk.app.json') -Encoding utf8NoBOM
((Get-Content -LiteralPath $ScopeCheck -Raw) + "`nawait automation.app.quit();") | Set-Content (Join-Path $Legacy 'check.js') -Encoding utf8NoBOM
function Assert-Control($Label, $Runtime, [string[]]$RunArgs, [string[]]$Expected) {
  $Output = & $Runtime @RunArgs 2>&1
  $Exit = $LASTEXITCODE
  $Output | Set-Content (Join-Path $Cases "$Label.log") -Encoding utf8NoBOM
  if ($Exit -ne 0) { throw "Control $Label exited with $Exit" }
  $ControlText = $Output -join [Environment]::NewLine
  foreach ($Text in $Expected) {
    if (!$ControlText.Contains($Text)) { throw "Control $Label did not return $Text" }
  }
}
Push-Location $Probe
try {
  Assert-Control ordinary $Clean @('-script', $ScopeCheck, '-log-dir', (Join-Path $Cases 'script-log'), '-console-mode', 'script') @('NO_APP_PRIVATE_BINDING unknown_plugin')
} finally { Pop-Location }
Assert-Control legacy $Clean @('-app', $Legacy, '-console-mode', 'script') @('NO_APP_PRIVATE_BINDING unknown_plugin')

$Missing = Join-Path $Cases 'missing'
$Changed = Join-Path $Cases 'changed'
Copy-Item -LiteralPath $Probe -Destination $Missing -Recurse
Copy-Item -LiteralPath $Probe -Destination $Changed -Recurse
Move-Item -LiteralPath (Join-Path $Missing $RelativeBundle) -Destination (Join-Path $Cases 'removed-bundle')
[IO.File]::AppendAllText((Join-Path $Changed "$RelativeBundle\native-ext-go-basic.exe"), 'changed')
$Global = Join-Path $Cases 'runtime-global'
Copy-Item -LiteralPath 'C:\OpenDeskDemos\NativeProbe' -Destination $Global -Recurse
New-Item -ItemType Directory (Join-Path $Global 'native-extensions') | Out-Null
Copy-Item -LiteralPath (Join-Path $Probe $RelativeBundle) -Destination (Join-Path $Global $RelativeBundle) -Recurse
$GlobalRuntime = Join-Path $Global 'opendesk.exe'
$GlobalOutput = & $GlobalRuntime -script .\examples\native-extensions\quickstart.js -log-dir (Join-Path $Cases 'global-control') -console-mode script 2>&1
$GlobalExit = $LASTEXITCODE
$GlobalOutput | Set-Content (Join-Path $Cases 'global.log') -Encoding utf8NoBOM
$ResultLine = @($GlobalOutput | Select-String '^\[SCRIPT\] \[LOG\] (\{.*\})$')
if ($GlobalExit -ne 0 -or $ResultLine.Count -ne 1) { throw 'Runtime go-basic did not return one JSON result' }
$Reply = $ResultLine[0].Matches[0].Groups[1].Value | ConvertFrom-Json -ErrorAction Stop
$Sum = $Reply.sum.value
if ($Reply.hello.message -cne 'Hello OpenDesk' -or ($Sum -isnot [int] -and $Sum -isnot [long]) -or $Sum -ne 42) {
  throw 'Runtime go-basic returned an unexpected result'
}

function Assert-Rejected($Label, $Runtime, $Package, $Expected, [switch]$Allow) {
  $Flags = @()
  if ($Allow) { $Flags += '-allow-app-native-extensions' }
  $Output = & $Runtime -app $Package @Flags -console-mode script 2>&1
  $Exit = $LASTEXITCODE
  $Output | Set-Content (Join-Path $Cases "$Label.log") -Encoding utf8NoBOM
  if ($Exit -eq 0 -or !($Output -match $Expected) -or ($Output -match 'APP_NATIVE_PROBE_START')) {
    throw "Unexpected rejection result for $Label"
  }
}
Assert-Rejected unauthorized $Clean $Probe 'APP_NATIVE_EXTENSIONS_UNAUTHORIZED'
Assert-Rejected conflict $GlobalRuntime $Probe 'duplicate_plugin_id' -Allow
Assert-Rejected missing $GlobalRuntime $Missing 'invalid_app_dependency_layout' -Allow
Assert-Rejected changed $GlobalRuntime $Changed 'digest_mismatch' -Allow
```

普通脚本和无声明 App 均应输出 `NO_APP_PRIVATE_BINDING unknown_plugin`，Runtime 级对照应正常返回 `Hello OpenDesk` 和 `42`。四个拒绝用例应无扩展子进程。按 W04 的变更表对无窗口包另验版本、目标和两种摘要。W04 末尾还有已运行应用的隔离和来源标记测试。

## 可信 HTML 窗口验证

可信 HTML 通过窗口内的消息桥将 `add` 请求交给 `main.js`，入口调用同一扩展的 `add`，页面显示返回的结果。

### 生成窗口示例包

以下命令均从 **OpenDesk 仓库根目录**运行。生成阶段需要 Node.js 20+ 和本地 Go 1.21+，支持 Windows、macOS 和 Linux。Go 构建关闭工具链及模块下载，链接纯 Go 的 Windows x64 可执行文件。运行需要 Windows x64、OpenDesk 2.17.0 或更新的兼容 Runtime、与该 Runtime 配套的 Windows UI host，以及已安装且满足宿主版本要求的 Microsoft Edge WebView2 Runtime。运行或搬移成品时不需要 Node.js 或 Go。

```powershell
node examples/app-mode/windows-native-calculator/stage.mjs
```

默认包为 `.runtime/examples/windows-native-calculator/dev`。`--name <名称>` 生成另一个目录，避免覆盖现有包。`--evidence` 可选，开启后 Runtime 日志会记录 App 和窗口标识、页面摘要、私有扩展摘要，以及提交和回执。生成命令每次打印该包实际使用的摘要。修改页面后用新的目录名重新生成。

```text
dev/
  opendesk.app.json
  main.js
  calculator.html
  demo-config.json
  native-extensions/
    com.example.go-basic/
      extension.json
      native-ext-go-basic.exe
```

`stage.mjs` 复用 [go-basic 源码和 V1 manifest](../../native-extensions/go-basic/extension.json)，生成指向同目录 `.exe` 的目标 manifest。产生的 App Manifest 声明 Windows x64、扩展精确版本和两份 SHA-256。`demo-config.json` 保存确切 HTML 字节的摘要，供可信窗口创建时校验。`app validate` / `app doctor` 检查结构和前置条件。开发授权及 Explorer 启动时的运行确认是独立步骤。

### 窗口开发态和 portable 构建

示例假设完整的兼容 Windows Runtime 位于 `C:\OpenDesk`。安装路径不同时将命令中的绝对路径换为实际路径。从仓库根目录运行下面一行，等待窗口显示结果区，然后输入 `2`、`3`，点击「计算」，预期为 `5`。

```powershell
& 'C:\OpenDesk\opendesk.exe' -app .\.runtime\examples\windows-native-calculator\dev -allow-app-native-extensions -console-mode script
```

只为可信来源的自有包使用 `-allow-app-native-extensions`。它允许该次启动的已声明原生代码以当前 Windows 用户的权限运行。

下面两种构建均在 Windows x64 从仓库根目录开始。若只需要构建应用，使用已安装的完整 SDK/portable Runtime（含 `app-builder-template.json`）。`--output` 的父目录须已存在，目标目录须全新。

```powershell
& 'C:\OpenDesk\opendesk.exe' app build .\.runtime\examples\windows-native-calculator\dev --target windows --output (Join-Path $PWD '.runtime\examples\windows-native-calculator\portable-builder') --json
```

维护者也可用同一仓库源码构建完整发行目录。使用已经包含本例所需能力且 `VERSION` ≥ 2.17.0 的候选源码，以及发行脚本要求的 Windows 工具链。`-OutputDirectory` 使用专用新目录，发行脚本会清除已存在的目标。

```powershell
pwsh -NoProfile -File scripts/build_windows_distribution.ps1 -Runtime win-x64 -AppModePackage (Resolve-Path .\.runtime\examples\windows-native-calculator\dev).Path -OutputDirectory (Join-Path $PWD '.runtime\examples\windows-native-calculator\portable-source')
```

把**整个** portable 目录移到源码树以外的新目录，例如 `C:\OpenDeskDemos\Calculator`。打开 Explorer，双击目录中的 `opendesk-desktop.exe`。系统原生提示默认选择拒绝。核对移动后的 `app-mode` 完整路径、App/扩展版本、入口和扩展的摘要，确认信任该产物后选 `Allow this launch`。看到窗口后输入 `2`、`3`，点击「计算」。同一运行实例退出后，新一次启动重新询问。

## Windows 验收

测试命令使用 PowerShell 7，同样从 Windows 上的仓库根目录执行。以下准备步骤在全新的 `qa-a`、`qa-b` 目录中生成带证据记录的包。令 B 有独立 App ID；A/B 使用同一扩展 ID，并各自携带完整副本。

```powershell
$Runtime = 'C:\OpenDesk\opendesk.exe'
$Root = Join-Path $PWD '.runtime\examples\windows-native-calculator'
$Proof = New-Item -ItemType Directory -Path (Join-Path $Root 'evidence') -Force
node examples/app-mode/windows-native-calculator/stage.mjs --name qa-a --evidence | Tee-Object (Join-Path $Proof.FullName 'stage-a.json')
node examples/app-mode/windows-native-calculator/stage.mjs --name qa-b --app-id com.opendesk.example.windows-native-calculator-b --evidence | Tee-Object (Join-Path $Proof.FullName 'stage-b.json')
$A = Join-Path $Root 'qa-a'
$B = Join-Path $Root 'qa-b'
& $Runtime app validate $A --json | Tee-Object (Join-Path $Proof.FullName 'validate-a.json')
& $Runtime app doctor $A --json | Tee-Object (Join-Path $Proof.FullName 'doctor-a.json')
```

启动时每个实例单独记录 UTC 时间、命令、App 根目录、源提交或发行 provenance、Windows 版本和缩放比例。记录 CLI、desktop entry、实际 UI host 的文件版本和 SHA-256，以及实际 WebView2 版本。对照 `ready` 的 PID、脚本路径、页面摘要、窗口 ID 和 `extension.rootKind = app_private`。窗口打开时可用以下命令核对实际加载路径。扩展调用从 Windows LocalAppData 已知文件夹下的 `OpenDesk.NativeExtension-<随机值>\extension.exe` 启动独立快照，包内文件名为 `native-ext-go-basic.exe`。短命扩展需要在操作前开启进程启动和停止跟踪。

```powershell
Get-CimInstance Win32_Process | Where-Object Name -in @('opendesk.exe', 'opendesk-desktop.exe', 'opendesk-ui-host.exe', 'msedgewebview2.exe', 'extension.exe') | Select-Object Name, ProcessId, ParentProcessId, ExecutablePath
```

开发运行证据默认位于各自包根目录的 `.runtime/runs/<execution-id>/`。Explorer 运行证据位于 App 数据根下的 `.runtime/runs/<execution-id>/`。App 数据根优先使用启动实例实际读取的 `OPENDESK_APP_DATA_DIR`。未配置时使用 `<home>/.opendesk/apps/<app-id>/`，`<home>` 按 `HOME`、`USERPROFILE` 和系统用户主目录的顺序解析。保留对应的 `stdout.log`、`stderr.log`、`events.ndjson` 与 `summary.json`，复制进 `evidence` 下独立的用例目录，附上截图和进程跟踪。进程事件需包含 PID、父 PID、时间以及有条件时的镜像路径。关闭后以记录的 PID 为准检查残留。

### W01 · 开发入口

在 Windows x64 上分别用最低 WebView2 Runtime 131.0.2903.40 和待发布时的 Evergreen 测试。安装与版本管理使用独立验收机器。在旧 WebView2、未安装 WebView2、旧版 UI 宿主三种组合下，能力探测应报告可信窗口不可用。另在支持的 WebView2 上临时设置测试专用的 `WEBVIEW2_USER_DATA_FOLDER` 或托管浏览器参数覆盖，探测和创建应拒绝可信窗口。清除测试设置后重跑正例。记录最终加载的浏览器版本、宿主路径及源码摘要。

执行 `& $Runtime -app $A -allow-app-native-extensions -console-mode script`。输入 `2`、`3`，鼠标点击「计算」。保留初始窗口和结果 `5` 截图，核对提交前有一个 `ready`、零个 `native_extension_call`，提交后有一条同次运行的 `submitted`、一条成功的 `native_extension_call`（`app_private`、`com.example.go-basic`、`add`）和一条对应的 `replySent`。启动诊断另开独立会话，使用配套旧宿主对照物或未安装可用 WebView2 的 Windows 测试机，保存 `UNSUPPORTED_CAPABILITY` 和宿主原因。缺这样的环境时记录该分支待验。

### W02 · 可信窗口与普通窗口边界

重新启动 A，等待页面就绪，清空一个输入框后点击「计算」，扩展调用数应保持为零。关闭该实例后用下述离线副本更改 HTML 字节并保留原摘要，预期创建失败为 `INVALID_SPEC`，无 `ready`、无扩展调用。

```powershell
function New-CalcCase([string]$Name) {
  $Destination = Join-Path $Root $Name
  if (Test-Path -LiteralPath $Destination) { throw "Case already exists: $Destination" }
  New-Item -ItemType Directory -Path $Destination | Out-Null
  foreach ($Entry in @('opendesk.app.json', 'main.js', 'calculator.html', 'demo-config.json', 'native-extensions')) {
    Copy-Item -LiteralPath (Join-Path $A $Entry) -Destination $Destination -Recurse
  }
  return $Destination
}

$ChangedHtml = New-CalcCase 'changed-html'
Add-Content -LiteralPath (Join-Path $ChangedHtml 'calculator.html') -Value '<!-- changed after staging -->' -Encoding utf8NoBOM
& $Runtime -app $ChangedHtml -allow-app-native-extensions -console-mode script
```

宿主策略单独运行 [可信窗口 Runtime API 测试](../../../tests/runtime-api/trusted-app-window.js)。它不加载 Demo 或私有扩展。检查普通窗口脚本限制、内容来源与导航、JSON 边界和跨窗口投递，保存脚本输出和 `.runtime/tests/trusted-app-window/result.json`，核对 `platform: "windows"` 和消息计数。`TRUSTED_APP_WINDOW_UNSUPPORTED_OK` 只证明拒绝路径。

```powershell
& $Runtime -ui -script-text "await (0,eval)(File.read('tests/runtime-api/trusted-app-window.js'))" -console-mode script
```

针对闭合 shadow DOM 文件选择器和受控出站，从仓库根目录开启两个 PowerShell 终端。在第一个终端启动记录端点，端口由系统分配。它只记录路径和时间，返回空响应。复制打印的地址到第二个终端。

```powershell
node -e "require('node:http').createServer((q,s)=>{console.log(new Date().toISOString(),q.url);s.writeHead(204).end()}).listen(0,'127.0.0.1',function(){console.log('http://127.0.0.1:'+this.address().port)})" | Tee-Object .runtime/tests/trusted-endpoint.log
```

```powershell
$env:OPENDESK_TRUSTED_TEST_PROBE_ORIGIN = Read-Host 'Local endpoint URL'
$env:OPENDESK_TRUSTED_TEST_PICKER = '1'
try {
  Invoke-WebRequest ($env:OPENDESK_TRUSTED_TEST_PROBE_ORIGIN + '/positive-control') | Out-Null
  & 'C:\OpenDesk\opendesk.exe' -ui -script-text "await (0,eval)(File.read('tests/runtime-api/trusted-app-window.js'))" -console-mode script
} finally {
  Remove-Item Env:OPENDESK_TRUSTED_TEST_PICKER, Env:OPENDESK_TRUSTED_TEST_PROBE_ORIGIN
}
```

出现 `PICKER_READY` 后，20 秒内点击一次窗口中的文件输入。合格结果为 `PICKER_EVENTS` 报告一次点击、零文件选择，现场录屏确认系统文件选择器未出现。端点日志应有 `/positive-control`，且无 `/trusted-fetch`。保留端点、系统进程跟踪、Runtime 日志和录屏后 Ctrl+C 停止监听。对等价普通窗口执行 [native host smoke](../../../tests/custom-ui/tools/native-host-smoke.cjs)，确认文档脚本关闭且宿主固定控件仍可读写。

### W03 · 便携产物的可信窗口集成

随包来源和正例以本页开头的无窗口入口验证。若也验可信窗口与便携应用的集成，对 `qa-a` 重跑两条窗口版 portable 构建命令，输出使用新的目录。对每个产物核对 `app-mode` 目录中三份摘要（HTML、extension manifest、exe）与生成记录相同。分别移动两种完整产物到源码树外，从 Explorer 启动。核对提示中的新位置，允许后通过真实按钮复现 `2 + 3 = 5`，并记录 `scriptPath` 来自移动后的包。保留布局、provenance、提示、命令、截图与调用证据。

### W04 · 注册表隔离、缺失授权及损坏包

用两个终端同时运行 `& $Runtime -app $A -allow-app-native-extensions -console-mode script` 和 `& $Runtime -app $B -allow-app-native-extensions -console-mode script`。各终端使用同一 `$Runtime` 及对应包路径。启动 A 计算 `20 + 22`，B 保持初始结果；再在 B 计算 `10 + 7`，A 仍显示 `42`。核对不同进程、App ID、窗口和包根目录，及两个对应的扩展子进程。在 A、B 运行时执行下列只读查找。普通 Script Mode 从 A 包根目录执行。第三个实例使用旧 App 的副本，在入口加入同样的查询。两条路径均应打印 `NO_APP_PRIVATE_BINDING unknown_plugin`，旧 App 的窗口和 Tray 正常打开。

```powershell
$NoPrivate = @'
const privateExtensions = NativeExtensions.list().filter(x => x.rootKind === "app_private");
if (privateExtensions.length) throw new Error("Unexpected App private extension binding");
try {
  NativeExtensions.get("com.example.go-basic");
  throw new Error("Unexpected go-basic binding in a clean Runtime");
} catch (error) {
  if (error.code !== "unknown_plugin") throw error;
  console.log("NO_APP_PRIVATE_BINDING " + error.code);
}
'@
Push-Location $A
try {
  $ScopeCheck = Join-Path $Proof.FullName 'check-private-scope.js'
  Set-Content -LiteralPath $ScopeCheck -Value $NoPrivate -Encoding utf8NoBOM
  & $Runtime -script $ScopeCheck -console-mode script
} finally { Pop-Location }

$Legacy = Join-Path $Root 'legacy'
if (Test-Path -LiteralPath $Legacy) { throw "Case already exists: $Legacy" }
Copy-Item -LiteralPath .\examples\app-mode\basic -Destination $Legacy -Recurse
$LegacyEntry = Join-Path $Legacy 'main.js'
$LegacyScript = Get-Content -LiteralPath $LegacyEntry -Raw
Set-Content -LiteralPath $LegacyEntry -Value ($NoPrivate + "`n" + $LegacyScript) -Encoding utf8NoBOM
& $Runtime -app $Legacy -console-mode script
```

在 A 仍运行时从另一终端执行 `& $Runtime -app $A -console-mode script`，预期因缺少开发授权而拒绝。退出 A、B 和旧 App。分别用 `New-CalcCase` 按名称从 A 复制到新的用例目录，再做下列修改。写入 manifest 时使用 UTF-8 无 BOM。统一以 `& $Runtime -app $Case -allow-app-native-extensions -console-mode script` 运行，`$Case` 为用例完整路径。捕获各用例的退出码、错误和进程启动跟踪。

| 新目录 | 修改 | 预期结果 |
| --- | --- | --- |
| `no-declarations` | 删除 `nativeExtensions` 字段，保留 `native-extensions` 目录 | 带授权开关时在入口前返回 `APP_NATIVE_EXTENSIONS_UNDECLARED` |
| `undeclared-extra` | 保留原声明及 bundle，在 `native-extensions` 下将同一 bundle 复制为 `com.example.undeclared` | 拒绝额外未声明的 bundle |
| `missing-bundle` | 删除测试副本中的 `native-extensions/com.example.go-basic` | 拒绝缺失 bundle |
| `changed-executable` | 修改测试副本中的 PE 文件，保留 App 声明 | 拒绝变化的可执行文件 |
| `wrong-version` | 只把依赖 `version` 改为 `0.1.1` | 拒绝精确版本不符 |
| `wrong-target` | 把 `target` 改为 `windows-arm64` | 拒绝目标不兼容 |
| `wrong-manifest-hash` | 把 `manifestSha256` 改成 64 个 `0` | 拒绝 manifest 摘要不符 |
| `wrong-exe-hash` | 把 `executableSha256` 改成 64 个 `0` | 拒绝可执行文件摘要不符 |
| `duplicate-id` | 重复同一依赖对象 | 拒绝重复声明 |

表内负例均应在 Demo 窗口和扩展子进程出现前停止。另用**测试专用 Runtime portable 副本**验证冲突，将 A 的 V1 bundle 置于该 Runtime 根目录的 `native-extensions/com.example.go-basic`，再用该副本的 CLI 启动 A，预期 Runtime/私有声明冲突而拒绝。用同一个测试副本从普通 Script Mode 运行 [go-basic Quickstart](../../native-extensions/quickstart.js) 检查 Runtime 级扩展的正常结果。另复制 B、移除声明及私有目录，在干净 Runtime 上同时运行 A 和该副本，预期副本报告缺少 App 私有扩展，A 继续正常计算。

在支持 NTFS 备用数据流的本地卷单独做 Mark of the Web 用例。只给扩展 exe 添加 `Zone.Identifier`，并保留原始 SHA-256 pins。

```powershell
$Marked = New-CalcCase 'marked-executable'
$MarkedExe = Join-Path $Marked 'native-extensions\com.example.go-basic\native-ext-go-basic.exe'
Set-Content -LiteralPath $MarkedExe -Stream Zone.Identifier -Value @('[ZoneTransfer]', 'ZoneId=3')
$ZoneBefore = Get-Content -LiteralPath $MarkedExe -Stream Zone.Identifier -Raw
& $Runtime -app $Marked -allow-app-native-extensions -console-mode script
if ((Get-Content -LiteralPath $MarkedExe -Stream Zone.Identifier -Raw) -cne $ZoneBefore) { throw 'Zone.Identifier changed' }
```

预期包校验返回 `APP_PACKAGE_RESOURCE_INVALID`，诊断包含 `unsafe_executable` 和备用数据流。保存错误、零窗口及零扩展进程的跟踪和来源标记检查结果。使用 [Windows Native Extension 宿主夹具](../../../pkg/nativeextension/app_launch_windows_test.go) 另验执行前重查。

### W05 · 关闭、重启、单实例与失败清理

保留 A 窗口，原样再执行 A 的开发态命令。确认复用原进程和窗口，只有一个 `ready`。Explorer 也在同一路径双击两次，核对原窗口重新激活；复制到不同根目录的同 ID 包应单独实例化并再次询问授权。点击窗口关闭按钮，核对对应 runtime、宿主、窗口和 go-basic 子进程已结束。再次以原命令启动，确认新 PID、重新就绪和新计算成功。确认拒绝 Explorer 授权后，下一次仍会出现提示。

超时、取消和非零退出使用 [Windows Native Extension 宿主夹具](../../../pkg/nativeextension/app_launch_windows_test.go) 单独取证。在 Windows 上从仓库根目录执行以下命令。记录超时/取消、错误、退出与清理断言；该夹具与正常计算应用的截图分别存档。

```powershell
go test ./pkg/nativeextension -run '^TestWindowsCallApp' -count=1 -v
```

另外在创建可信窗口期间取消 Runtime，然后重新运行同一命令。记录窗口或 host 启动阶段、退出状态与各自 PID。对强制结束单独保存进程跟踪，检查 Job 所拥有的扩展子进程和 UI host 无残留。对磁盘清理，记录关闭前后本次启动创建的临时目录。强制退出可能保留本用户的 `opendesk-trusted-*` WebView2 profile 或 `OpenDesk.NativeExtension-*` 扩展快照。下一次启动分配独立目录。确认归属此次验收且对应进程退出后，再清理测试目录。

### W06 · 既有入口回归

记录 W04 与 A、B 同时运行的旧 App，检查其原有窗口和 Tray 动作。记录 W02 普通窗口对脚本的限制及 W04 Runtime 级扩展对照。在 macOS 上沿用现有 [可信窗口 Runtime API 测试](../../../tests/runtime-api/trusted-app-window.js) 的正常入口和随当前源码构建的宿主，分别记录真实运行、回归与构建证据。Linux/Windows 的 Native Extension 交叉构建证据与目标系统真实加载分开登记。

### W07 · 视觉、键盘和发行边界

在 W03 移动后的 Explorer 窗口截取默认缩放与高 DPI（例如 150%）的截图。核对标题栏、两个数值框的标签、对齐、留白、结果区、长结果换行和窄窗口布局。使用 Tab/Shift+Tab 逐项检查焦点可见，输入 `-1.5` 和 `8`，在数值框内按 Enter，预期 `6.5`。点击按钮和数值框的 Enter 键直接触发消息提交，可信窗口 CSP 的表单提交限制保持开启。对 CLI、desktop entry、UI host 和随包扩展分别记录 `Get-AuthenticodeSignature` 状态。发布者资格需对应当前分发渠道和经认证的整份发布归档。

使用 `New-CalcCase 'menu-zip'` 生成干净副本，将其内容放在 ZIP 根目录。从已安装 OpenDesk 的「菜单配置 → 添加本地入口…」提交本地 ZIP，预期拒绝包含私有扩展声明的包，且不会新增可执行菜单入口。保存拒绝截图。Windows Builder 与维护者命令交付 portable 目录。MSI/MSIX 记录为当前范围未提供。

### W08 · 可复跑记录

在独立 Windows 会话从本页声明的目录原样跑公开开发命令和所用构建命令。用另一条带 `--evidence` 的测试包运行命令复现问题，保留命令全文、工作目录、工具和实际加载进程的版本、退出码、时间戳、证据目录及缺失条件。分别标注 Demo、宿主策略、各条 portable 路径和 Windows 实窗的状态。离线 staging 和 PE 架构检查只能证明生成的包和目标架构。
