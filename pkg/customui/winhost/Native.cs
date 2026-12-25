using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace OpenDesk.UIHost;

internal static class Native
{
    private delegate bool EnumWindow(nint handle,nint state);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread,EnumWindow callback,nint state);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassNameW(nint handle,System.Text.StringBuilder name,int size);
    internal static bool VisibleTooltip(){
        bool found=false;
        EnumThreadWindows(GetCurrentThreadId(),(handle,_)=>{var name=new System.Text.StringBuilder(128);GetClassNameW(handle,name,128);if(name.ToString()=="tooltips_class32"&&IsWindowVisible(handle)){found=true;return false;}return true;},0);
        return found;
    }

    [StructLayout(LayoutKind.Sequential)] internal struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct MonitorInfo { public int Size; public RECT Bounds, Work; public uint Flags; }
    [DllImport("user32.dll", SetLastError=true)] private static extern nint SetThreadDpiAwarenessContext(nint context);
    [DllImport("user32.dll")] private static extern nint MonitorFromRect(ref RECT rect, uint flags);
    [DllImport("user32.dll", SetLastError=true)] private static extern bool GetMonitorInfoW(nint monitor, ref MonitorInfo info);

    // The Runtime enumerates a DPI-virtualized desktop. WinForms runs PMv2.
    // Match the same HMONITOR in both spaces, including its non-zero origin.
    private static RECT MonitorBounds(nint monitor)
    {
        var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() };
        if (!GetMonitorInfoW(monitor, ref info)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        return info.Bounds;
    }
    internal static Rectangle MapDesktop(Rectangle r, bool toPixels)
    {
        var rect = new RECT { Left=r.Left, Top=r.Top, Right=r.Right, Bottom=r.Bottom };
        const uint nearest = 2;
        nint monitor = toPixels ? 0 : MonitorFromRect(ref rect, nearest);
        RECT logical;
        var previous = SetThreadDpiAwarenessContext(-1); // DPI_AWARENESS_CONTEXT_UNAWARE
        if (previous == 0) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        try {
            if (toPixels) monitor = MonitorFromRect(ref rect, nearest);
            logical = MonitorBounds(monitor);
        } finally { SetThreadDpiAwarenessContext(previous); }
        var pixels = MonitorBounds(monitor);
        var (from, to) = toPixels ? (logical, pixels) : (pixels, logical);
        double scale = (double)(to.Right - to.Left) / (from.Right - from.Left);
        int Scale(int value) => checked((int)Math.Round(value * scale));
        return new Rectangle(to.Left + Scale(r.X - from.Left), to.Top + Scale(r.Y - from.Top), Scale(r.Width), Scale(r.Height));
    }
    internal static int Distance(int units, Screen screen)
    {
        var pixels = screen.Bounds;
        int logicalWidth = MapDesktop(pixels, toPixels: false).Width;
        return checked((int)Math.Round(units * (double)pixels.Width / logicalWidth));
    }
    [DllImport("user32.dll")] internal static extern bool GetWindowRect(nint hwnd, out RECT rect);
    [DllImport("user32.dll")] internal static extern bool IsWindowVisible(nint hwnd);
    [DllImport("user32.dll")] internal static extern bool IsWindow(nint hwnd);
    [DllImport("user32.dll")] internal static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] internal static extern uint GetDpiForWindow(nint hwnd);
    [DllImport("user32.dll", SetLastError=true)] internal static extern bool SetWindowPos(nint hwnd,nint after,int x,int y,int width,int height,uint flags);
    [DllImport("user32.dll")] internal static extern nint GetWindowLongPtrW(nint hwnd,int index);
    [DllImport("user32.dll", SetLastError=true)] internal static extern nint SetWindowLongPtrW(nint hwnd,int index,nint value);
    [DllImport("user32.dll")] internal static extern bool ReleaseCapture();
    [DllImport("user32.dll")] internal static extern nint SendMessageW(nint hwnd,uint msg,nint wparam,nint lparam);
    [DllImport("dwmapi.dll")] internal static extern int DwmFlush();
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(nint hwnd, int attribute, ref int value, int size);

    internal static void ApplyDarkCaption(nint hwnd, Color background)
    {
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000)) return;
        const int immersiveDarkMode = 20, captionColor = 35, textColor = 36;
        const int colorDefault = -1;
        bool Set(int attribute, int value) => DwmSetWindowAttribute(hwnd, attribute, ref value, sizeof(int)) >= 0;

        // The page can be dark even when Windows is light. Keep the caption
        // and text paired, or give both back to DWM (including high contrast).
        if (!SystemInformation.HighContrast && Set(immersiveDarkMode, 1) &&
            Set(captionColor, ColorTranslator.ToWin32(background)) &&
            Set(textColor, ColorTranslator.ToWin32(Color.WhiteSmoke))) return;
        Set(textColor, colorDefault);
        Set(captionColor, colorDefault);
        Set(immersiveDarkMode, 0);
    }
    [DllImport("dwmapi.dll")] internal static extern int DwmGetWindowAttribute(nint hwnd,int attr,out int value,int size);
    internal static Rectangle Bounds(nint handle) => GetWindowRect(handle,out var r) ? Rectangle.FromLTRB(r.Left,r.Top,r.Right,r.Bottom) : Rectangle.Empty;
    internal static bool OnScreen(nint handle) => IsWindow(handle) && IsWindowVisible(handle) &&
        (DwmGetWindowAttribute(handle,14,out int cloaked,4) != 0 || cloaked == 0);
    internal static Region? RoundedRegion(Size size, int dpi, int radius)
    {
        if (size.Width <= 0 || size.Height <= 0) return null;
        float diameter = Math.Min(2 * radius * dpi / 96f, Math.Min(size.Width, size.Height));
        // GDI+ samples regions at integer coordinates. Center the arcs on the
        // pixel grid so opposite edges have the same first and last scanlines.
        const float start = -0.5f;
        float right = size.Width - diameter + start, bottom = size.Height - diameter + start;
        using var path = new GraphicsPath();
        path.AddArc(start, start, diameter, diameter, 180, 90);
        path.AddArc(right, start, diameter, diameter, 270, 90);
        path.AddArc(right, bottom, diameter, diameter, 0, 90);
        path.AddArc(start, bottom, diameter, diameter, 90, 90);
        path.CloseFigure();
        return new Region(path);
    }

    internal static void Place(Form window, Rectangle r)
    {
        if (r.Width<=0 || r.Height<=0) throw new HostError("INVALID_SPEC","window dimensions must be positive");
        // Placement inside the native host always uses PMv2 device pixels.
        if (!SetWindowPos(window.Handle,0,r.X,r.Y,r.Width,r.Height,0x0004|0x0010|0x0200))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    internal static void PassThrough(Form window,bool pass)
    {
        long style=GetWindowLongPtrW(window.Handle,-20).ToInt64();
        // A layered non-activating notification is wholly mouse-transparent in
        // passive mode. Interactive mode deliberately removes WS_EX_TRANSPARENT.
        style=pass ? style|0x20|0x80000 : style&~0x20;
        SetWindowLongPtrW(window.Handle,-20,(nint)style);
    }
    internal static void Drag(Form window) { ReleaseCapture(); SendMessageW(window.Handle,0xA1,2,0); }
}

