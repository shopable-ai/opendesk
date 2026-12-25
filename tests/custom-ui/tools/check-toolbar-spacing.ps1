# Run in the Windows 11 interactive session with the native toolbar HWND.
# Measures the actual hit targets against the painted frame, including the
# non-client borders that are absent from FloatingWindow.localBounds.
param(
    [Parameter(Mandatory)][long]$WindowId,
    [Parameter(Mandatory)][ValidateSet('FlowRunner','Recorder')][string]$Toolbar
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
if (-not ('Smoke.Toolbar' -as [type])) {
    Add-Type -Namespace Smoke -Name Toolbar -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
[DllImport("user32.dll")] public static extern int GetDpiForWindow(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, [In, Out] int[] point);
'@
}
function CheckPixels($name, $actual, $dip) {
    if ([Math]::Abs($actual - $dip * $scale) -gt 1) {
        throw "$Toolbar $name measured $actual px, expected $dip DIP at $dpi DPI"
    }
}
$hwnd = [IntPtr]$WindowId
$previous = [Smoke.Toolbar]::SetThreadDpiAwarenessContext([IntPtr](-4))
try {
    $dpi = [Smoke.Toolbar]::GetDpiForWindow($hwnd)
    $scale = $dpi / 96
    $origin = [int[]]@(0,0)
    if (!$dpi -or ![Smoke.Toolbar]::ClientToScreen($hwnd, $origin)) { throw 'Invalid toolbar handle' }
    $window = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
    $frame = $window.Current.BoundingRectangle
    $controls = $window.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)
    $boxes = @($controls | Where-Object {
        $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
        $_.Current.ClassName -like 'WindowsForms*.Button.*' -and !$_.Current.IsOffscreen
    } | ForEach-Object { $_.Current.BoundingRectangle } | Sort-Object Left)
    $expected = if ($Toolbar -eq 'FlowRunner') { 8 } else { 10 }
    if ($boxes.Count -ne $expected) { throw "$Toolbar expected $expected buttons, got $($boxes.Count)" }
    $left = $boxes[0].Left - $frame.Left
    $right = $frame.Right - $boxes[-1].Right
    CheckPixels left $left 10
    CheckPixels right $right 10
    foreach ($box in $boxes) {
        CheckPixels width $box.Width 40
        CheckPixels height $box.Height 40
        CheckPixels top ($box.Top - $origin[1]) 8
        CheckPixels bottom ($frame.Bottom - $box.Bottom) 8
        if ($box.Top -ne $boxes[0].Top) { throw 'Buttons no longer share a baseline' }
    }
    # Exclude pairs separated by a divider, the flow label or the replay switch.
    $pairs = if ($Toolbar -eq 'FlowRunner') { 1,2,4,6 } else { 1,4,6,8 }
    $gaps = foreach ($i in $pairs) {
        $gap = $boxes[$i+1].Left - $boxes[$i].Right
        CheckPixels gap $gap 8
        $gap
    }
    [pscustomobject]@{ toolbar=$Toolbar; hwnd=$WindowId; dpi=$dpi; count=$boxes.Count;
        top=$boxes[0].Top-$origin[1]; bottom=$frame.Bottom-$boxes[0].Bottom;
        left=$left; right=$right; gaps=$gaps } | ConvertTo-Json -Compress
} finally {
    [void][Smoke.Toolbar]::SetThreadDpiAwarenessContext($previous)
}
