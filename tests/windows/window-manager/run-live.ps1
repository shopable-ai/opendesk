param(
  [string]$OpenDeskPath = ".\dist\opendesk.exe",
  [string]$FixturePath = ".\.runtime\tests\windows-compat\window-fixture.exe"
)

$ErrorActionPreference = "Stop"
$evidenceDir = ".runtime/tests/windows-compat"
New-Item -ItemType Directory -Force -Path $evidenceDir | Out-Null

if (-not (Test-Path -LiteralPath $OpenDeskPath)) {
  throw "OpenDesk runtime was not found at $OpenDeskPath"
}
if (-not (Test-Path -LiteralPath $FixturePath)) {
  throw "Windows fixture was not found at $FixturePath"
}

$environment = [ordered]@{
  schemaVersion = 1
  osVersion = [Environment]::OSVersion.VersionString
  architecture = $env:PROCESSOR_ARCHITECTURE
  runnerOS = $env:RUNNER_OS
  runnerName = $env:RUNNER_NAME
  githubSHA = $env:GITHUB_SHA
  githubRunId = $env:GITHUB_RUN_ID
  recordedAt = [DateTime]::UtcNow.ToString("o")
}
$environment | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath "$evidenceDir/environment.json" -Encoding UTF8

function Start-WindowFixture {
  param(
    [Parameter(Mandatory = $true)][string]$Title,
    [int]$CloseDelayMS = 0,
    [Parameter(Mandatory = $true)][string]$LogStem
  )
  $stdout = Join-Path $evidenceDir "$LogStem.stdout.log"
  $stderr = Join-Path $evidenceDir "$LogStem.stderr.log"
  return Start-Process -FilePath $FixturePath `
    -ArgumentList @("--title", $Title, "--close-delay-ms", "$CloseDelayMS") `
    -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
}

function Stop-WindowFixture {
  param([System.Diagnostics.Process]$Process)
  if ($null -eq $Process) { return }
  try {
    $Process.Refresh()
    if (-not $Process.HasExited) {
      Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
      Wait-Process -Id $Process.Id -Timeout 5 -ErrorAction SilentlyContinue
    }
  } catch {
    # Cleanup must not hide the primary test result.
  }
}

function Invoke-OpenDeskContract {
  param(
    [Parameter(Mandatory = $true)][string]$Script,
    [Parameter(Mandatory = $true)][string]$LogName,
    [Parameter(Mandatory = $true)][string]$PassMarker
  )
  $logPath = Join-Path $evidenceDir $LogName
  & $OpenDeskPath -script $Script -console-mode script *>&1 | Tee-Object -FilePath $logPath
  $exitCode = $LASTEXITCODE
  if ($exitCode -ne 0) {
    throw "OpenDesk contract $Script failed with exit code $exitCode"
  }
  if (-not (Select-String -LiteralPath $logPath -SimpleMatch $PassMarker -Quiet)) {
    throw "OpenDesk contract $Script ended before $PassMarker"
  }
}

$runSuffix = if ([string]::IsNullOrWhiteSpace($env:GITHUB_RUN_ID)) { [Guid]::NewGuid().ToString("N") } else { $env:GITHUB_RUN_ID }
$normalTitle = "OpenDesk-Window-Fixture-$runSuffix"
$hungTitle = "OpenDesk-Hung-Window-Fixture-$runSuffix"
$ambiguousTitle = "OpenDesk-Ambiguous-Window-Fixture-$runSuffix"

$normal = $null
$hung = $null
$ambiguousA = $null
$ambiguousB = $null
$status = "failed"
$failure = $null

