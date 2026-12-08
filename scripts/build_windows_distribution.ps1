[CmdletBinding()]
param(
    [ValidateSet('win-x64','win-arm64')][string]$Runtime = 'win-x64',
    [string]$OutputDirectory = '',
    [string]$AppModePackage = '',
    [string]$Version = '',
    [string]$SigningCertificateThumbprint = '',
    [string]$TimestampServer = ''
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

if (!$IsWindows) {
    throw 'Build the portable Windows distribution on Windows.'
}
if ($Runtime -ne 'win-x64') {
    throw 'Portable OpenDesk Windows distributions are currently supported and verified only for win-x64. Windows ARM64 remains unverified until the Go/CGO/native dependency chain is validated end to end.'
}
if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne [Runtime.InteropServices.Architecture]::X64) {
    throw 'The verified win-x64 distribution build currently requires an x64 Windows builder.'
}

$signingCertificate = $null
if ($SigningCertificateThumbprint) {
    if ($SigningCertificateThumbprint -notmatch '^[A-Fa-f0-9]{40}$' -or !$TimestampServer) {
        throw 'Signing requires a current-user code signing certificate thumbprint and a timestamp server.'
    }
    $signingCertificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$SigningCertificateThumbprint"
    if (!$signingCertificate.HasPrivateKey) { throw 'The selected certificate has no accessible private key.' }
} elseif ($TimestampServer) {
    throw 'A timestamp server requires -SigningCertificateThumbprint.'
}

