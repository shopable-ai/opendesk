# =============================================================================
#  env_fix.ps1 - Pooon-X environment self-repair tool (one-click)
#  ---------------------------------------------------------------------------
#  Purpose : fix the "微信通信组件注入失败" popup with one click.
#  Encoding: UTF-8 WITH BOM  (do NOT save without BOM, PS 5.1 requires it)
#  Log     : env_fix.log (English) next to this script.
#  Version : v1.3.11 (2026-09-18) countdown defaults + longer QR wait: every
#            interactive prompt now auto-picks its recommended answer after
#            20s of silence (Enter or no input = the default; any other
#            keypress falls back to normal typing), so a walk-away user is
#            never stuck at a question. QR-page wait cap raised 60s -> 30min
#            with an on-screen countdown and a WeChat-closed early exit; on
#            timeout an escalation menu asks [1] QR is actually visible,
#            continue (default) / [2] wait 30 more minutes / [3] quit and
#            re-run later.
#            v1.3.10 (2026-09-15) WeChat InstallPath self-heal: green/portable
#            WeChat can leave HKCU\Software\Tencent\WeChat\InstallPath empty,
#            so wcferry sdk.dll cannot locate WeChatWin.dll and the main app
#            falsely reports a version error. Step 0 now checks the value and
#            auto-writes back the real install dir (running WeChat process
#            path first, then the same lookup order as Get-WeChatInstallDir);
#            diagnose-only mode reports without writing. A valid value is
#            never touched.
#            v1.3.9 (2026-09-14) sdk.dll self-heal: step 0 verifies the
#            wcferry\sdk.dll shipped with the main app (SHA256 vs the wheel
#            RECORD baseline); missing/mismatched files force the full repair
#            flow. After the Defender whitelist (step 2) and third-party AV
#            handling (step 3), the file is re-downloaded from OSS (3
#            attempts, exact SHA256 check) and placed back; failure falls
#            back to a manual re-extract guide. Step 8 rechecks the dll.
#            v1.3.8 (2026-09-14) perfect-env shortcut is now ask-based: when
#            WeChat is logged in and the version matches, the user picks
#            [1] direct launch (default, keep the session) or [2] clean
#            re-run (full repair flow); -Clean skips the ask and forces [2].
#            v1.3.7 (2026-09-11) Find-AppExe multi-hit ranking now prefers the
#            highest version parsed from the exe file name (mtime breaks ties
#            and covers unparseable names), so an older exe copied into the
#            search scope later no longer wins over the newest build.
#            v1.3.6 (2026-09-10) perfect-env shortcut: WeChat already logged
#            in (main window present) + version OK -> keep WeChat alive, skip
#            process cleanup and go straight to launching the main app;
#            zombie WeChatAppEx no longer counts as logged in; a free port
#            10086 no longer reported as read failure; step 7 guards double
#            start. v1.3.5 (2026-09-10) Find-AppExe scope widened: also search the
#            project root and dist/build outputs (depth-bounded) so dev-machine
#            runs locate the built exe; zip layout (exe next to EnvFix) intact
#            v1.3.4 (2026-09-10) main-app locator hardened: match only the X
#            series (Pooon-X*/Pooon_X*, incl. Pooon-XT; other variants like
#            Pooon-Q excluded), pick newest on multiple hits, log candidates,
#            one-time manual path fallback (whitelist + launch share it)
#            v1.3.3 (2026-09-10) wait for the QR login page to show before
#            popping the fix tool (skip if auto-logged-in); user guide now
#            starts with "confirm QR page is visible first"
#            v1.3.2 (2026-09-10) login monitor UX: 3-min rounds with on-screen
#            countdown, early exit when WeChat is closed, Y/N extend on timeout
#            v1.3.1 (2026-09-10) login flow change: pop fix plugin right after the
#            QR page shows (no 45s scan window first); plugin is now a required
#            step, not a fallback
#            v1.3 (2026-09-10) three-scenario WeChat version ensure (OSS download
#            + silent install) + tiered third-party AV handling + disable WeChat auto update
#  Flow    : 0 diagnose (incl. sdk.dll verify: missing/mismatched -> full
#            flow; perfect env: logged in + version OK -> ask [1]
#            direct launch, default, keep session, or [2] clean re-run;
#            -Clean forces [2]) -> 1 process cleanup -> 2 Defender whitelist
#            -> 3 third-party AV (tiered) + sdk.dll restore (OSS download
#            + SHA256 check; failure -> manual re-extract guide)
#            -> 4 memory integrity
#            -> 5 WeChat version ensure (missing / mismatch / correct)
#            -> 6 login ensure (QR page + fix plugin first -> interactive login monitor)
#            -> 7 disable auto update + start main app -> 8 recheck + report
# =============================================================================

[CmdletBinding()]
param(
    # Read-only diagnosis: prints the checklist, changes nothing, no prompt.
    [switch]$DiagnoseOnly,
    # Skip the perfect-env ask and force a clean re-run (stop WeChat, full repair flow).
    [switch]$Clean
)

$ErrorActionPreference = 'Stop'

$ScriptDir           = $PSScriptRoot
$ToolsDir            = Join-Path $ScriptDir 'tools'
$FixToolExe          = Join-Path $ToolsDir 'WeChatVersionFix.exe'
$LogFile             = Join-Path $ScriptDir 'env_fix.log'
$TargetWeChatVersion = '3.9.12.51'
$WxInstallerName     = 'WeChatSetup-3.9.12.51.exe'
$WxInstallerUrl      = 'https://juxiang-download.oss-cn-hangzhou.aliyuncs.com/' + $WxInstallerName
$WxInstallerPath     = Join-Path $env:TEMP $WxInstallerName
# v1.3.9: wcferry sdk.dll self-heal assets. SHA256 baseline comes from the
# wcferry 39.5.2.0 wheel RECORD; the dll lives on the same OSS bucket as the
# WeChat installer (not channel-specific, fixed name overwrite). NOTE: the
# download staging file is kept INSIDE the app folder (see Repair-SdkDll) --
# a %TEMP% staging file gets quarantined by Defender real-time protection
# the moment it lands outside the exclusions (verified 2026-09-15).
$SdkDllRelPath       = '_internal\wcferry\sdk.dll'
$SdkDllSha256        = '831144da5f8475683d33e844c09ddf9ff1645954224b244929c96e2ad7a53dfc'
$SdkDllUrl           = 'https://juxiang-download.oss-cn-hangzhou.aliyuncs.com/wcferry/39.5.2.0/sdk.dll'

# Third-party AVs with kernel-level self protection: never force-kill (would
# fail anyway and may mark this tool as a risk program). Manual guide instead.
$StrongAvNames = @(
    '360tray','360safe','ZhuDongFangYu','360DeepGuard',
    'QQPCRTP','QQPCTray',
    'HipsTray','HipsDaemon','usysdiag',
    'kismain','kxetray','KSafeTray',
    'rsmain','ravmond','ravtray','ravtask',
    'avp','avpui','bdagent','egui','MBAMService'
)

# --------------------------------------------------------------- helpers ----
function Write-Log {
    param([string]$Message, [string]$Level = 'INFO')
    $line = '[{0}] [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
}

function Show-Title { param([string]$Text)
    Write-Host ''
    Write-Host ('=' * 58) -ForegroundColor DarkCyan
    Write-Host ('   ' + $Text) -ForegroundColor Cyan
    Write-Host ('=' * 58) -ForegroundColor DarkCyan
}

function Show-Step { param([string]$Text)
    Write-Host ''
    Write-Host ('>>> ' + $Text) -ForegroundColor Yellow
    Write-Log ('STEP ' + $Text)
}

function Show-Ok   { param([string]$Text) Write-Host ('   [OK] ' + $Text) -ForegroundColor Green }
function Show-Warn { param([string]$Text) Write-Host ('   [!]  ' + $Text) -ForegroundColor Yellow }
function Show-Fail { param([string]$Text) Write-Host ('   [X]  ' + $Text) -ForegroundColor Red }
function Show-Info { param([string]$Text) Write-Host ('        ' + $Text) -ForegroundColor Gray }

