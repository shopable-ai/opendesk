param([Parameter(Mandatory=$true)][string]$Plan)
$ErrorActionPreference = 'Stop'
$job = Get-Content -LiteralPath $Plan -Raw -Encoding UTF8 | ConvertFrom-Json
$root = [IO.Path]::GetFullPath($job.root)
$updates = Join-Path $root 'updates'
foreach ($path in @($job.stage, $job.backup, $Plan, $job.pending)) {
    if (-not ([IO.Path]::GetFullPath($path).StartsWith($updates + '\', [StringComparison]::OrdinalIgnoreCase))) { throw 'Invalid update scope' }
}
if (Get-Process -Id $job.pid -ErrorAction SilentlyContinue) { Wait-Process -Id $job.pid -Timeout 90 -ErrorAction Stop }
$done = @()
try {
    foreach ($file in $job.files) {
        $target = [IO.Path]::GetFullPath((Join-Path $root $file))
        if (-not $target.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid target' }
        $old = Join-Path $job.backup $file
        $exists = Test-Path -LiteralPath $target
        if ($exists) {
            New-Item -ItemType Directory -Path (Split-Path -Parent $old) -Force | Out-Null
            Copy-Item -LiteralPath $target -Destination $old -Force
        }
        $done += @{Target=$target; Old=$old; Existed=$exists}
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $job.stage $file) -Destination $target -Force
    }
    Remove-Item -LiteralPath $job.pending -Force
    Remove-Item -LiteralPath (Join-Path $updates 'apply-attempts.txt') -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath (Join-Path $updates 'apply-failed.flag') -Force -ErrorAction SilentlyContinue
} catch {
    [array]::Reverse($done)
    foreach ($record in $done) {
        if ($record.Existed) { Copy-Item -LiteralPath $record.Old -Destination $record.Target -Force -ErrorAction Continue }
        else { Remove-Item -LiteralPath $record.Target -Force -ErrorAction Continue }
    }
    'Update installation failed; original files restored. Retry from settings.' | Set-Content -LiteralPath (Join-Path $updates 'apply-failed.flag')
}
Start-Process -FilePath $job.executable -WorkingDirectory $root -WindowStyle Hidden
