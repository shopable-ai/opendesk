// Compile alongside Entry.cs with /main:LauncherTests. Only this test binary is
// launched. No desktop, Win32 or OpenDesk calls are made by these fixtures.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;

internal static class LauncherTests
{
    static void Check(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
    }

    static Process Child(string root, string role)
    {
        string host = Process.GetCurrentProcess().MainModule.FileName;
        string args = Path.GetFileNameWithoutExtension(host).Equals("dotnet", StringComparison.OrdinalIgnoreCase)
            ? "\"" + Assembly.GetExecutingAssembly().Location + "\" " + role : role;
        return Process.Start(new ProcessStartInfo(host, args) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true
        });
    }

    // The desktop owns the instance. The launcher must still start a secondary
    // and let it request activation and exit, even if a window is visible.
    static int Desktop(string role)
    {
        if (role == "error") return 17;
        if (role != "desktop") return 18;
        if (File.Exists("owner")) {
            File.AppendAllText("activate", "ack");
            return 0;
        }
        File.WriteAllText("owner", Process.GetCurrentProcess().Id.ToString());
        if (!SpinWait.SpinUntil(() => File.Exists("quit"), 10000)) return 19;
        File.Delete("owner");
        File.Delete("quit");
        return 0;
    }

    static void TestLifecycle(string root)
    {
        string owner = Path.Combine(root, "owner");
        Func<bool> ready = () => File.Exists(owner);
        int launches = 0, prompts = 0;
        Func<Process> start = () => { Interlocked.Increment(ref launches); return Child(root, "desktop"); };
        using (var feedback = new ManualResetEventSlim()) {
            // Hold process creation until the UI thread can display feedback.
            Entry.Launch(() => {
                Check(feedback.Wait(3000), "feedback blocked behind Process.Start");
                return start();
            }, ready, pending => {
                Check(!pending.IsCompleted && launches == 0, "feedback was too late");
                prompts++;
                feedback.Set();
            });
        }
        Check(prompts == 1 && launches == 1 && ready(), "first launch");
        string first = File.ReadAllText(owner);
        using (var checkedOwner = new ManualResetEventSlim()) {
            Entry.Launch(() => {
                Check(checkedOwner.Wait(3000), "slow activation did not check for the owner");
                return start();
            }, () => { checkedOwner.Set(); return ready(); }, pending => { prompts++; });
        }
        Check(launches == 2 && prompts == 1 && File.ReadAllText(owner) == first &&
              File.ReadAllText(Path.Combine(root, "activate")) == "ack", "missing single-instance ACK");
        Quit(root);
        Entry.Launch(start, ready, pending => { prompts++; });
        Check(launches == 3 && ready() && File.ReadAllText(owner) != first, "reopen after quit");
        Quit(root);
        Console.WriteLine("PASS slow start, single-instance handoff, quit, reopen");
    }

    static void Quit(string root)
    {
        int pid = int.Parse(File.ReadAllText(Path.Combine(root, "owner")));
        using (var child = Process.GetProcessById(pid)) {
            File.WriteAllText(Path.Combine(root, "quit.tmp"), "");
            File.Move(Path.Combine(root, "quit.tmp"), Path.Combine(root, "quit"));
            Check(child.WaitForExit(3000) && !File.Exists(Path.Combine(root, "owner")), "owner failed to quit");
        }
    }

    static void TestFailures(string root)
    {
        try {
            Entry.Launch(() => { throw new IOException("start failure"); }, () => false, pending => { });
            throw new Exception("lost start error");
        } catch (IOException e) { Check(e.Message == "start failure", "wrapped start error"); }
        try {
            Entry.Launch(() => Child(root, "error"), () => false, pending => { });
            throw new Exception("lost exit code");
        } catch (IOException e) { Check(e.Message.Contains("17"), "missing exit code"); }
        Console.WriteLine("PASS start failure and nonzero exit");
    }

    static void TestProfiles(string root)
    {
        var keys = new[] { "USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "OPENDESK_APP_DATA_DIR" };
        var dirs = new[] { "profile", "profile", "profile/roaming", "profile/local", "temp", "temp", "data" };
        foreach (var app in new[] { "OpenDesk", "ai-assistant", "codex-prompt-shortcuts", "screen-recorder",
                                    "timereview", "voice-input-receiver" }) {
            string dir = Path.Combine(root, "Programs", app);
            string state = Path.Combine(root, "State", app == "codex-prompt-shortcuts" ? "OpenDesk" : app);
            foreach (var file in new[] { "opendesk-desktop.exe", "app-mode/opendesk.app.json",
                                         "ui-host/opendesk-ui-host.exe", "ui-host/opendesk-ui-host.dll" }) {
                try {
                    Entry.Prepare(root, app);
                    throw new Exception("incomplete distribution accepted");
                } catch (IOException e) { Check(e.Message.Contains(file), "wrong missing component"); }
                string path = Path.Combine(dir, file);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllText(path, "fixture");
            }
            var psi = Entry.Prepare(root, app);
            Check(psi.WorkingDirectory == dir && psi.FileName == Path.Combine(dir, "opendesk-desktop.exe") &&
                  psi.Arguments == "" && !psi.UseShellExecute, "unexpected desktop entry");
            for (int i = 0; i < keys.Length; i++) {
                string expected = Path.GetFullPath(Path.Combine(state, dirs[i]));
                Check(psi.EnvironmentVariables[keys[i]] == expected && Directory.Exists(expected), app + " " + keys[i]);
            }
        }
        Console.WriteLine("PASS six isolated entries, shared prompt profile and missing files");
    }

    public static int Main(string[] args)
    {
        if (args.Length != 0) return Desktop(args[0]);
        var root = Directory.CreateDirectory(Path.Combine(Path.GetTempPath(), "启动 测试-" + Guid.NewGuid())).FullName;
        try {
            TestProfiles(root);
            TestLifecycle(root);
            TestFailures(root);
            return 0;
        } finally {
            if (File.Exists(Path.Combine(root, "owner"))) Quit(root);
            Directory.Delete(root, true);
        }
    }
}