function Test-IsAdmin {
    $current   = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($current)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Locate the main program exe near this script. Only the X series matches
# (Pooon-X*.exe / Pooon_X*.exe, which also covers Pooon-XT_*); other Pooon
# variants (Pooon-Q etc.) are excluded on purpose. Search order: script dir,
# package root and project root (flat), then <project root>\dist and \build
# outputs depth-bounded (dev-machine convenience). When multiple hits, the
# highest version parsed from the file name wins (mtime breaks ties and
# covers unparseable names); if nothing is found the user may paste a path
# manually (asked once per run, result shared by whitelist + launch steps).
function Find-AppExe {
    if ($script:AppExeAsked) { return $script:AppExeResolved }
    $script:AppExeAsked = $true
    $parentDir  = Split-Path -Parent $ScriptDir
    $projectDir = if ($parentDir) { Split-Path -Parent $parentDir } else { '' }
    $hits = @()
    # 1) flat layouts: script dir / zip package root / project root
    $flatDirs = @($ScriptDir, $parentDir, $projectDir) |
                Select-Object -Unique | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
    foreach ($d in $flatDirs) {
        $found = Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue |
                 Where-Object { $_.Name -match '^Pooon[-_]X.*\.exe$' }
        if ($found) { $hits += @($found) }
    }
    # 2) dev-machine build outputs: <project root>\dist first, then \build
    if ($hits.Count -eq 0 -and $projectDir) {
        foreach ($sub in @('dist', 'build')) {
            $buildDir = Join-Path $projectDir $sub
            if (-not (Test-Path -LiteralPath $buildDir)) { continue }
            Write-Log ('Find-AppExe: searching build output dir: ' + $buildDir)
            $found = Get-ChildItem -LiteralPath $buildDir -Recurse -Depth 2 -File -ErrorAction SilentlyContinue |
                     Where-Object { $_.Name -match '^Pooon[-_]X.*\.exe$' }
            if ($found) { $hits += @($found); break }
        }
    }
    if ($hits.Count -gt 0) {
        # v1.3.7: rank by the version parsed from the file name (highest
        # wins); same-version and unparseable names fall back to mtime.
        $hits = @($hits | Sort-Object -Property @(
            @{ Expression = { $v = [version]'0.0'; if ($_.Name -match '(\d+(?:\.\d+){1,3})') { try { $v = [version]$Matches[1] } catch { } }; $v }; Descending = $true },
            @{ Expression = 'LastWriteTime'; Descending = $true }
        ))
        foreach ($h in $hits) {
            $rankText = 'none'
            if ($h.Name -match '(\d+(?:\.\d+){1,3})') { $rankText = $Matches[1] }
            Write-Log ('Find-AppExe candidate: ' + $h.FullName + ' (version=' + $rankText + ', mtime=' + $h.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') + ')')
        }
        if ($hits.Count -gt 1) { Write-Log ('Find-AppExe: multiple candidates, picking highest version: ' + $hits[0].Name) }
        $script:AppExeResolved = $hits[0].FullName
        return $script:AppExeResolved
    }
    Write-Log 'Find-AppExe: no candidate exe found near script (flat dirs + dist/build)'
    $answer = Read-ChoiceTimed -Prompt '未自动找到主程序 exe，可粘贴其完整路径后回车' -Default '' -Seconds 30
    $answer = $answer.Trim()
    if ($answer -and (Test-Path -LiteralPath $answer -PathType Leaf) -and ((Get-Item -LiteralPath $answer).Extension -ieq '.exe')) {
        Write-Log ('Find-AppExe: user provided path: ' + $answer)
        Show-Ok ('已使用手动指定的主程序：' + (Split-Path -Leaf $answer))
        $script:AppExeResolved = $answer
    } else {
        if ($answer) {
            Show-Warn '输入的路径无效，将跳过主程序相关步骤'
            Write-Log ('Find-AppExe: invalid user path: ' + $answer)
        }
        $script:AppExeResolved = $null
    }
    return $script:AppExeResolved
}

function Get-WeChatInstallDir {
    $proc = Get-Process -Name 'WeChat' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($proc -and $proc.Path) { return (Split-Path -Parent $proc.Path) }
    $keys = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($k in $keys) {
        $items = Get-ItemProperty -Path $k -ErrorAction SilentlyContinue
        foreach ($it in $items) {
            if ($it.DisplayName -match '微信|WeChat' -and $it.InstallLocation) {
                if (Test-Path -LiteralPath (Join-Path $it.InstallLocation 'WeChat.exe')) {
                    return $it.InstallLocation
                }
            }
        }
    }
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Tencent\WeChat')
        (Join-Path ${env:ProgramFiles(x86)} 'Tencent\WeChat')
        (Join-Path $env:LOCALAPPDATA 'Tencent\WeChat')
    ) | Where-Object { $_ }
    foreach ($c in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $c 'WeChat.exe')) { return $c }
    }
    # Fallback: WeChat installed in a custom folder (e.g. D:\MyApps\WeChat)
    # with no registry record. Scan fixed drives for dirs named like 微信/WeChat, up to 3 levels deep.
    $hits = @()
    foreach ($drv in ([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -eq 'Fixed' })) {
        $matchDirs = Get-ChildItem -LiteralPath $drv.RootDirectory.FullName -Directory -ErrorAction SilentlyContinue |
                     Where-Object { $_.Name -match '微信|WeChat' -and $_.Name -notmatch '企业|输入法|WXWork' }
        foreach ($d in $matchDirs) {
            $exe = Get-ChildItem -LiteralPath $d.FullName -Filter 'WeChat.exe' -Recurse -Depth 3 -ErrorAction SilentlyContinue |
                   Select-Object -First 1
            if ($exe) {
                $hits += [pscustomobject]@{ Dir = (Split-Path -Parent $exe.FullName); Version = $exe.VersionInfo.FileVersion }
            }
        }
    }
    if ($hits.Count -gt 0) {
        $target = @($hits | Where-Object { $_.Version -eq $TargetWeChatVersion })
        $pool   = if ($target.Count -gt 0) { $target } else { $hits }
        # prefer the shallowest path (closest to drive root = the real install, not a backup copy)
        return ($pool | Sort-Object { ($_.Dir -split '\\').Count } | Select-Object -First 1).Dir
    }
    return $null
}

# v1.3.10: green/portable WeChat may leave HKCU\Software\Tencent\WeChat\InstallPath
# empty or dangling, so wcferry sdk.dll cannot locate WeChatWin.dll and the main
# app falsely reports a version error. Repair = write back the real install dir
# (running WeChat process path first, then Get-WeChatInstallDir). Diagnose-only
# reports without writing; a valid value is never touched.
# Returns: 'ok' | 'repaired' | 'diag' | 'notfound' | 'failed'
function Repair-WeChatInstallPath {
    $key = 'HKCU:\Software\Tencent\WeChat'
    $cur = $null
    try {
        $k = Get-Item -LiteralPath $key -ErrorAction SilentlyContinue
        if ($k) { $cur = $k.GetValue('InstallPath', $null) }
    } catch { $cur = $null }
    if ($cur -and (Test-Path -LiteralPath $cur)) {
        Write-Log ('InstallPath OK: ' + $cur)
        return 'ok'
    }
    if ($cur) { Write-Log ('InstallPath dangling: ' + $cur) }
    else { Write-Log 'InstallPath empty or key missing' }
    $real = $null
    $proc = Get-Process -Name 'WeChat' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($proc -and $proc.Path) { $real = Split-Path -Parent $proc.Path }
    if (-not $real) { $real = Get-WeChatInstallDir }
    if (-not $real) {
        Write-Log 'InstallPath repair skipped: no WeChat install found'
        return 'notfound'
    }
    if ($DiagnoseOnly) {
        Write-Log ('InstallPath repair skipped (diagnose-only): ' + $real)
        return 'diag'
    }
    try {
        if (-not (Test-Path -LiteralPath $key)) {
            New-Item -Path $key -Force -ErrorAction Stop | Out-Null
        }
        Set-ItemProperty -LiteralPath $key -Name 'InstallPath' -Value $real -Type String -ErrorAction Stop
        $back = (Get-Item -LiteralPath $key -ErrorAction Stop).GetValue('InstallPath', $null)
        if ($back -ne $real) { throw 'read-back mismatch' }
    } catch {
        Write-Log ('InstallPath write failed: ' + $_.Exception.Message)
        return 'failed'
    }
    Write-Log ('InstallPath repaired: ' + $real)
    return 'repaired'
}

function Get-WeChatVersion {
    $dir = Get-WeChatInstallDir
    if (-not $dir) { return $null }
    $exe = Join-Path $dir 'WeChat.exe'
    if (-not (Test-Path -LiteralPath $exe)) { return $null }
    return (Get-Item -LiteralPath $exe).VersionInfo.FileVersion
}