if (!$OutputDirectory) {
    $OutputDirectory = Join-Path $root 'dist/windows/win-x64'
} elseif (![IO.Path]::IsPathRooted($OutputDirectory)) {
    $OutputDirectory = Join-Path $root $OutputDirectory
}
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$repoRoot = [IO.Path]::GetFullPath($root)
$driveRoot = [IO.Path]::GetPathRoot($OutputDirectory)
if ($OutputDirectory.TrimEnd('\') -eq $repoRoot.TrimEnd('\') -or
    $OutputDirectory.TrimEnd('\') -eq $driveRoot.TrimEnd('\')) {
    throw "Refusing unsafe distribution output directory: $OutputDirectory"
}

function Get-PEMachine {
    param([Parameter(Mandatory=$true)][string]$Path)

    $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $reader = [IO.BinaryReader]::new($stream)
        if ($reader.ReadUInt16() -ne 0x5A4D) {
            throw "$Path is not a PE executable (missing MZ header)."
        }
        $stream.Position = 0x3C
        $peOffset = $reader.ReadInt32()
        if ($peOffset -lt 0 -or $peOffset + 6 -gt $stream.Length) {
            throw "$Path has an invalid PE header offset."
        }
        $stream.Position = $peOffset
        if ($reader.ReadUInt32() -ne 0x00004550) {
            throw "$Path is not a PE executable (missing PE signature)."
        }
        return $reader.ReadUInt16()
    } finally {
        $stream.Dispose()
    }
}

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

if (Test-Path -LiteralPath $OutputDirectory) {
    Remove-Item -LiteralPath $OutputDirectory -Recurse -Force
}
$appModeStaged = [bool]$AppModePackage
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

Push-Location $root
try {
    $appBuildArguments = @{
        Runtime = 'win-x64'
        OutputDirectory = $OutputDirectory
        Version = $Version
    }
    if ($AppModePackage) {
        $appBuildArguments.AppModePackage = $AppModePackage
    }
    & ./scripts/build_windows_app.ps1 @appBuildArguments
    if ($LASTEXITCODE -ne 0) {
        throw "OpenDesk Windows application build failed ($LASTEXITCODE)."
    }

    # Keep the Runtime-owned asset closure here, beside the canonical
    # distribution assembly step. The Runtime resolves polyfills/jslibs from
    # the executable directory, the notification icon from resources/, and
    # predefined sounds from sounds/public/.
    $runtimeAssetManifest = [Collections.Generic.List[object]]::new()
    foreach ($assetDirectoryName in @('polyfills', 'jslibs')) {
        $sourceAssetDirectory = Join-Path $root $assetDirectoryName
        if (-not (Test-Path -LiteralPath $sourceAssetDirectory -PathType Container)) {
            throw "Runtime asset source directory is missing: $sourceAssetDirectory"
        }
        $sourceAssetFiles = @(Get-ChildItem -LiteralPath $sourceAssetDirectory -File |
            Where-Object { $_.Extension -eq '.js' } |
            Sort-Object -Property Name)
        if ($sourceAssetFiles.Count -eq 0) {
            throw "Runtime asset source directory contains no JavaScript files: $sourceAssetDirectory"
        }
        $destinationAssetDirectory = Join-Path $OutputDirectory $assetDirectoryName
        New-Item -ItemType Directory -Force -Path $destinationAssetDirectory | Out-Null
        foreach ($sourceAssetFile in $sourceAssetFiles) {
            $destinationAssetPath = Join-Path $destinationAssetDirectory $sourceAssetFile.Name
            Copy-Item -LiteralPath $sourceAssetFile.FullName -Destination $destinationAssetPath -Force
            $sourceHash = (Get-FileHash -LiteralPath $sourceAssetFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
            $destinationHash = (Get-FileHash -LiteralPath $destinationAssetPath -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($destinationHash -ne $sourceHash) {
                throw "Runtime asset hash mismatch after staging: $destinationAssetPath"
            }
            $runtimeAssetManifest.Add([ordered]@{
                path = ($assetDirectoryName + '/' + $sourceAssetFile.Name)
                sha256 = $destinationHash
            })
        }
    }

    # Preserve third-party license notices in the portable distribution.
    # jslibs are Runtime assets, but only top-level .js files are executable;
    # nested license files are copied verbatim and included in provenance.
    $jsLibraryLicenseSource = Join-Path $root 'jslibs/licenses'
    if (Test-Path -LiteralPath $jsLibraryLicenseSource -PathType Container) {
        $jsLibraryLicenseFiles = @(Get-ChildItem -LiteralPath $jsLibraryLicenseSource -File | Sort-Object -Property Name)
        if ($jsLibraryLicenseFiles.Count -gt 0) {
            $jsLibraryLicenseDestination = Join-Path $OutputDirectory 'jslibs/licenses'
            New-Item -ItemType Directory -Force -Path $jsLibraryLicenseDestination | Out-Null
            foreach ($licenseFile in $jsLibraryLicenseFiles) {
                $destinationLicensePath = Join-Path $jsLibraryLicenseDestination $licenseFile.Name
                Copy-Item -LiteralPath $licenseFile.FullName -Destination $destinationLicensePath -Force
                $sourceHash = (Get-FileHash -LiteralPath $licenseFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
                $destinationHash = (Get-FileHash -LiteralPath $destinationLicensePath -Algorithm SHA256).Hash.ToLowerInvariant()
                if ($destinationHash -ne $sourceHash) {
                    throw "Runtime license hash mismatch after staging: $destinationLicensePath"
                }
                $runtimeAssetManifest.Add([ordered]@{
                    path = ('jslibs/licenses/' + $licenseFile.Name)
                    sha256 = $destinationHash
                })
            }
        }
    }

    $runtimeAssetFiles = @(
        [ordered]@{ source = 'internal/esp32usbhid/codec/LICENSE.codec'; destination = 'resources/ESP32-C2-CODEC-LICENSE.txt' },
        [ordered]@{ source = 'public/icons/opendesk-notification.png'; destination = 'resources/opendesk-notification.png' },
        [ordered]@{ source = 'public/done.mp3'; destination = 'sounds/public/done.mp3' },
        [ordered]@{ source = 'public/fail.mp3'; destination = 'sounds/public/fail.mp3' },
        [ordered]@{ source = 'public/warn.mp3'; destination = 'sounds/public/warn.mp3' },
        [ordered]@{ source = 'public/captcha.mp3'; destination = 'sounds/public/captcha.mp3' }
    )
    foreach ($asset in $runtimeAssetFiles) {
        $sourceAssetPath = Join-Path $root $asset.source
        if (-not (Test-Path -LiteralPath $sourceAssetPath -PathType Leaf)) {
            throw "Runtime asset source file is missing: $sourceAssetPath"
        }
        $destinationAssetPath = Join-Path $OutputDirectory $asset.destination
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destinationAssetPath) | Out-Null
        Copy-Item -LiteralPath $sourceAssetPath -Destination $destinationAssetPath -Force
        $sourceHash = (Get-FileHash -LiteralPath $sourceAssetPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $destinationHash = (Get-FileHash -LiteralPath $destinationAssetPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($destinationHash -ne $sourceHash) {
            throw "Runtime asset hash mismatch after staging: $destinationAssetPath"
        }
        $runtimeAssetManifest.Add([ordered]@{
            path = $asset.destination
            sha256 = $destinationHash
        })
    }

    $runtimePath = Join-Path $OutputDirectory 'opendesk.exe'
    $desktopRuntimePath = Join-Path $OutputDirectory 'opendesk-desktop.exe'
    $uiHostDirectory = Join-Path $OutputDirectory 'ui-host'
    $uiHostPath = Join-Path $uiHostDirectory 'opendesk-ui-host.exe'
    $uiHostProvenancePath = Join-Path $uiHostDirectory 'build-provenance.json'
    if ($null -ne $signingCertificate) {
        foreach ($image in @($runtimePath, $desktopRuntimePath, $uiHostPath, (Join-Path $uiHostDirectory 'opendesk-ui-host.dll'))) {
            $signature = Set-AuthenticodeSignature -LiteralPath $image -Certificate $signingCertificate -HashAlgorithm SHA256 -TimestampServer $TimestampServer
            if ($signature.Status -ne 'Valid' -or $null -eq $signature.TimeStamperCertificate) {
                throw "Signing did not produce a valid timestamped signature for $image."
            }
        }
        $hostBuild = Get-Content -LiteralPath $uiHostProvenancePath -Raw | ConvertFrom-Json
        $hostBuild.sha256 = (Get-FileHash -LiteralPath $uiHostPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $hostBuild | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $uiHostProvenancePath -Encoding utf8
    }
    $inspectorWebFiles = @(
        'inspector_web/index.html',
        'inspector_web/assets/app.css',
        'inspector_web/assets/app.js',
        'inspector_web/assets/model.js'
    )
    foreach ($relative in $inspectorWebFiles) {
        $path = Join-Path $OutputDirectory $relative
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw "Portable distribution is missing Inspector frontend asset: $path"
        }
        $runtimeAssetManifest.Add([ordered]@{
            path = $relative
            sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
        })
    }
    # This marker turns the fully assembled portable Runtime into a formal,
    # same-platform App Builder input. End users consume this payload through
    # `opendesk app build`; no source checkout, go build, or go run is involved.
    $appBuilderTemplatePath = Join-Path $OutputDirectory 'app-builder-template.json'
    [ordered]@{
        schemaVersion = 1
        kind = 'opendesk-app-builder-template'
        target = 'windows'
        appPrivateNativeExtensions = $true
    } | ConvertTo-Json | Set-Content -Encoding utf8 $appBuilderTemplatePath

    $requiredRuntimeAssets = @($runtimeAssetManifest | ForEach-Object { Join-Path $OutputDirectory $_.path })
    foreach ($required in @($runtimePath, $desktopRuntimePath, $uiHostPath, $uiHostProvenancePath, $appBuilderTemplatePath) + $requiredRuntimeAssets) {
        if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
            throw "Portable distribution is missing required file: $required"
        }
    }

    $legacyUIHosts = @(Get-ChildItem -LiteralPath $OutputDirectory -Filter 'clawdesk-ui-host.exe' -File -Recurse)
    if ($legacyUIHosts.Count -ne 0) {
        throw "Portable OpenDesk distribution contains a legacy ClawDesk UI host: $($legacyUIHosts[0].FullName)"
    }

    $expectedMachine = 0x8664
    $runtimeMachine = Get-PEMachine -Path $runtimePath
    $desktopRuntimeMachine = Get-PEMachine -Path $desktopRuntimePath
    $uiHostMachine = Get-PEMachine -Path $uiHostPath
    if ($runtimeMachine -ne $expectedMachine) {
        throw ('OpenDesk runtime architecture mismatch: PE machine=0x{0:X4}, expected x64 0x8664.' -f $runtimeMachine)
    }
    if ($desktopRuntimeMachine -ne $expectedMachine) {
        throw ('OpenDesk desktop architecture mismatch: PE machine=0x{0:X4}, expected x64 0x8664.' -f $desktopRuntimeMachine)
    }
    $runtimeSubsystem = Get-PESubsystem -Path $runtimePath
    $desktopRuntimeSubsystem = Get-PESubsystem -Path $desktopRuntimePath
    if ($runtimeSubsystem -ne 3) {
        throw "OpenDesk CLI entry must use PE Console subsystem 3; actual=$runtimeSubsystem."
    }
    if ($desktopRuntimeSubsystem -ne 2) {
        throw "OpenDesk desktop entry must use PE Windows GUI subsystem 2; actual=$desktopRuntimeSubsystem."
    }
    if ($uiHostMachine -ne $expectedMachine) {
        throw ('Native UI host architecture mismatch: PE machine=0x{0:X4}, expected x64 0x8664.' -f $uiHostMachine)
    }

    $uiHostProvenance = Get-Content -LiteralPath $uiHostProvenancePath -Raw | ConvertFrom-Json
    if ($uiHostProvenance.runtime -ne 'win-x64') {
        throw "Native UI host provenance runtime is '$($uiHostProvenance.runtime)', expected win-x64."
    }

    $sourceCommit = (& git rev-parse HEAD).Trim()
    $sourceDirty = @(& git status --porcelain).Count -gt 0
    $goVersion = (& go version).Trim()
    $dotnetVersion = (& dotnet --version).Trim()
    $runtimeHash = (Get-FileHash $runtimePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $desktopRuntimeHash = (Get-FileHash $desktopRuntimePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $uiHostHash = (Get-FileHash $uiHostPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $appBuilderTemplateHash = (Get-FileHash $appBuilderTemplatePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $uiHostFileCount = @(Get-ChildItem -LiteralPath $uiHostDirectory -File -Recurse).Count

    [ordered]@{
        schemaVersion = 2
        artifact = 'opendesk-windows-portable-distribution'
        sourceCommit = $sourceCommit
        sourceDirty = $sourceDirty
        runtimeCompatibilityVersion = $Version
        runtime = 'win-x64'
        runtimeGOOS = 'windows'
        runtimeGOARCH = 'amd64'
        uiHostRuntime = 'win-x64'
        architecturePolicy = 'win-x64-supported-and-verified; win-arm64-unverified'
        layout = [ordered]@{
            runtime = 'opendesk.exe'
            cliEntry = 'opendesk.exe'
            desktopEntry = 'opendesk-desktop.exe'
            nativeUIHost = 'ui-host/opendesk-ui-host.exe'
            nativeUIHostClosure = 'ui-host/'
            runtimeAssets = [ordered]@{
                polyfills = 'polyfills/'
                javascriptLibraries = 'jslibs/'
                notificationIcon = 'resources/opendesk-notification.png'
                predefinedSounds = 'sounds/public/'
                inspectorFrontend = 'inspector_web/'
            }
            appModePackage = if ($appModeStaged) { 'app-mode/' } else { $null }
            appBuilderTemplate = 'app-builder-template.json'
        }
        files = [ordered]@{
            runtime = [ordered]@{
                path = 'opendesk.exe'
                sha256 = $runtimeHash
                peMachine = ('0x{0:X4}' -f $runtimeMachine)
                peSubsystem = $runtimeSubsystem
                compatibilityVersion = $Version
            }
            desktopEntry = [ordered]@{
                path = 'opendesk-desktop.exe'
                sha256 = $desktopRuntimeHash
                peMachine = ('0x{0:X4}' -f $desktopRuntimeMachine)
                peSubsystem = $desktopRuntimeSubsystem
                compatibilityVersion = $Version
            }
            nativeUIHost = [ordered]@{
                path = 'ui-host/opendesk-ui-host.exe'
                sha256 = $uiHostHash
                peMachine = ('0x{0:X4}' -f $uiHostMachine)
                closureFileCount = $uiHostFileCount
            }
            appBuilderTemplate = [ordered]@{
                path = 'app-builder-template.json'
                sha256 = $appBuilderTemplateHash
                schemaVersion = 1
                target = 'windows'
            }
            runtimeAssets = @($runtimeAssetManifest)
        }
        toolchain = [ordered]@{
            go = $goVersion
            dotnet = $dotnetVersion
        }
        canonicalCommand = 'pwsh -NoProfile -File scripts/build_windows_distribution.ps1 -Runtime win-x64'
        builtAt = [DateTimeOffset]::UtcNow.ToString('O')
    } | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 (Join-Path $OutputDirectory 'distribution-provenance.json')

    Write-Host "Portable Windows distribution: $OutputDirectory"
    Write-Host "Runtime compatibility version: $Version"
    Write-Host 'Architecture policy: win-x64 verified; win-arm64 unverified.'
} finally {
    Pop-Location
}
