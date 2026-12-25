using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace OpenDesk.UIHost;

internal sealed partial class NativeForm
{
    [DllImport("user32.dll")] private static extern nint GetWindowDC(nint hwnd);
    [DllImport("user32.dll")] private static extern int ReleaseDC(nint hwnd, nint dc);
    [DllImport("user32.dll")] private static extern nint SendMessageW(nint hwnd, int msg, nint wp, ref TitleBar bar);
    [StructLayout(LayoutKind.Sequential)]
    private struct TitleBar
    {
        internal int Size;
        internal Native.RECT Bounds;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 6)] internal int[] State;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 6)] internal Native.RECT[] Buttons;
    }

    private bool roundedFrame;
    internal static bool SupportsRoundedFrame => OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000);
    // Windows may acknowledge DWMWCP_ROUND but still draw square windows on
    // virtual displays. A shaped HWND keeps Win32 caption hit testing and UIA,
    // but falls back to a light classic frame unless we paint its nonclient area.
    internal void EnableRoundedFrame()
    {
        if (!SupportsRoundedFrame) return;
        VisibleChanged += (_, _) => UpdateCorners();
        SizeChanged += (_, _) => UpdateCorners();
        DpiChanged += (_, _) => UpdateCorners();
        SystemColorsChanged += (_, _) => UpdateCorners();
    }

    private void UpdateCorners()
    {
        if (!IsHandleCreated || !Visible || Disposing) return;
        if (WindowState != FormWindowState.Normal || SystemInformation.HighContrast) {
            roundedFrame = false;
            Region = null;
            UpdateCaption();
            return;
        }
        bool tool = FormBorderStyle == FormBorderStyle.FixedToolWindow;
        roundedFrame = true;
        Region = Native.RoundedRegion(Size, DeviceDpi, tool ? 13 : 10);
        DrawFrame(0);
    }

    private bool DrawFrame(nint printDC)
    {
        if (!IsHandleCreated || !Visible || Disposing || !roundedFrame) return false;
        const int getTitleBarInfoEx = 0x033F;
        var bar = new TitleBar { Size = Marshal.SizeOf<TitleBar>(), State = new int[6], Buttons = new Native.RECT[6] };
        SendMessageW(Handle, getTitleBarInfoEx, 0, ref bar);
        var outer = Native.Bounds(Handle);
        var client = RectangleToScreen(ClientRectangle);
        client.Offset(-outer.X, -outer.Y);
        if (client.Top <= 0 || client.Top > Height) return false;
        var dc = printDC != 0 ? printDC : GetWindowDC(Handle);
        if (dc == 0) return false;
        try {
            using var g = Graphics.FromHdc(dc);
            g.ExcludeClip(client);
            using var frame = new SolidBrush(BackColor);
            g.FillRectangle(frame, 0, 0, Width, Height);
            using var caption = new SolidBrush(CaptionBackground ?? Color.FromArgb(31,33,36));
            g.FillRectangle(caption, 0, 0, Width, client.Top);
            float scale = DeviceDpi / 96f;
            int pad = (int)Math.Round(10 * scale), left = pad, right = Width - pad;
            if (ShowInTaskbar && Icon != null) {
                int side = (int)Math.Round(16 * scale);
                g.DrawIcon(Icon, new Rectangle(left, (client.Top-side)/2, side, side));
                left += side + pad;
            }
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var pointer = MousePosition;
            foreach (int index in new[] { 2, 3, 5 }) {
                var r = bar.Buttons[index];
                if (r.Right <= r.Left || r.Bottom <= r.Top || (bar.State[index] & 0x8000) != 0) continue;
                var box = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                bool hot = box.Contains(pointer);
                box.Offset(-outer.X, -outer.Y);
                right = Math.Min(right, box.Left - pad);
                if (hot) g.FillRectangle(index == 5 ? Brushes.Firebrick : Brushes.DimGray, box);
                float x = box.Left + box.Width/2f, y = client.Top/2f, k = 4.5f * scale;
                using var pen = new Pen((bar.State[index] & 1) == 0 ? Color.WhiteSmoke : Color.Gray, scale);
                if (index == 2) g.DrawLine(pen, x-k, y, x+k, y);
                if (index == 3) g.DrawRectangle(pen, x-k, y-k, k*2, k*2);
                if (index == 5) {
                    g.DrawLine(pen, x-k, y-k, x+k, y+k);
                    g.DrawLine(pen, x+k, y-k, x-k, y+k);
                }
            }
            if (right > left) TextRenderer.DrawText(g, Text, Font, new Rectangle(left, 0, right-left, client.Top),
                Color.Gainsboro, TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine |
                TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding);
            return true;
        } finally { if (printDC == 0) ReleaseDC(Handle, dc); }
    }
}