# Stop all WeChat related processes (WeChat*.exe / WeChatAppEx). Returns count.
function Stop-WeChatProcesses {
    $targets = @(Get-Process | Where-Object {
        $_.ProcessName -match '^WeChat(\d+)?$' -or $_.ProcessName -eq 'WeChatAppEx'
    })
    foreach ($p in $targets) {
        try { Stop-Process -Id $p.Id -Force -ErrorAction Stop }
        catch { Write-Log ('Stop WeChat failed: ' + $p.ProcessName + ' - ' + $_.Exception.Message) }
    }
    if ($targets.Count -gt 0) { Start-Sleep -Seconds 2 }
    Write-Log ('WeChat processes stopped: ' + $targets.Count)
    return $targets.Count
}

# Download the WeChat installer from OSS, up to 3 attempts. Returns $true/$false.
function Get-WxInstaller {
    Show-Info '正在从服务器下载微信安装包（约 150MB），请耐心等待...'
    Write-Log ('Downloading: ' + $WxInstallerUrl)
    Remove-Item -LiteralPath $WxInstallerPath -Force -ErrorAction SilentlyContinue
    $ProgressPreference = 'SilentlyContinue'
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
    foreach ($attempt in 1..3) {
        Write-Log ("Download attempt $attempt")
        try {
            (New-Object System.Net.WebClient).DownloadFile($WxInstallerUrl, $WxInstallerPath)
            $size = (Get-Item -LiteralPath $WxInstallerPath).Length
            if ($size -gt 100MB) { return $true }
            Write-Log ("Download incomplete, size: $size")
        } catch {
            Write-Log ('Download failed: ' + $_.Exception.Message)
        }
        Start-Sleep -Seconds 3
    }
    return $false
}

# v1.3.9: compute the lowercase SHA256 of a file; $null when missing/failed.
function Get-FileSha256 {
    param([string]$Path)
    try {
        if (-not (Test-Path -LiteralPath $Path)) { return $null }
        return (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash.ToLower()
    } catch {
        Write-Log ('SHA256 compute failed: ' + $Path + ' - ' + $_.Exception.Message)
        if ($_.Exception.Message -match 'virus or potentially unwanted') {
            $script:SdkQuarantineHit = $true
            Write-Log ('Defender quarantine hit: ' + $Path)
        }
        return $null
    }
}

# v1.3.9: verify the wcferry sdk.dll inside the main app folder.
# Returns: 'ok' | 'missing' | 'mismatch' | 'no-app'
function Test-SdkDll {
    param([string]$AppExe)
    if (-not $AppExe) { return 'no-app' }
    $dll = Join-Path (Split-Path -Parent $AppExe) $SdkDllRelPath
    if (-not (Test-Path -LiteralPath $dll)) { return 'missing' }
    $hash = Get-FileSha256 -Path $dll
    if ($null -eq $hash) { return 'mismatch' }
    if ($hash -eq $SdkDllSha256) { return 'ok' }
    Write-Log ('SdkDll hash mismatch: ' + $hash)
    return 'mismatch'
}

# v1.3.9: download sdk.dll from OSS (3 attempts), verify SHA256 BEFORE
# placing it, then move into the main app folder. Returns $true/$false.
function Repair-SdkDll {
    param([string]$AppExe)
    $dll = Join-Path (Split-Path -Parent $AppExe) $SdkDllRelPath
    $dir = Split-Path -Parent $dll
    # Stage the download INSIDE the whitelisted app folder (step 2 excludes
    # the whole tree). A staging file under %TEMP% is quarantined by Defender
    # the moment it lands, before any hash check can read it.
    $tmp = Join-Path $dir 'sdk.dll.repair.tmp'
    Show-Info '正在从服务器下载微信通信组件（约 0.8MB），请稍候...'
    Write-Log ('Downloading: ' + $SdkDllUrl)
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    $ProgressPreference = 'SilentlyContinue'
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
    $ok = $false
    foreach ($attempt in 1..3) {
        Write-Log ("sdk.dll download attempt $attempt")
        try {
            (New-Object System.Net.WebClient).DownloadFile($SdkDllUrl, $tmp)
            $hash = Get-FileSha256 -Path $tmp
            if ($hash -eq $SdkDllSha256) { $ok = $true; break }
            Write-Log ('sdk.dll download hash mismatch: ' + $hash)
        } catch {
            Write-Log ('sdk.dll download failed: ' + $_.Exception.Message)
        }
        Start-Sleep -Seconds 2
    }
    if (-not $ok) {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        return $false
    }
    try {
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -Path $dir -ItemType Directory -Force | Out-Null }
        Move-Item -LiteralPath $tmp -Destination $dll -Force
        Write-Log ('sdk.dll restored: ' + $dll)
        return $true
    } catch {
        Write-Log ('sdk.dll place failed: ' + $_.Exception.Message)
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        return $false
    }
}

# Silent install (/S) + version verification. Returns $true/$false.
function Install-WxInstaller {
    Show-Info '正在静默安装，请稍候（约 1-3 分钟，期间请勿手动操作微信）...'
    try {
        $p = Start-Process -FilePath $WxInstallerPath -ArgumentList '/S' -Wait -PassThru -ErrorAction Stop
        Write-Log ('Installer exit code: ' + $p.ExitCode)
    } catch {
        Write-Log ('Installer launch failed: ' + $_.Exception.Message)
        Show-Fail '安装程序启动失败'
        return $false
    }
    $ok = Wait-Condition -Condition { (Get-WeChatVersion) -eq $TargetWeChatVersion } -TimeoutSec 120 -Hint 'WeChat version after install'
    if ($ok) { Show-Ok ('安装完成，微信版本：' + (Get-WeChatVersion)) }
    else { Show-Warn ('安装完成但未检测到目标版本 ' + $TargetWeChatVersion) }
    return $ok
}

function Get-HvciEnabled {
    $v = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity' -Name 'Enabled' -ErrorAction SilentlyContinue).Enabled
    if ($null -eq $v) { return $null }
    return ($v -eq 1)
}

function Get-TamperProtection {
    $v = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows Defender\Features' -Name 'TamperProtection' -ErrorAction SilentlyContinue).TamperProtection
    if ($null -eq $v) { return $null }
    return ($v -ne 0)
}

function Get-ExcludedPaths {
    $names = @()
    $item  = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows Defender\Exclusions\Paths' -ErrorAction SilentlyContinue
    if ($item) {
        $names = @($item.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Name })
    }
    return $names
}

function Get-ExcludedProcesses {
    $names = @()
    $item  = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows Defender\Exclusions\Processes' -ErrorAction SilentlyContinue
    if ($item) {
        $names = @($item.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Name })
    }
    return $names
}

function Get-ThirdPartyAv {
    $avNames = @('360tray','360safe','ZhuDongFangYu','360DeepGuard',
                 'QQPCRTP','QQPCTray','HipsTray','HipsDaemon','usysdiag',
                 'kismain','kxetray','KSafeTray','rsmain','ravmond','ravtray','ravtask',
                 'avp','avpui','bdagent','egui','MBAMService','savgui','navw32')
    $found = Get-Process -Name $avNames -ErrorAction SilentlyContinue |
             Select-Object -ExpandProperty ProcessName -Unique
    return @($found)
}

function Get-Port10086Busy {
    # v1.3.6: loopback bind-probe via TcpListener - locale independent (the
    # CIM "no match" error is localized on zh-CN Windows) and firewall-safe
    # (loopback only). Bind OK = port free; AddressAlreadyInUse = listening.
    $listener = $null
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 10086)
        $listener.Start()
        return $false
    } catch [System.Net.Sockets.SocketException] {
        if ($_.Exception.SocketErrorCode -eq 'AddressAlreadyInUse') { return $true }
        Write-Log ('Port 10086 probe error: ' + $_.Exception.SocketErrorCode)
        return $null
    } catch {
        Write-Log ('Port 10086 probe error: ' + $_.Exception.Message)
        return $null
    } finally {
        if ($listener) { try { $listener.Stop() } catch { } }
    }
}

