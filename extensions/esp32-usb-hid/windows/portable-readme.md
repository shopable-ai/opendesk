# OpenDesk ESP32 USB HID Windows x64 快速开始

准备 Windows x64 本地控制台、一块已配置的板和独占 USB 连接。草稿夹具需要 Python 3.11 或以上。该组合包需配合另行取得的可信签名 MI_02 WinUSB 驱动包。

## 校验与安装

从可信发布渠道取得组合 ZIP 和独立的 `build.json`。把两个文件放在同一目录，从该目录运行 PowerShell。

```powershell
$Build = Get-Content -Raw .\build.json | ConvertFrom-Json
$Zip = Join-Path $PWD $Build.portable.archive
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $Zip).Hash -ne $Build.portable.sha256) { throw '组合包摘要不匹配' }
$Install = Join-Path $PWD 'opendesk-esp32-verified'
if (Test-Path -LiteralPath $Install) { throw '请选择一个新的解压目录' }
Expand-Archive -LiteralPath $Zip -DestinationPath $Install
foreach ($File in $Build.portable.files.PSObject.Properties) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Install $File.Name)).Hash -ne $File.Value) { throw "摘要不匹配 $($File.Name)" }
}
Set-Location -LiteralPath $Install
```

管理员将板卡的 MI_02 接口绑定到受信驱动包提供的 WinUSB 服务。MI_00 键盘及 MI_01 鼠标继续使用系统 HID。已使用过的板由维护者完成原账本的高水位审阅和交接。新板在首次 USB 调用前准备独立私有账本。从**解包根目录**运行状态示例。

```powershell
.\opendesk.exe -script .\status.js -console-mode script
```

## 草稿夹具

含 `draft-fixture.exe` 的组合包可使用预编译夹具。保留从可信回执读取的 `$Build`，切到 US 键盘并运行零键预检。

```powershell
$FixtureSha = $Build.portable.files.'draft-fixture.exe'
py -3 -B .\examples\esp32-usb-hid\windows\run.py --runtime .\opendesk.exe --fixture .\draft-fixture.exe --fixture-sha256 $FixtureSha
```

获准执行实际按键后，在独占本地夹具中给命令追加 `--send-keys`，预期草稿为 `abc`。微软拼音中文模式且支持 Win32 IMM 组合消息时，追加 `--profile pinyin` 先预检，再按需追加 `--send-keys`，预期草稿为「你」。保持夹具在前台，打开 runner 输出目录的整窗截图复核。夹具无发送控件。

## 停止后的独立对账

草稿结果未知、取消或读回不一致时，停止输入并保留本次证据目录。在同一 Windows 账户下读取原账本，命令不打开 USB 设备，也不增加序号。

```powershell
$Review = New-Item -ItemType Directory -Path (Join-Path $PWD ('.runtime/tests/esp32-usb-hid/reconcile-' + [guid]::NewGuid())) -Force
$Extension = '.\native-extensions\org.opendesk.esp32-usb-hid\bin\esp32-usb-hid.exe'
& $Extension ledger inspect 2>&1 | Tee-Object (Join-Path $Review.FullName 'ledger-before.log')
```

需查设备的释放和空闲状态时，经现场授权后执行下面两行。`status.js` 只发设备查询，会按协议推进序列。未决时，它打印含可得状态的 `unknown` 后以失败退出。保留输出，核对同一设备身份、执行序列和空闲状态。用最终账本快照及原始应用读回、Raw Input 审阅未决记录。对账期间禁止重发按键。

```powershell
.\opendesk.exe -script .\status.js -console-mode script -log-dir (Join-Path $Review.FullName 'runtime') 2>&1 | Tee-Object (Join-Path $Review.FullName 'device.log')
& $Extension ledger inspect 2>&1 | Tee-Object (Join-Path $Review.FullName 'ledger-after.log')
```
