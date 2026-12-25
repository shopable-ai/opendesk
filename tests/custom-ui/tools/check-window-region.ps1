param([long]$WindowId, [ValidateSet('none','system')][string]$Chrome)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -Namespace Smoke -Name Window -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
[DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, [Out] int[] rect);
[DllImport("user32.dll")] public static extern int GetWindowRgn(IntPtr hwnd, IntPtr region);
[DllImport("gdi32.dll")] public static extern IntPtr CreateRectRgn(int x, int y, int right, int bottom);
[DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
'@
$hwnd = [IntPtr]$WindowId
$previous = [Smoke.Window]::SetThreadDpiAwarenessContext([IntPtr](-4))
$region = [Smoke.Window]::CreateRectRgn(0, 0, 0, 0)
try {
    $rect = New-Object int[] 4
    if (![Smoke.Window]::GetWindowRect($hwnd, $rect)) { throw 'Window no longer exists' }
    $kind = [Smoke.Window]::GetWindowRgn($hwnd, $region)
    if ($Chrome -eq 'system') {
        if ($kind -ne 0) { throw 'System frame retained a custom window region' }
        return
    }
    if ($kind -ne 3) { throw "Expected a non-rectangular window region, got $kind" }
    $shape = [Drawing.Region]::FromHrgn($region)
    $width = $rect[2] - $rect[0]
    $height = $rect[3] - $rect[1]
    $radius = 13 * [Smoke.Window]::GetDpiForWindow($hwnd) / 96
    foreach ($x in 0, ($width - 1)) {
        foreach ($y in 0, ($height - 1)) {
            $dx = if ($x) { -1 } else { 1 }
            if ($shape.IsVisible($x, $y) -or !$shape.IsVisible($x, [int]($height/2)) -or
                !$shape.IsVisible([int]($width/2), $y)) { throw "Incorrect clip at $x,$y" }
            # At the first and last pixel centers the circular inset is
            # r - sqrt(r^2 - (r - 0.5)^2). Allow one pixel for rasterization.
            $expected = $radius - [Math]::Sqrt($radius - 0.25)
            for ($i = 0; $i -lt $radius; $i++) {
                if ($shape.IsVisible(($x + $i*$dx), $y)) { break }
            }
            if ([Math]::Abs($i - $expected) -gt 1) { throw "Wrong corner radius at $x,$y" }
        }
    }
} finally {
    if ($shape) { $shape.Dispose() }
    [void][Smoke.Window]::DeleteObject($region)
    [void][Smoke.Window]::SetThreadDpiAwarenessContext($previous)
}