# Kind: 'Paths' | 'Processes'. Returns: added | exists | failed
function Add-DefenderExclusion {
    param([string]$Kind, [string]$Value)
    $base = 'HKLM:\SOFTWARE\Microsoft\Windows Defender\Exclusions\' + $Kind
    try {
        if (-not (Test-Path -LiteralPath $base)) { New-Item -Path $base -Force | Out-Null }
        $existing = Get-ItemProperty -LiteralPath $base -Name $Value -ErrorAction SilentlyContinue
        if ($existing) { return 'exists' }
        New-ItemProperty -LiteralPath $base -Name $Value -Value 0 -PropertyType DWord | Out-Null
        return 'added'
    } catch {
        return 'failed'
    }
}

# Win32 window enumeration: detect WeChat login window / main window by class name.
function Initialize-WinEnum {
    if ('WinEnum' -as [type]) { return }
    $csharp = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WinEnum {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    public static string[] GetTopLevelClasses() {
        var list = new List<string>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            var sb = new StringBuilder(256);
            GetClassName(hWnd, sb, 256);
            var name = sb.ToString();
            if (!string.IsNullOrEmpty(name)) { list.Add(name); }
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
}
'@
    try { Add-Type -TypeDefinition $csharp } catch { Write-Log 'WinEnum Add-Type failed' }
}

# Returns: 'loggedin' (main window) | 'qr' (login window) | 'none' | 'unknown'
# v1.3.6: zombie WeChatAppEx processes no longer count as logged in (they
# often survive after WeChat quits and caused false "already logged in").
function Get-WeChatLoginState {
    try {
        $classes = @([WinEnum]::GetTopLevelClasses())
    } catch {
        return 'unknown'
    }
    if ($classes -contains 'WeChatMainWndForPC') { return 'loggedin' }
    if ($classes -contains 'WeChatLoginWndForPC') { return 'qr' }
    return 'none'
}

function Get-LoginStateText {
    param([string]$State)
    if ($State -eq 'loggedin') { return '已登录' }
    elseif ($State -eq 'qr') { return '扫码界面' }
    elseif ($State -eq 'none') { return '未运行' }
    return '未知'
}

# Poll a condition until true or timeout (seconds). Returns $true/$false.
function Wait-Condition {
    param([scriptblock]$Condition, [int]$TimeoutSec, [string]$Hint)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (& $Condition) { return $true }
        Start-Sleep -Seconds 3
        Write-Log ('waiting: ' + $Hint)
    }
    Write-Log ('timeout: ' + $Hint)
    return $false
}

# v1.3.11: prompt with a countdown default. Counts down $Seconds (default
# 20); no input -> returns $Default; Enter -> $Default; any other keypress
# falls back to a normal Read-Host so the user can type freely (paste a
# path, type N...). With redirected input (no real console) it degrades to
# a plain Read-Host. Note: the first non-Enter keypress is consumed by the
# countdown check, so the user retypes in the Read-Host.
function Read-ChoiceTimed {
    param([string]$Prompt, [string]$Default, [int]$Seconds = 20)
    $useKey = $true
    try { if ([Console]::IsInputRedirected) { $useKey = $false } } catch { $useKey = $false }
    $auto = if ($Default) { $Default } else { '跳过' }
    $autoLog = if ($Default) { $Default } else { 'skip' }
    if ($useKey) {
        $answered = $false
        for ($i = $Seconds; $i -gt 0; $i--) {
            $hit = $false
            try { $hit = [Console]::KeyAvailable } catch { $useKey = $false; break }
            if ($hit) { $answered = $true; break }
            Write-Host ("`r   {0}（{1} 秒后自动：{2}）   " -f $Prompt, $i, $auto) -NoNewline -ForegroundColor Yellow
            Start-Sleep -Milliseconds 1000
        }
        if ($useKey) {
            if (-not $answered) {
                Write-Host ''
                Write-Log ('prompt auto-default: ' + $autoLog)
                return $Default
            }
            try {
                $k = [Console]::ReadKey($true)
                if ($k.Key -eq [ConsoleKey]::Enter) {
                    Write-Host ''
                    Write-Log ('prompt Enter: default = ' + $autoLog)
                    return $Default
                }
            } catch { }
            Write-Host ''
        }
    }
    $hint = if ($Default) { '   ' + $Prompt + '（直接回车 = ' + $Default + '）' } else { '   ' + $Prompt + '（直接回车跳过）' }
    $answer = Read-Host $hint
    if ([string]::IsNullOrWhiteSpace($answer)) {
        Write-Log ('prompt empty: default = ' + $autoLog)
        return $Default
    }
    return $answer.Trim()
}

# v1.3.11: wait up to $CapMin minutes for the WeChat QR page with an
# on-screen countdown (3s poll). Early exits: auto-logged-in, or WeChat
# closed by the user (2 consecutive 'none' polls AFTER the process was
# seen once, so the slow start right after launch is not mistaken for a
# close). Returns: 'qr' | 'loggedin' | 'closed' | 'timeout'
function Wait-QrPageInteractive {
    param([int]$CapMin = 30)
    $capSec = $CapMin * 60
    $deadline = (Get-Date).AddSeconds($capSec)
    $waited = 0
    $noneStreak = 0
    $everRunning = $false
    while ((Get-Date) -lt $deadline) {
        $state = Get-WeChatLoginState
        if ($state -eq 'qr') {
            Write-Host ''
            Write-Log ('QR page up after ' + $waited + 's')
            return 'qr'
        }
        if ($state -eq 'loggedin') {
            Write-Host ''
            Write-Log ('WeChat auto-logged-in after ' + $waited + 's')
            return 'loggedin'
        }
        $proc = Get-Process -Name 'WeChat' -ErrorAction SilentlyContinue
        if ($proc) {
            $everRunning = $true
            $noneStreak = 0
        } elseif ($everRunning) {
            $noneStreak++
            if ($noneStreak -ge 2) {
                Write-Host ''
                Write-Log 'QR wait: WeChat closed by user'
                return 'closed'
            }
        }
        Start-Sleep -Seconds 3
        $waited += 3
        $min = [int][Math]::Floor($waited / 60)
        $sec = $waited % 60
        Write-Host ("`r   等待微信扫码登录页显示... 已等 {0} 分 {1:D2} 秒 / 上限 {2} 分钟   " -f $min, $sec, $CapMin) -NoNewline -ForegroundColor Cyan
        if ($waited % 30 -eq 0) { Write-Log ('waiting: WeChat QR page (' + $waited + 's)') }
    }
    Write-Host ''
    Write-Log ('QR page wait timeout: ' + $capSec + 's')
    return 'timeout'
}

# Interactive login monitor (v1.3.2): on-screen countdown instead of silent
# polling; early exit when WeChat is closed (2 consecutive 'none' polls);
# on timeout asks Y/N to extend another round instead of failing hard.
# Returns: 'loggedin' | 'closed' | 'giveup'
function Wait-LoginInteractive {
    param([int]$RoundSec = 180)
    $noneStreak = 0
    while ($true) {
        $deadline = (Get-Date).AddSeconds($RoundSec)
        $waited = 0
        while ((Get-Date) -lt $deadline) {
            $state = Get-WeChatLoginState
            if ($state -eq 'loggedin') {
                Write-Host ''
                Write-Log ('login monitor: loggedin after ' + $waited + 's')
                return 'loggedin'
            }
            if ($state -eq 'none') {
                # v1.3.6: windows gone but WeChat.exe still running is the
                # login -> main-window transition, not a close; count as
                # closed only when the WeChat process itself is gone.
                if (Get-Process -Name 'WeChat' -ErrorAction SilentlyContinue) {
                    $noneStreak = 0
                } else {
                    $noneStreak++
                    if ($noneStreak -ge 2) {
                        Write-Host ''
                        Write-Log 'login monitor: WeChat window gone (closed by user)'
                        return 'closed'
                    }
                }
            } else {
                $noneStreak = 0
            }
            Start-Sleep -Seconds 2
            $waited += 2
            Write-Host ("`r   正在监测登录... 已等待 {0} 秒 / 上限 {1} 秒   " -f $waited, $RoundSec) -NoNewline -ForegroundColor Cyan
            if ($waited % 10 -eq 0) { Write-Log ('waiting: WeChat login (' + $waited + 's)') }
        }
        Write-Host ''
        Write-Log ('login monitor round timeout: ' + $RoundSec + 's')
        $answer = Read-ChoiceTimed -Prompt '是否继续等 3 分钟？(Y=继续 / N=跳过)' -Default 'Y' -Seconds 20
        if ($answer -notmatch '^[Yy]') {
            Write-Log 'login monitor: user chose not to extend'
            return 'giveup'
        }
    }
}

