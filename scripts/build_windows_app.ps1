[CmdletBinding()]
param(
    [ValidateSet('win-x64','win-arm64')][string]$Runtime = 'win-x64',
    [string]$OutputDirectory = '',
    [string]$AppModePackage = '',
    [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$versionFile = Join-Path $root 'VERSION'
if ([string]::IsNullOrWhiteSpace($Version)) {
    if (-not [string]::IsNullOrWhiteSpace($env:VERSION)) {
        $Version = $env:VERSION.Trim()
    } elseif (Test-Path -LiteralPath $versionFile -PathType Leaf) {
        $Version = (Get-Content -LiteralPath $versionFile -Raw).Trim()
    } else {
        throw "Runtime version source is missing: $versionFile"
    }
}
if ($Version -notmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$') {
    throw "Version must be SemVer without a leading v: $Version"
}
$runtimeVersionLdflags = "-X opendesk/pkg/runtimeversion.Current=$Version"

function Get-PESubsystem {
    param([Parameter(Mandatory=$true)][string]$Path)

    $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $reader = [IO.BinaryReader]::new($stream)
        if ($reader.ReadUInt16() -ne 0x5A4D) { throw "$Path is not a PE executable." }
        $stream.Position = 0x3C
        $peOffset = $reader.ReadInt32()
        $optionalHeader = $peOffset + 24
        if ($peOffset -lt 0 -or $optionalHeader + 70 -gt $stream.Length) { throw "$Path has an invalid PE optional header." }
        $stream.Position = $optionalHeader
        $magic = $reader.ReadUInt16()
        if ($magic -ne 0x010B -and $magic -ne 0x020B) { throw "$Path has an unsupported PE optional-header magic." }
        $stream.Position = $optionalHeader + 68
        return $reader.ReadUInt16()
    } finally {
        $stream.Dispose()
    }
}

if (!$IsWindows) {
    throw 'Build the complete OpenDesk Windows application on Windows with Go, its native C toolchain, and the .NET 8 SDK.'
}
if ($Runtime -ne 'win-x64') {
    throw 'The complete OpenDesk Windows application is currently supported and verified only for win-x64. build_windows_ui.ps1 may publish the UI host alone for win-arm64 experiments, but that does not establish whole-application ARM64 support.'
}
if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne [Runtime.InteropServices.Architecture]::X64) {
    throw 'The verified win-x64 application build currently requires an x64 Windows builder so Go/CGO/native dependencies cannot be mixed across architectures.'
}