internal sealed partial class NativeForm : Form
{
    internal bool NonActivating;
    internal bool Passive;
    internal bool BackgroundDraggable;
    internal bool DarkCaption;
    internal Color? CaptionBackground;
    private static readonly Lazy<Icon?> ProductIcon = new(() => Icon.ExtractAssociatedIcon(Application.ExecutablePath));
    internal NativeForm()
    {
        StartPosition=FormStartPosition.Manual; ShowInTaskbar=false;
        AutoScaleMode=AutoScaleMode.None; DoubleBuffered=true;
        Font=new Font("Segoe UI",10,FontStyle.Regular,GraphicsUnit.Point);
    }
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if (ShowInTaskbar) Icon = ProductIcon.Value;
        UpdateCaption();
    }
    private void UpdateCaption()
    {
        if (DarkCaption && FormBorderStyle != FormBorderStyle.None && IsHandleCreated)
            Native.ApplyDarkCaption(Handle, CaptionBackground ?? BackColor);
    }
    protected override bool ShowWithoutActivation => NonActivating;
    internal void AllowActivation(Control target)
    {
        if (NonActivating) {
            NonActivating=false;
            long style=Native.GetWindowLongPtrW(Handle,-20).ToInt64()&~0x08000000L;
            Native.SetWindowLongPtrW(Handle,-20,(nint)style);
            Native.SetWindowPos(Handle,0,0,0,0,0,0x0001|0x0002|0x0004|0x0010|0x0020);
        }
        Activate();target.Focus();
    }
    internal void RearmNonActivating()
    {
        if (NonActivating)return;
        NonActivating=true;
        long style=Native.GetWindowLongPtrW(Handle,-20).ToInt64()|0x08000000L;
        Native.SetWindowLongPtrW(Handle,-20,(nint)style);
        Native.SetWindowPos(Handle,0,0,0,0,0,0x0001|0x0002|0x0004|0x0010|0x0020);
    }
    protected override CreateParams CreateParams {
        get {
            var p = base.CreateParams;
            // WS_EX_TOOLWINDOW suppresses taskbar buttons and changes maximize
            // geometry. Normal pages must keep the standard non-client frame.
            if (!ShowInTaskbar) p.ExStyle |= 0x80;
            if (NonActivating) p.ExStyle |= 0x08000000;
            if (Passive) p.ExStyle |= 0x20 | 0x80000;
            return p;
        }
    }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg==0x21 && NonActivating) { m.Result=3; return; } // MA_NOACTIVATE
        if (m.Msg==0x84 && BackgroundDraggable) {
            base.WndProc(ref m);
            if(m.Result==1) m.Result=2; // only unoccupied form background
            return;
        }
        const int wmNcPaint = 0x85, wmNcActivate = 0x86, wmPrint = 0x317, prfNonClient = 2;
        // Only one painter should touch a shaped frame. Letting DefWindowProc
        // paint first can expose the classic caption between two DWM frames.
        if (roundedFrame && m.Msg == wmNcPaint && DrawFrame(0)) {
            m.Result = 0;
            return;
        }
        if (roundedFrame && m.Msg == wmNcActivate) m.LParam = -1;
        bool printFrame = roundedFrame && m.Msg == wmPrint && (m.LParam & prfNonClient) != 0;
        if (printFrame) m.LParam &= ~prfNonClient;
        base.WndProc(ref m);
        if (printFrame) DrawFrame(m.WParam);
        else if (roundedFrame && m.Msg is wmNcActivate or 0xA0 or 0x2A2 or 0x0C or 0xA2) DrawFrame(0);
        if (m.Msg is 0x001A or 0x031A) UpdateCaption(); // WM_SETTINGCHANGE / WM_THEMECHANGED
    }
}
