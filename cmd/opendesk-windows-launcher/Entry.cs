// Windows portable launcher template. Substitute __PACKAGE__ at staging and
// supply AssemblyVersion from the release VERSION in the same compilation.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyProduct("OpenDesk")]
[assembly: AssemblyTitle("OpenDesk 便携启动器")]

internal static class Entry
{
    // Give cold launches early feedback without shortening the interval in
    // which the desktop can report an activation error to the launcher.
    const int FeedbackMs = 180;
    const int GraceMs = 650;
    const int WatchMs = 25000;

    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit f, IntPtr p);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    delegate bool Visit(IntPtr hwnd, IntPtr param);

    sealed class Starting : Form
    {
        readonly string name = Path.GetFileNameWithoutExtension(Application.ExecutablePath);
        readonly Icon product = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams {
            get {
                var cp = base.CreateParams;
                cp.ExStyle |= 0x08000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
                return cp;
            }
        }

        public Starting()
        {
            Text = "正在打开 " + name;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(25, 27, 31);
            using (var g = CreateGraphics()) {
                var scale = g.DpiX / 96f;
                ClientSize = new Size((int)(300 * scale), (int)(80 * scale));
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.ScaleTransform(g.DpiX / 96f, g.DpiY / 96f);
            if (product != null) g.DrawIcon(product, new Rectangle(17, 19, 42, 42));
            using (var title = new Font("Microsoft YaHei UI", 16, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var note = new Font("Microsoft YaHei UI", 13, FontStyle.Regular, GraphicsUnit.Pixel)) {
                g.DrawString(name, title, Brushes.White, 73, 15);
                g.DrawString("正在打开，请稍候…", note, Brushes.LightGray, 73, 43);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && product != null) product.Dispose();
            base.Dispose(disposing);
        }
    }

    static void ShowStarting(Task pending)
    {
        using (var splash = new Starting())
        using (var timer = new Timer { Interval = 65 }) {
            if (pending.IsCompleted) return;
            var clock = Stopwatch.StartNew();
            timer.Tick += delegate {
                if (pending.IsCompleted || clock.ElapsedMilliseconds >= WatchMs) splash.Close();
            };
            timer.Start();
            Application.Run(splash);
        }
    }

    static bool Ready(string path)
    {
        bool found = false;
        foreach (var host in Process.GetProcessesByName("opendesk-ui-host")) using (host) {
            try {
                if (!string.Equals(host.MainModule.FileName, path, StringComparison.OrdinalIgnoreCase)) continue;
                found = host.MainWindowHandle != IntPtr.Zero;
                if (found) return true;
                int id = host.Id;
                EnumWindows(delegate(IntPtr h, IntPtr ignored) {
                    int owner;
                    GetWindowThreadProcessId(h, out owner);
                    found = owner == id && IsWindowVisible(h);
                    return !found;
                }, IntPtr.Zero);
                if (found) return true;
            } catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
        return found;
    }

    internal static ProcessStartInfo Prepare(string home, string app)
    {
        string dir = Path.Combine(home, "Programs", app);
        string state = Path.Combine(home, "State", app == "codex-prompt-shortcuts" ? "OpenDesk" : app);
        foreach (string file in new[] { "opendesk-desktop.exe", "app-mode/opendesk.app.json",
                                        "ui-host/opendesk-ui-host.exe", "ui-host/opendesk-ui-host.dll" }) {
            if (!File.Exists(Path.Combine(dir, file)))
                throw new IOException("缺少 " + file + "。请完整解压便携包并保留 State 目录。");
        }
        var psi = new ProcessStartInfo(Path.Combine(dir, "opendesk-desktop.exe")) {
            WorkingDirectory = dir, UseShellExecute = false
        };
        var keys = new[] { "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "OPENDESK_APP_DATA_DIR" };
        var dirs = new[] { "profile", "profile", "profile/roaming", "profile/local", "temp", "temp", "data" };
        for (int i = 0; i < keys.Length; i++)
            psi.EnvironmentVariables[keys[i]] = Directory.CreateDirectory(Path.Combine(state, dirs[i])).FullName;
        return psi;
    }

    internal static void Launch(Func<Process> start, Func<bool> ready, Action<Task> show)
    {
        // Process.Start itself can block on a fresh copy. Start the feedback
        // clock before that call, keeping the original STA free to paint.
        var pending = Task.Run(delegate {
            using (var child = start()) {
                // Even with a visible host the desktop must run once to perform
                // single-instance activation and report any early exit error.
                if (!child.WaitForExit(GraceMs)) {
                    var clock = Stopwatch.StartNew();
                    while (!ready() && clock.ElapsedMilliseconds < WatchMs) {
                        if (child.WaitForExit(130)) break;
                    }
                }
                if (child.HasExited && child.ExitCode != 0)
                    throw new IOException("程序启动失败，退出码 " + child.ExitCode + "。请检查应用目录和 WebView2 运行时。");
            }
        });
        try {
            if (Task.WaitAny(new[] { pending }, FeedbackMs) < 0 && !ready() && !pending.IsCompleted)
                show(pending);
        } finally {
            // Closing the splash never cancels or retries the launch.
            pending.GetAwaiter().GetResult();
        }
    }

    static Process Start(string home, string app, string expected)
    {
        var psi = Prepare(home, app);
        foreach (var other in Process.GetProcessesByName("opendesk-ui-host")) using (other) {
            try {
                if (string.Equals(expected, other.MainModule.FileName, StringComparison.OrdinalIgnoreCase))
                    AllowSetForegroundWindow(other.Id);
            } catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
        return Process.Start(psi);
    }

    [STAThread]
    static int Main()
    {
        SetProcessDPIAware();
        try {
            const string app = "__PACKAGE__";
            string home = Application.StartupPath;
            string expected = Path.Combine(home, "Programs", app, "ui-host", "opendesk-ui-host.exe");
            Launch(() => Start(home, app, expected), () => Ready(expected), ShowStarting);
            return 0;
        } catch (Exception e) {
            MessageBox.Show(e.Message, "OpenDesk", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