if (!$OutputDirectory) {
    $OutputDirectory = Join-Path $root 'dist'
} elseif (![IO.Path]::IsPathRooted($OutputDirectory)) {
    $OutputDirectory = Join-Path $root $OutputDirectory
}
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$driveRoot = [IO.Path]::GetPathRoot($OutputDirectory)
if ($OutputDirectory.TrimEnd('\') -eq [IO.Path]::GetFullPath($root).TrimEnd('\') -or
    $OutputDirectory.TrimEnd('\') -eq $driveRoot.TrimEnd('\')) {
    throw "Refusing unsafe Windows build output directory: $OutputDirectory"
}

$runtimePath = Join-Path $OutputDirectory 'opendesk.exe'
$desktopRuntimePath = Join-Path $OutputDirectory 'opendesk-desktop.exe'
$uiOutputDirectory = Join-Path $OutputDirectory 'ui-host'
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

$desktopLdflags = "$runtimeVersionLdflags -H=windowsgui"
if ($AppModePackage) {
    if (![IO.Path]::IsPathRooted($AppModePackage)) {
        $AppModePackage = Join-Path $root $AppModePackage
    }
    $AppModePackage = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath($AppModePackage))
    $productAppModePackage = [IO.Path]::GetFullPath((Join-Path $root 'apps/opendesk'))
    if ($AppModePackage -eq $productAppModePackage) {
        $desktopLdflags += ' -X main.bundledWindowsLinkMenuBuild=1'
    }
}

$previousGOOS = $env:GOOS
$previousGOARCH = $env:GOARCH

Push-Location $root
try {
    $env:GOOS = 'windows'
    $env:GOARCH = 'amd64'

    & go build -trimpath -ldflags $runtimeVersionLdflags -o $runtimePath ./cmd/opendesk
    if ($LASTEXITCODE -ne 0) {
        throw "OpenDesk main Windows build failed ($LASTEXITCODE)."
    }
    if (-not (Test-Path -LiteralPath $runtimePath -PathType Leaf)) {
        throw "OpenDesk runtime was not produced at $runtimePath"
    }

    & go build -trimpath -ldflags $desktopLdflags -o $desktopRuntimePath ./cmd/opendesk
    if ($LASTEXITCODE -ne 0) {
        throw "OpenDesk desktop Windows build failed ($LASTEXITCODE)."
    }
    if (-not (Test-Path -LiteralPath $desktopRuntimePath -PathType Leaf)) {
        throw "OpenDesk desktop entry was not produced at $desktopRuntimePath"
    }
    $cliSubsystem = Get-PESubsystem -Path $runtimePath
    $desktopSubsystem = Get-PESubsystem -Path $desktopRuntimePath
    if ($cliSubsystem -ne 3 -or $desktopSubsystem -ne 2) {
        throw "Windows entry subsystem mismatch: opendesk.exe=$cliSubsystem (want 3), opendesk-desktop.exe=$desktopSubsystem (want 2)."
    }

    & ./scripts/build_windows_ui.ps1 -Runtime 'win-x64' -OutputDirectory $uiOutputDirectory
    if ($LASTEXITCODE -ne 0) {
        throw "OpenDesk UI host build failed ($LASTEXITCODE)."
    }

    $uiHostPath = Join-Path $uiOutputDirectory 'opendesk-ui-host.exe'
    if (-not (Test-Path -LiteralPath $uiHostPath -PathType Leaf)) {
        throw "OpenDesk UI host was not produced at $uiHostPath"
    }

    if ($AppModePackage) {
        if (-not (Test-Path -LiteralPath $AppModePackage -PathType Container)) {
            throw "App Mode package directory does not exist: $AppModePackage"
        }
        $appManifest = Join-Path $AppModePackage 'opendesk.app.json'
        if (-not (Test-Path -LiteralPath $appManifest -PathType Leaf)) {
            throw "App Mode package must contain opendesk.app.json: $AppModePackage"
        }
        $appModeOutput = Join-Path $OutputDirectory 'app-mode'
        & go run ./scripts/tools/app-mode-payload -source $AppModePackage -destination $appModeOutput
        if ($LASTEXITCODE -ne 0) {
            throw "App Mode release payload staging failed ($LASTEXITCODE)."
        }
        Write-Host "Staged default App Mode package: $appModeOutput"
    }

    $inspectorWebSource = Join-Path $root 'apps/inspector_web'
    $inspectorWebOutput = Join-Path $OutputDirectory 'inspector_web'
    & go run ./scripts/tools/inspector-web-payload -source $inspectorWebSource -destination $inspectorWebOutput
    if ($LASTEXITCODE -ne 0) {
        throw "Inspector frontend staging failed ($LASTEXITCODE)."
    }
    Write-Host "Staged Inspector frontend: $inspectorWebOutput"

    Write-Host "OpenDesk Windows CLI entry: $runtimePath"
    Write-Host "OpenDesk Windows desktop entry: $desktopRuntimePath"
    Write-Host "OpenDesk Windows UI host: $uiHostPath"
    Write-Host "Runtime compatibility version: $Version"
} finally {
    if ($null -eq $previousGOOS) {
        Remove-Item Env:GOOS -ErrorAction SilentlyContinue
    } else {
        $env:GOOS = $previousGOOS
    }
    if ($null -eq $previousGOARCH) {
        Remove-Item Env:GOARCH -ErrorAction SilentlyContinue
    } else {
        $env:GOARCH = $previousGOARCH
    }
    Pop-Location
}