try {
  $normal = Start-WindowFixture -Title $normalTitle -CloseDelayMS 0 -LogStem "fixture-normal"
  $hung = Start-WindowFixture -Title $hungTitle -CloseDelayMS 10000 -LogStem "fixture-hung"
  Start-Sleep -Milliseconds 500

  $env:OPENDESK_WINDOW_FIXTURE_TITLE = $normalTitle
  $env:OPENDESK_WINDOW_FIXTURE_PID = [string]$normal.Id
  $env:OPENDESK_WINDOW_HUNG_TITLE = $hungTitle
  $env:OPENDESK_WINDOW_HUNG_PID = [string]$hung.Id
  if (-not ('FixturePhysicalBounds' -as [type])) {
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class FixturePhysicalBounds {
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, [Out] int[] rect);
  public static string Read(IntPtr hwnd) {
    if (hwnd == IntPtr.Zero) throw new InvalidOperationException("Fixture is missing");
    var previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
    if (previous == IntPtr.Zero) throw new InvalidOperationException("Cannot enable per-monitor DPI awareness");
    try {
      var edit = FindWindowEx(hwnd, IntPtr.Zero, "EDIT", null);
      var r = new int[4];
      if (!GetWindowRect(edit, r)) throw new InvalidOperationException("Fixture EDIT is missing");
      return String.Join(",", r[0], r[1], r[2] - r[0], r[3] - r[1]);
    } finally { SetThreadDpiAwarenessContext(previous); }
  }
}
'@
  }
  $env:OPENDESK_WINDOW_EDIT_PHYSICAL = [FixturePhysicalBounds]::Read($normal.MainWindowHandle)
  Invoke-OpenDeskContract -Script "tests/runtime-api/windows-uia-physical.js" -LogName "window-uia-physical.log" -PassMarker "WINDOW_UIA_PHYSICAL_PASS"
  Invoke-OpenDeskContract -Script "tests/runtime-api/windows-window-polling.js" -LogName "window-runtime-polling.log" -PassMarker "WINDOW_MANAGER_POLLING_PASS"
  Invoke-OpenDeskContract -Script "tests/runtime-api/windows-window-live.js" -LogName "window-runtime-live.log" -PassMarker "WINDOW_MANAGER_LIVE_PASS"

  Stop-WindowFixture -Process $normal
  $normal = $null
  Stop-WindowFixture -Process $hung
  $hung = $null

  $ambiguousA = Start-WindowFixture -Title $ambiguousTitle -CloseDelayMS 0 -LogStem "fixture-ambiguous-a"
  $ambiguousB = Start-WindowFixture -Title $ambiguousTitle -CloseDelayMS 0 -LogStem "fixture-ambiguous-b"
  Start-Sleep -Milliseconds 500
  $env:OPENDESK_WINDOW_AMBIGUOUS_TITLE = $ambiguousTitle
  Invoke-OpenDeskContract -Script "tests/runtime-api/windows-window-ambiguity.js" -LogName "window-runtime-ambiguity.log" -PassMarker "WINDOW_MANAGER_AMBIGUITY_PASS"

  $normal = Start-WindowFixture -Title $normalTitle -LogStem "app-normal"
  $hung = Start-WindowFixture -Title $hungTitle -CloseDelayMS 5000 -LogStem "app-slow"
  $env:OPENDESK_WINDOW_FIXTURE_PID = [string]$normal.Id
  $env:OPENDESK_WINDOW_HUNG_PID = [string]$hung.Id
  Start-Sleep -Milliseconds 500
  Invoke-OpenDeskContract -Script "tests/runtime-api/windows-app-graceful.js" -LogName "app-graceful.log" -PassMarker "WINDOWS_APP_GRACEFUL_PASS"
  if (-not $hung.WaitForExit(6500) -or $hung.ExitCode -ne 0) {
    throw "The slow fixture did not finish processing WM_CLOSE after timeout"
  }

  $status = "passed"
} catch {
  $failure = $_.Exception.Message
  throw
} finally {
  Stop-WindowFixture -Process $normal
  Stop-WindowFixture -Process $hung
  Stop-WindowFixture -Process $ambiguousA
  Stop-WindowFixture -Process $ambiguousB

  $summary = [ordered]@{
    schemaVersion = 1
    suite = "windows-window-manager-hosted-live"
    status = $status
    normalTitle = $normalTitle
    hungTitle = $hungTitle
    ambiguousTitle = $ambiguousTitle
    failure = $failure
    environment = $environment
    recordedAt = [DateTime]::UtcNow.ToString("o")
  }
  $summary | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath "$evidenceDir/window-manager-summary.json" -Encoding UTF8
}

Write-Host "WINDOW_MANAGER_HOSTED_LIVE_PASS"