# Launch a GUI app as the normal (non-elevated) user from an elevated context,
# via explorer.exe so WeChat / the main app keep the standard integrity level.
function Start-AppUnelevated {
    param([string]$FilePath)
    Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $FilePath + '"')
}

# ------------------------------------------------------------------ main ----
function Main {
    try { $Host.UI.RawUI.WindowTitle = 'Pooon-X 环境修复工具' } catch { }

    Write-Log '===== EnvFix started ====='
    Write-Log ('Mode: ' + $(if ($DiagnoseOnly) { 'diagnose-only' } else { 'full-repair' }))
    Write-Log ('OS: ' + [System.Environment]::OSVersion.VersionString)

    $isAdmin = Test-IsAdmin
    if (-not $isAdmin) {
        if (-not $DiagnoseOnly) {
            Show-Title 'Pooon-X 环境修复工具'
            Show-Warn '需要管理员权限才能修复环境，正在请求提权...'
            $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f $PSCommandPath))
            $proc = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs -Wait -PassThru
            Write-Log 'Relaunched elevated, exiting.'
            exit $proc.ExitCode
        } else {
            Show-Warn '当前不是管理员身份，部分检测项读取不到，结果仅作参考。'
        }
    }

    Show-Title 'Pooon-X 环境修复工具'
    Show-Info '（用于一键修复“注入失败”弹窗问题，重复运行安全，可随时重跑）'

    Initialize-WinEnum

    # ---------------------------------------------------- 0/8 diagnosis ----
    # v1.3.10: step 0 now also self-heals the WeChat registry InstallPath
    # (the only write here); everything else stays read-only.
    Show-Step '[0/8] 环境自检'
    Show-Info ('管理员权限 : ' + $(if ($isAdmin) { '是' } else { '否' }))
    Write-Log ('Admin = ' + $isAdmin)

    $regState = Repair-WeChatInstallPath
    if ($regState -eq 'ok') { Show-Ok '微信注册表安装路径正常' }
    elseif ($regState -eq 'repaired') { Show-Ok '微信注册表安装路径缺失，已自动补全' }
    elseif ($regState -eq 'diag') { Show-Warn '微信注册表安装路径缺失（诊断模式未修改，正式运行将自动补全）' }
    elseif ($regState -eq 'notfound') { Show-Warn '微信注册表安装路径缺失，暂未找到微信安装目录（不影响检测，安装微信后可自动补全）' }
    else { Show-Warn '微信注册表安装路径补全失败（详见日志）' }
    Write-Log ('InstallPath state: ' + $regState)

    $wxVersion = Get-WeChatVersion
    if (-not $wxVersion) {
        Show-Warn ('未检测到电脑微信（第 5 步可自动下载安装支持版本 ' + $TargetWeChatVersion + '）')
        Write-Log 'WeChat version: not found'
    } elseif ($wxVersion -eq $TargetWeChatVersion) {
        Show-Ok ('微信版本符合要求：' + $wxVersion)
        Write-Log ('WeChat version OK: ' + $wxVersion)
    } else {
        Show-Fail ('当前微信版本 ' + $wxVersion + '，与支持版本 ' + $TargetWeChatVersion + ' 不一致（第 5 步可自动下载覆盖安装）')
        Write-Log ('WeChat version mismatch: ' + $wxVersion)
    }

    $wxProcs = @(Get-Process | Where-Object {
        $_.ProcessName -match '^WeChat(\d+)?$' -or $_.ProcessName -eq 'WeChatAppEx'
    })

    $loginState = Get-WeChatLoginState
    # v1.3.6: perfect env = target version installed AND WeChat really logged
    # in (main window present). v1.3.8: this state no longer shortcuts
    # silently -- the user is asked to pick [1] direct launch (default, keep
    # the session) or [2] clean re-run (stop WeChat, full repair flow);
    # -Clean skips the ask and forces [2].
    $perfectEnv = ($wxVersion -eq $TargetWeChatVersion) -and ($loginState -eq 'loggedin')

    if ($wxProcs.Count -gt 0) {
        if ($perfectEnv) { Show-Warn ('检测到微信相关进程 ' + $wxProcs.Count + ' 个（已登录且版本符合，可选择保留会话）') }
        else { Show-Warn ('检测到微信相关进程 ' + $wxProcs.Count + ' 个（第 1 步将自动清理）') }
    } else { Show-Ok '没有残留的微信进程' }
    Write-Log ('WeChat processes: ' + $wxProcs.Count)

    Show-Info ('微信登录状态 : ' + (Get-LoginStateText $loginState))
    Write-Log ('WeChat login state: ' + $loginState + $(if ($perfectEnv) { ' (perfect env)' } else { '' }))

    $appExe = Find-AppExe
    if ($appExe) { Show-Ok ('找到主程序：' + (Split-Path -Leaf $appExe)) }
    else { Show-Warn '未找到主程序 exe（白名单将只处理微信）' }
    Write-Log ('App exe: ' + $appExe)

    # v1.3.9: verify the wcferry sdk.dll shipped with the main app. Defender
    # may quarantine it during extraction; a missing/mismatched dll would
    # crash the main app on startup, so it forces the full repair flow.
    $sdkState = Test-SdkDll -AppExe $appExe
    if ($sdkState -eq 'ok') { Show-Ok '主程序微信通信组件（sdk.dll）完整' }
    elseif ($sdkState -eq 'no-app') { Show-Warn '未找到主程序，跳过微信通信组件检查' }
    elseif ($sdkState -eq 'missing') { Show-Fail '主程序缺少微信通信组件 sdk.dll（可能被杀毒软件隔离，第 3 步后自动补装）' }
    else { Show-Fail '主程序微信通信组件 sdk.dll 校验异常（可能被杀毒软件处理过，第 3 步后自动补装）' }
    Write-Log ('SdkDll state: ' + $sdkState)
    if ($sdkState -eq 'missing' -or $sdkState -eq 'mismatch') { $perfectEnv = $false }

    $portBusy = Get-Port10086Busy
    if ($null -eq $portBusy) { Show-Warn '端口 10086 状态读取失败（不影响后续操作）' ; Write-Log 'Port 10086: unknown' }
    elseif ($portBusy) {
        if ($perfectEnv) { Show-Ok '端口 10086 已有服务监听（主程序可能已在运行）' }
        else { Show-Warn '端口 10086 正被占用（可能是程序未完全退出，第 1 步会一并清理）' }
        Write-Log 'Port 10086: busy'
    }
    else { Show-Ok '端口 10086 空闲' ; Write-Log 'Port 10086: free' }

    $exclPaths = @(Get-ExcludedPaths)
    $exclProcs = @(Get-ExcludedProcesses)
    $tp = Get-TamperProtection
    Show-Info ('Defender 已排除目录 ' + $exclPaths.Count + ' 个，已排除进程 ' + $exclProcs.Count + ' 个')
    Write-Log ('Defender exclusions: paths=' + $exclPaths.Count + ', processes=' + $exclProcs.Count)
    if ($tp) {
        Show-Warn 'Defender“篡改防护”处于开启状态，自动加白可能失败（届时会给手动步骤）'
        Write-Log 'TamperProtection: ON'
    }

    $hvci = Get-HvciEnabled
    if ($null -eq $hvci) { Show-Warn '无法读取“内存完整性”状态（系统版本较早，可忽略）' ; Write-Log 'HVCI: unknown' }
    elseif ($hvci) { Show-Warn '“内存完整性”处于开启状态，是注入失败的常见原因（第 4 步可选择关闭）' ; Write-Log 'HVCI: ON' }
    else { Show-Ok '“内存完整性”已关闭' ; Write-Log 'HVCI: OFF' }

    $avList = Get-ThirdPartyAv
    if ($avList.Count -gt 0) {
        Show-Warn ('检测到第三方杀毒软件：' + ($avList -join '、') + '（第 3 步将引导处理）')
        Write-Log ('Third-party AV: ' + ($avList -join ','))
    } else { Show-Ok '未检测到常见第三方杀毒软件' }

    if (Test-Path -LiteralPath $FixToolExe) { Show-Ok '微信版本修复插件就绪' }
    else { Show-Warn '缺少微信版本修复插件（登录环节将无法自动弹出修复，需按使用教程手动修复）' }
    Write-Log ('Fix tool exists: ' + (Test-Path -LiteralPath $FixToolExe))

    if ($DiagnoseOnly) {
        Write-Log '===== EnvFix finished (diagnose-only) ====='
        return
    }

    # v1.3.8: perfect env asks instead of silently shortcutting. Choosing
    # [2] just flips perfectEnv off -- steps 1/5/6 are idempotent, so the
    # existing full clean re-run path runs on its own afterwards.
    if ($perfectEnv) {
        if ($Clean) {
            Write-Log '-Clean given: force clean re-run through the full repair flow'
            $perfectEnv = $false
        } else {
            Show-Warn '微信已登录且版本符合，请选择本次运行方式：'
            Show-Info '  [1] 直接启动主程序（推荐；20 秒无操作自动选此项，保留当前微信会话）'
            Show-Info '  [2] 干净重走（结束微信 → 完整修复流程 → 重新扫码登录 → 启动主程序）'
            $choice = Read-ChoiceTimed -Prompt '输入 1 或 2 后回车' -Default '1' -Seconds 20
            if ($choice -eq '2') {
                Write-Log 'User chose [2] clean re-run: stop WeChat, full repair flow follows'
                $perfectEnv = $false
            } else {
                Write-Log 'User chose [1] direct launch: keep logged-in WeChat alive'
            }
        }
    }

    # ---------------------------------------------- 1/8 process cleanup ----
    Show-Step '[1/8] 清理微信/主程序进程残留'
    if ($perfectEnv) {
        Show-Ok '微信已登录且版本符合，保留微信进程，跳过本步（不中断当前会话）'
        Write-Log 'Skip process cleanup: perfect env, keep logged-in WeChat alive'
    } else {
        $targets = @(Get-Process | Where-Object {
            $_.ProcessName -match '^WeChat(\d+)?$' -or $_.ProcessName -eq 'WeChatAppEx' -or $_.ProcessName -like 'Pooon-*'
        })
        if ($targets.Count -eq 0) {
            Show-Ok '没有需要清理的进程'
        } else {
            $killed = @(); $failed = @()
            foreach ($p in $targets) {
                try { Stop-Process -Id $p.Id -Force -ErrorAction Stop; $killed += $p.ProcessName }
                catch { $failed += $p.ProcessName }
            }
            Start-Sleep -Milliseconds 1000
            if ($killed.Count -gt 0) {
                Show-Ok ('已结束进程：' + ($killed -join '、'))
                Write-Log ('Killed: ' + ($killed -join ','))
            }
            if ($failed.Count -gt 0) {
                Show-Warn ('以下进程无法结束，请在任务管理器中手动结束：' + ($failed -join '、'))
                Write-Log ('Kill failed: ' + ($failed -join ','))
            }
        }
    }

    # -------------------------------------------- 2/8 Defender whitelist ----
    Show-Step '[2/8] 将微信和主程序加入 Windows Defender 白名单'
    $addPaths = @()
    if ($appExe) { $addPaths += (Split-Path -Parent $appExe) }
    $wxDir = Get-WeChatInstallDir
    if ($wxDir) { $addPaths += $wxDir }
    else { Show-Warn '未找到微信安装目录（第 5 步安装成功后会自动补加白名单）' }
    $manualPaths = @()
    foreach ($path in @($addPaths | Select-Object -Unique)) {
        $r = Add-DefenderExclusion -Kind 'Paths' -Value $path
        if ($r -eq 'added')   { Show-Ok ('已加入目录白名单：' + $path); Write-Log ("Defender path exclusion added: $path") }
        elseif ($r -eq 'exists') { Show-Ok ('目录已在白名单：' + $path) }
        else { Show-Warn ('自动加入失败：' + $path); $manualPaths += $path }
    }
    $addProcs = @()
    if ($appExe) { $addProcs += $appExe }
    if ($wxDir)  { $addProcs += (Join-Path $wxDir 'WeChat.exe') }
    $manualProcs = @()
    foreach ($path in @($addProcs | Select-Object -Unique)) {
        $r = Add-DefenderExclusion -Kind 'Processes' -Value $path
        if ($r -eq 'added')   { Show-Ok ('已加入进程白名单：' + $path); Write-Log ("Defender process exclusion added: $path") }
        elseif ($r -eq 'exists') { Show-Ok ('进程已在白名单：' + $path) }
        else { Show-Warn ('自动加入失败：' + $path); $manualProcs += $path }
    }
    if ($manualPaths.Count -gt 0 -or $manualProcs.Count -gt 0) {
        Show-Warn '以下项目请手动加入白名单：Windows 安全中心 → 病毒和威胁防护 → 管理设置 → 添加或删除排除项 → 添加排除项'
        foreach ($p in $manualPaths) { Show-Info ('   文件夹 : ' + $p) }
        foreach ($p in $manualProcs) { Show-Info ('   进程   : ' + $p) }
    }
    if ($tp) {
        Show-Info '提示：若“添加排除项”是灰色的，请先在“病毒和威胁防护 → 管理设置”中关闭“篡改防护”，再重跑本工具。'
    }

    # --------------------------------- 3/8 third-party AV (tiered handling) ----
    Show-Step '[3/8] 第三方杀毒软件处理'
    $avList = @(Get-ThirdPartyAv)
    if ($avList.Count -eq 0) {
        Show-Ok '未检测到第三方杀毒软件，跳过本步'
    } else {
        $avStrong = @($avList | Where-Object { $StrongAvNames -contains $_ })
        $avLight  = @($avList | Where-Object { $StrongAvNames -notcontains $_ })
        Show-Warn ('检测到第三方杀毒软件：' + ($avList -join '、'))
        Write-Log ('Third-party AV: ' + ($avList -join ','))
        $manualAv = @()
        if ($avLight.Count -gt 0) {
            $answer = Read-ChoiceTimed -Prompt '是否尝试自动结束其中的轻量杀软进程？(Y=尝试 / N=跳过)' -Default 'Y' -Seconds 20
            if ($answer -eq 'Y' -or $answer -eq 'y') {
                foreach ($name in $avLight) {
                    Write-Log ("AV stop attempt: $name")
                    try {
                        Get-Process -Name $name -ErrorAction Stop | Stop-Process -Force -ErrorAction Stop
                    } catch {
                        Write-Log ("AV stop failed: $name - " + $_.Exception.Message)
                    }
                    Start-Sleep -Seconds 5
                    $still = @(Get-Process -Name $name -ErrorAction SilentlyContinue)
                    if ($still.Count -eq 0) {
                        Show-Ok ('已结束进程：' + $name)
                        Write-Log ("AV stopped: $name")
                    } else {
                        Show-Warn ('进程 ' + $name + ' 无法结束（可能被自我保护拦截或看门狗自动重启）')
                        $manualAv += $name
                    }
                }
            } else {
                $manualAv += $avLight
                Write-Log 'User skipped light AV stop'
            }
        }
        $manualAv += $avStrong
        if ($manualAv.Count -gt 0) {
            Show-Info ('需要手动处理的杀毒软件：' + (@($manualAv | Select-Object -Unique) -join '、'))
            Show-Info '  方法一：托盘图标右键 → 退出（若提示需先关闭“自我保护”，按其提示操作）'
            Show-Info '  方法二：在该软件的“信任区 / 白名单”中添加上文微信目录和主程序目录'
            Show-Info '  （重点保护对象：主程序目录内的 wcferry\sdk.dll，曾被杀毒软件误报隔离）'
            Show-Info '  处理完成后建议重新运行本工具复查'
        } else {
            Show-Ok '第三方杀软已全部处理完成'
        }
    }

    # v1.3.9: restore the wcferry sdk.dll now -- the Defender whitelist
    # (step 2) and the third-party AV handling above are both done, so a
    # restored file will not be quarantined again. OSS download + SHA256
    # check; failure falls back to a manual re-extract guide.
    if ($sdkState -eq 'missing' -or $sdkState -eq 'mismatch') {
        Show-Info '开始修复主程序微信通信组件（sdk.dll）...'
        $repaired = Repair-SdkDll -AppExe $appExe
        if ($repaired) {
            Show-Ok '微信通信组件（sdk.dll）已恢复'
            $sdkState = 'ok'
        } else {
            Show-Fail '微信通信组件（sdk.dll）自动恢复失败'
            if ($script:SdkQuarantineHit) {
                Show-Warn '检测到杀毒软件仍在拦截组件文件（常见原因如下）：'
                Show-Info '  第 2 步加白名单时的授权窗口若点了“否”，白名单不会生效。'
                Show-Info '  请重新运行本工具，弹出授权窗口时务必点“是”，再试一次。'
            }
            Show-Warn '手动修复方法：退出杀毒软件后，右键安装包 zip 全部解压，'
            Show-Info '  用解压出的新文件夹整体覆盖当前程序目录，再重新运行本工具。'
            Write-Log 'SdkDll auto repair failed, manual re-extract guide shown'
        }
    }

    # --------------------------------------------- 4/8 memory integrity ----
    Show-Step '[4/8] 内存完整性（内核隔离）检查'
    $hvci = Get-HvciEnabled
    if ($null -eq $hvci) {
        Show-Warn '无法读取内存完整性状态（系统版本较早），跳过本步'
    } elseif (-not $hvci) {
        Show-Ok '内存完整性已关闭，无需处理'
    } else {
        Show-Warn '内存完整性当前为“开启”，这是导致注入失败的最常见原因之一。'
        Show-Info '关闭后需重启电脑才生效；以后可在 Windows 安全中心 → 设备安全性 → 内核隔离 中重新开启。'
        $answer = Read-ChoiceTimed -Prompt '是否现在关闭内存完整性？(Y=关闭 / N=跳过)' -Default 'Y' -Seconds 20
        if ($answer -eq 'Y' -or $answer -eq 'y') {
            try {
                $key = 'HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity'
                New-Item -Path $key -Force | Out-Null
                New-ItemProperty -LiteralPath $key -Name 'Enabled' -Value 0 -PropertyType DWord -Force | Out-Null
                Show-Ok '已关闭内存完整性，全部修复完成后请重启电脑生效'
                Write-Log 'HVCI disabled by user confirmation'
                $script:NeedReboot = $true
            } catch {
                Show-Fail '自动关闭失败，请手动操作：Windows 安全中心 → 设备安全性 → 内核隔离 → 内存完整性 → 关闭'
                Write-Log 'HVCI disable failed: ' + $_.Exception.Message
            }
        } else {
            Show-Info '保持现状，跳过本步'
        }
    }

    # ------------------------------------- 5/8 WeChat version ensure ----
    Show-Step '[5/8] 微信版本保障（未安装 / 版本不符 / 已符合 三场景自动处理）'
    $wxVersion = Get-WeChatVersion
    $installedNow = $false
    if ($wxVersion -eq $TargetWeChatVersion) {
        Show-Ok ('微信版本 ' + $wxVersion + ' 符合要求，跳过本步')
        Write-Log 'WeChat version OK, skip version ensure flow'
    } else {
        if ($wxVersion) { Show-Warn ('当前微信版本：' + $wxVersion + '（支持版本：' + $TargetWeChatVersion + '）') }
        else { Show-Warn ('未检测到已安装的微信（支持版本：' + $TargetWeChatVersion + '）') }
        Show-Info '将自动从服务器下载适配版本安装包（约 150MB）并安装。'
        if ($wxVersion) { Show-Info '覆盖安装不会影响聊天记录（数据保存在“文档\WeChat Files”）。' }
        $answer = Read-ChoiceTimed -Prompt '是否继续下载并安装适配版本微信？(Y=继续 / N=跳过)' -Default 'Y' -Seconds 20
        if ($answer -eq 'Y' -or $answer -eq 'y') {
            if ($wxVersion) {
                Show-Info '正在结束微信相关进程...'
                Stop-WeChatProcesses | Out-Null
            }
            if (Get-WxInstaller) {
                Show-Ok ('安装包下载完成：' + $WxInstallerName)
                if (Install-WxInstaller) {
                    $installedNow = $true
                } else {
                    Show-Warn '自动安装后仍未检测到目标版本（覆盖降级可行性待实测）'
                }
            } else {
                Show-Fail '安装包下载失败（网络问题或服务器不可用），请稍后重跑本工具'
            }
        } else {
            Show-Info '已跳过自动下载安装'
        }
        Remove-Item -LiteralPath $WxInstallerPath -Force -ErrorAction SilentlyContinue
    }
    if ($installedNow) {
        # new install done: stop any auto-started (elevated) WeChat, then whitelist the new dir
        Stop-WeChatProcesses | Out-Null
        $newDir = Get-WeChatInstallDir
        if ($newDir) {
            $r1 = Add-DefenderExclusion -Kind 'Paths' -Value $newDir
            $r2 = Add-DefenderExclusion -Kind 'Processes' -Value (Join-Path $newDir 'WeChat.exe')
            if ($r1 -ne 'failed' -and $r2 -ne 'failed') { Show-Ok ('已将新安装的微信目录加入 Defender 白名单：' + $newDir) }
            else { Show-Warn '新安装的微信目录自动加白失败，可重跑本工具或在安全中心手动添加' }
            Write-Log ("Whitelisted new install dir: $newDir (paths=$r1, processes=$r2)")
        } else {
            Show-Warn '未能定位新安装的微信目录，请重跑本工具补加白名单'
        }
    }
    if ((Get-WeChatVersion) -ne $TargetWeChatVersion) {
        Show-Info '微信版本仍不符合时的手动方案：控制面板卸载微信 → 安装 ' + $TargetWeChatVersion + ' 版本（安装包见使用教程或咨询客服）。'
        Show-Info '卸载不影响“文档\WeChat Files”聊天记录，如不放心可先备份该文件夹。'
    }

    # ------------------------------------------------ 6/8 login ensure ----
    Show-Step '[6/8] 登录保障（修复插件 + 扫码登录）'
    $script:LoginOk = $false
    $loginState = Get-WeChatLoginState
    if ($loginState -eq 'loggedin') {
        Show-Ok '微信已处于登录状态，跳过本步'
        Write-Log 'WeChat already logged in, skip login flow'
        $script:LoginOk = $true
    } else {
        $wxDir = Get-WeChatInstallDir
        $wxExe = if ($wxDir) { Join-Path $wxDir 'WeChat.exe' } else { $null }
        if (-not $wxExe -or -not (Test-Path -LiteralPath $wxExe)) {
            Show-Fail '仍未找到微信安装目录，无法进入登录流程，请重跑本工具'
            Write-Log 'Login flow aborted: WeChat.exe not found'
        } else {
            # launch WeChat to the QR scan page (non-elevated via explorer)
            Show-Ok '正在自动打开微信扫码登录页面...'
            Write-Log ('Launching WeChat: ' + $wxExe)
            Start-AppUnelevated -FilePath $wxExe
            # v1.3.11: wait up to 30 min for the QR page (on-screen countdown,
            # WeChat-closed early exit); timeout pops an escalation menu.
            $proceedLogin = $false
            while ($true) {
                $qrResult = Wait-QrPageInteractive -CapMin 30
                if ($qrResult -eq 'qr') { $proceedLogin = $true; break }
                if ($qrResult -ne 'timeout') { break }
                Show-Warn '等待 30 分钟仍未看到微信扫码登录页。'
                Show-Info '  [1] 二维码其实已经显示，继续弹出修复插件并扫码（推荐）'
                Show-Info '  [2] 再等 30 分钟（微信启动较慢 / 刚才没注意到）'
                Show-Info '  [3] 退出本工具，稍后重新运行'
                $esc = Read-ChoiceTimed -Prompt '选择 1 / 2 / 3 后回车' -Default '1' -Seconds 20
                Write-Log ('QR wait escalation: ' + $esc)
                if ($esc -eq '2') { continue }
                if ($esc -eq '3') { break }
                $proceedLogin = $true
                break
            }
            if ($qrResult -eq 'loggedin') {
                Show-Ok '微信已自动登录，跳过修复插件与扫码'
                Write-Log 'WeChat auto-logged-in after launch, skip fix tool and scan'
                $script:LoginOk = $true
            } elseif ($qrResult -eq 'closed') {
                Show-Warn '检测到微信已被关闭，已跳过登录流程；请重新打开微信完成登录后重新运行本工具'
                Write-Log 'QR wait: WeChat closed by user, skip login flow'
            } elseif ($proceedLogin) {
                if ($qrResult -eq 'timeout') { Show-Ok '按用户确认：二维码已显示，继续登录流程' }
                else { Show-Ok '微信扫码登录页已就绪' }
                # pop the fix plugin (do NOT let the user scan first):
                # if the QR login is blocked by the server version check, the plugin
                # fixes it and refreshes the QR; then the user scans and logs in.
                if (Test-Path -LiteralPath $FixToolExe) {
                    Show-Info '即将弹出“跳过低版本”修复插件（需管理员授权），请按以下顺序操作：'
                    Show-Info '  1) 先确认微信扫码登录页已打开、二维码已显示（未显示请稍等几秒再操作）'
                    Show-Info '  2) 在修复插件窗口中点击【开始修复低版本】'
                    Show-Info '  3) 等待插件界面提示【修复完成、二维码刷新完成】后，再扫码登录'
                    Write-Log 'Launching WeChatVersionFix tool (RunAs, after QR page confirmed)'
                    try {
                        Start-Process -FilePath $FixToolExe -Verb RunAs -Wait
                        Write-Log 'WeChatVersionFix tool closed'
                    } catch {
                        Show-Fail ('启动修复插件失败，请手动右键“以管理员身份运行”：' + $FixToolExe)
                        Write-Log 'WeChatVersionFix launch failed: ' + $_.Exception.Message
                    }
                } else {
                    Show-Info '未找到修复插件，若扫码后提示版本过低，请按使用教程手动修复。'
                }
                Show-Info '正在监测登录状态：请用手机微信扫码，并在手机上点击【登录】...'
                $loginResult = Wait-LoginInteractive -RoundSec 180
                if ($loginResult -eq 'loggedin') {
                    Show-Ok '微信登录成功'
                    Write-Log 'WeChat login detected'
                    $script:LoginOk = $true
                } elseif ($loginResult -eq 'closed') {
                    Show-Warn '检测到微信已被关闭，请重新打开微信完成扫码登录，然后重新运行本工具'
                    Write-Log 'WeChat closed during login monitor'
                } else {
                    Show-Warn '未检测到微信登录成功，请手动完成扫码登录后重新运行本工具'
                    Write-Log 'WeChat login detection gave up by user'
                }
            } else {
                Show-Warn '已按选择退出登录流程；请稍后重新运行本工具'
                Write-Log 'QR wait: user chose to quit, skip login flow'
            }
        }
    }

    # ---------------------- 7/8 disable WeChat auto update + start app ----
    Show-Step '[7/8] 禁用微信自动升级 + 启动主程序'
    $wxDir = Get-WeChatInstallDir
    if ($wxDir) {
        # rename WeChatUpdate.exe so WeChat cannot auto-upgrade itself (validity TBD, logged)
        $wxUpdate = Join-Path $wxDir 'WeChatUpdate.exe'
        if (Test-Path -LiteralPath $wxUpdate) {
            try {
                Rename-Item -LiteralPath $wxUpdate -NewName 'WeChatUpdate.exe.bak' -ErrorAction Stop
                Show-Ok '已禁用微信自动升级（WeChatUpdate.exe 已改名备份）'
                Write-Log 'WeChatUpdate.exe renamed to .bak'
            } catch {
                Show-Warn '禁用微信自动升级失败（不影响其他修复项）'
                Write-Log ('WeChatUpdate rename failed: ' + $_.Exception.Message)
            }
        } else {
            Show-Info '未发现微信升级组件，无需处理'
        }
    } else {
        Show-Warn '未找到微信安装目录，跳过自动升级禁用'
    }

    if (-not $script:LoginOk) {
        Show-Warn '微信未登录，跳过主程序启动（请先完成扫码登录，再重跑本工具或手动启动）'
    } else {
        $appExe = Find-AppExe
        if (-not $appExe) {
            Show-Info '未找到主程序，请手动打开'
            Write-Log 'Main app not found at step 7'
        } else {
            # v1.3.6: do not start a second instance - if port 10086 is
            # already listening (or port state unknown but an app process
            # exists), the main app is up: skip launching.
            $alreadyRunning = $false
            $portBusy = Get-Port10086Busy
            if ($portBusy) { $alreadyRunning = $true }
            elseif ($null -eq $portBusy) {
                if (@(Get-Process | Where-Object { $_.ProcessName -like 'Pooon-*' }).Count -gt 0) { $alreadyRunning = $true }
            }
            if ($alreadyRunning) {
                Show-Ok '主程序已在运行，跳过重复启动'
                Write-Log 'Main app already running, skip launch'
            } else {
                Show-Info '正在自动启动主程序...'
                Start-AppUnelevated -FilePath $appExe
                Show-Ok ('主程序已启动：' + (Split-Path -Leaf $appExe))
                Write-Log ('Main app launched: ' + $appExe)
            }
        }
    }

    # ---------------------------------------------- 8/8 recheck + report ----
    Show-Step '[8/8] 修复结果复检'

    $wxVersion = Get-WeChatVersion
    if ($wxVersion -eq $TargetWeChatVersion) { Show-Ok ('微信版本：' + $wxVersion) ; Write-Log ('Recheck WeChat version OK: ' + $wxVersion) }
    elseif ($wxVersion) { Show-Warn ('微信版本仍为：' + $wxVersion) ; Write-Log ('Recheck WeChat version: ' + $wxVersion) }
    else { Show-Warn '仍未检测到微信' ; Write-Log 'Recheck WeChat version: not found' }

    $loginState = Get-WeChatLoginState
    if ($loginState -eq 'loggedin') { Show-Ok '微信登录状态：已登录' ; Write-Log 'Recheck login: loggedin' }
    else { Show-Warn ('微信登录状态：' + (Get-LoginStateText $loginState)) ; Write-Log ('Recheck login: ' + $loginState) }

    $portBusy = Get-Port10086Busy
    if ($null -eq $portBusy) { Show-Warn '端口 10086 状态未知' ; Write-Log 'Recheck port 10086: unknown' }
    elseif ($portBusy) { Show-Ok '端口 10086 已有服务监听（主程序服务运行中）' ; Write-Log 'Recheck port 10086: listening (main app up)' }
    else { Show-Ok '端口 10086 空闲' ; Write-Log 'Recheck port 10086: free' }

    # v1.3.9: recheck the wcferry sdk.dll for the final report.
    $sdkRecheck = Test-SdkDll -AppExe $appExe
    if ($sdkRecheck -eq 'ok') { Show-Ok '微信通信组件（sdk.dll）：完整' ; Write-Log 'Recheck sdk.dll: ok' }
    elseif ($sdkRecheck -eq 'no-app') { Show-Warn '微信通信组件（sdk.dll）：未找到主程序，跳过复查' ; Write-Log 'Recheck sdk.dll: no-app' }
    elseif ($sdkRecheck -eq 'missing') { Show-Fail '微信通信组件（sdk.dll）：仍缺失（请按上文指引重新解压安装包）' ; Write-Log 'Recheck sdk.dll: missing' }
    else { Show-Fail '微信通信组件（sdk.dll）：校验异常（请按上文指引重新解压安装包）' ; Write-Log 'Recheck sdk.dll: mismatch' }

    $exclPaths = @(Get-ExcludedPaths)
    $exclProcs = @(Get-ExcludedProcesses)
    Show-Info ('Defender 白名单：目录 ' + $exclPaths.Count + ' 个，进程 ' + $exclProcs.Count + ' 个')

    $hvci = Get-HvciEnabled
    if ($hvci) { Show-Warn '内存完整性仍为开启（可用第 4 步关闭并重启）' } else { Show-Ok '内存完整性：关闭' }

    Show-Step '修复报告'
    Show-Info ('本次运行日志已保存：' + $LogFile)
    Show-Info '日常使用顺序：先打开微信并登录，再启动本程序（本工具已自动处理）。'
    if ($script:NeedReboot) { Show-Warn '本次修改了“内存完整性”，请重启电脑后再使用本程序。' }
    if ($wxVersion -ne $TargetWeChatVersion) {
        Show-Info '微信版本与支持版本不一致时，重新运行本工具将再次给出自动下载安装流程。'
    }
    Write-Log '===== EnvFix finished ====='
}

try {
    Main
} catch {
    Write-Log ('ERROR: ' + $_.Exception.Message)
    Write-Host ''
    Show-Fail ('执行过程中出现异常：' + $_.Exception.Message)
    Show-Info ('详细信息见日志：' + $LogFile)
    Write-Log '===== EnvFix aborted ====='
} finally {
    if (-not $DiagnoseOnly) {
        Read-Host '按回车键关闭本窗口' | Out-Null
    }
}