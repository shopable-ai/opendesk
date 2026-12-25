#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OpenDesk,
    [Parameter(Mandatory)][string]$OutputPath,
    [string]$Compiler = 'g++.exe',
    [switch]$Review
)
$ErrorActionPreference = 'Stop'
$builder = (Resolve-Path -LiteralPath $OpenDesk).Path
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
if (Test-Path -LiteralPath $output) { throw "Output already exists: $output" }
$app = Split-Path -Parent $PSScriptRoot
$policy = '.release/app-mode-runtime-files.txt'
$files = @(Get-Content -LiteralPath (Join-Path $app $policy) | Where-Object {
    $_ -and $_ -notmatch '^(#|bin/macos/)'
})
$stage = Join-Path ([IO.Path]::GetTempPath()) ('opendesk-recorder-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $stage
try {
    foreach ($item in $files) {
        if ($item -match '(^[\\/]|:|(^|[\\/])\.\.([\\/]|$))') { throw "Invalid release path: $item" }
        $dest = Join-Path $stage $item
        $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
        Copy-Item -LiteralPath (Join-Path $app $item) -Destination $dest
    }
    $manifest = Join-Path $stage 'opendesk.app.json'
    $meta = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    if ($Review) {
        $meta.id += '.review'
        $meta.tray.tooltip = 'OpenDesk 录屏 · Windows'
    }
    $meta.runtime.minVersion = '2.25.0'
    $meta | ConvertTo-Json -Depth 20 -Compress | Set-Content -LiteralPath $manifest -Encoding utf8NoBOM
    $bridge = 'bin/windows/recorder.exe'
    & (Join-Path $PSScriptRoot 'build.ps1') -Compiler $Compiler -OutputPath (Join-Path $stage $bridge) | Out-Null
    $null = [IO.Directory]::CreateDirectory((Join-Path $stage '.release'))
    ($files + $bridge) | Set-Content -LiteralPath (Join-Path $stage $policy) -Encoding utf8NoBOM
    & $builder app validate $stage --json
    if ($LASTEXITCODE) { throw 'App validation failed' }
    & $builder app build $stage --target windows --output $output --json
    if ($LASTEXITCODE) { throw 'App build failed' }
    & (Join-Path $output 'opendesk.exe') app doctor (Join-Path $output 'app-mode') --json
    if ($LASTEXITCODE) { throw 'Packaged app failed doctor' }
} finally {
    Remove-Item -LiteralPath $stage -Recurse -Force
}
