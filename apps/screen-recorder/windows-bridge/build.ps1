[CmdletBinding()]
param(
    [string]$Compiler = 'g++.exe',
    [string]$OutputPath = (Join-Path $PSScriptRoot '..\..\..\.runtime\screen-recorder\windows-bridge\recorder.exe')
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'recorder.cpp'
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
if ([IO.Path]::GetExtension($output) -ne '.exe') { throw 'OutputPath must be an .exe path' }
$directory = [IO.Path]::GetDirectoryName($output)
[void][IO.Directory]::CreateDirectory($directory)
$arguments = @(
    '-std=c++17', '-municode', '-O2', '-static', '-Wall', '-Wextra',
    '-o', $output, $source,
    '-lmfreadwrite', '-lmfplat', '-lmfuuid', '-lole32', '-luuid', '-lshell32', '-ldwmapi', '-lgdi32', '-luser32',
    '-ld3d11', '-lruntimeobject', '-lwindowscodecs', '-lshlwapi', '-lmf', '-lbcrypt'
)
& $Compiler @arguments
if ($LASTEXITCODE -ne 0) { throw "Recorder compilation failed ($LASTEXITCODE)" }
Get-Item -LiteralPath $output
