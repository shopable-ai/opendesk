using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace OpenDesk.UIHost;

internal sealed class TrustedWebSurface : Surface
{
    // WebView2 SDK 1.0.2903.40 targets this Runtime build. In addition to the
    // probe, initialization must successfully install the required COM APIs.
    private static readonly Version MinimumRuntime = new(131, 0, 2903, 40);
    private const string BrowserArguments =
        "--disable-background-networking --dns-prefetch-disable " +
        "--proxy-server=http://opendesk-blocked.invalid --proxy-bypass-list=<-loopback> " +
        "--host-resolver-rules=\"MAP * ~NOTFOUND\" --force-webrtc-ip-handling-policy=disable_non_proxied_udp";

    private readonly bool allowChromeChange;
    private bool applyingFrame;
    private readonly WebView2 web = new() { Dock = DockStyle.Fill };
    private readonly string url = $"https://{RandomToken()}.opendesk.invalid/index.html";
    private readonly string nonce = RandomToken();
    private readonly TrustedMessageRate messages = new(16);
    private readonly TaskCompletionSource ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private CoreWebView2Environment? environment;
    private CoreWebView2WebResourceResponse? deniedResponse;
    private byte[]? document;
    private string? profile;
    private ulong? navigationId;
    private bool acceptInitialNavigation, documentServed, navigationComplete, bridgeReady, revoked;

    internal TrustedWebSurface(Host host, string session, string id, JsonObject spec)
        : base(host, session, id, ValidateSpec(spec))
    {
        allowChromeChange = J.B(spec, "allowChromeChange");
        Form.FormBorderStyle = FormBorderStyle.Sizable;
        if (allowChromeChange)
        {
            Form.SizeChanged += (_, _) => { if (!applyingFrame) UpdateFrameRegion(); };
            Form.DpiChanged += (_, _) => { if (!applyingFrame) UpdateFrameRegion(); };
        }
        Form.Controls.Add(web);
    }

    internal static string? ProbeUnavailableReason()
    {
        try
        {
            if (HasWebViewOverride())
                return "Windows trusted windows require the installed WebView2 Runtime without WebView2 executable, profile, argument, channel, or debugger overrides";
            return CheckRuntimeVersion(CoreWebView2Environment.GetAvailableBrowserVersionString(null, new CoreWebView2EnvironmentOptions
            {
                ReleaseChannels = CoreWebView2ReleaseChannels.Stable
            }));
        }
        catch (WebView2RuntimeNotFoundException)
        {
            return $"Windows trusted windows require Microsoft Edge WebView2 Runtime {MinimumRuntime} or later";
        }
        catch (Exception e)
        {
            return $"Windows trusted window WebView2 probe failed ({e.GetType().Name}, HRESULT 0x{e.HResult:X8})";
        }
    }

    private static string? CheckRuntimeVersion(string detected) => Version.TryParse(detected, out var version) && version >= MinimumRuntime
        ? null : $"Windows trusted windows require Microsoft Edge WebView2 Runtime {MinimumRuntime} or later (detected: {detected})";

    private static bool HasWebViewOverride()
    {
        string[] variables = ["BROWSER_EXECUTABLE_FOLDER", "USER_DATA_FOLDER", "ADDITIONAL_BROWSER_ARGUMENTS",
            "RELEASE_CHANNEL_PREFERENCE", "CHANNEL_SEARCH_KIND", "RELEASE_CHANNELS", "WAIT_FOR_SCRIPT_DEBUGGER", "PIPE_FOR_SCRIPT_DEBUGGER"];
        if (variables.Any(name => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_" + name)))) return true;

        var ids = new List<string> { "*", Path.GetFileName(Environment.ProcessPath!) };
        if (GetCurrentProcessExplicitAppUserModelID(out var appId) >= 0 && appId != 0)
        {
            try { if (Marshal.PtrToStringUni(appId) is string id) ids.Add(id); }
            finally { Marshal.FreeCoTaskMem(appId); }
        }
        string[] overrides = ["BrowserExecutableFolder", "UserDataFolder", "AdditionalBrowserArguments", "ReleaseChannelPreference", "ChannelSearchKind", "ReleaseChannels"];
        foreach (var hive in new[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser })
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            using var root = RegistryKey.OpenBaseKey(hive, view);
            foreach (string name in overrides)
            {
                using var key = root.OpenSubKey(@"Software\Policies\Microsoft\Edge\WebView2\" + name);
                if (key is not null && ids.Any(id => key.GetValue(id) is object value && value is not "")) return true;
            }
        }
        return false;
    }

    [DllImport("shell32.dll", ExactSpelling = true)]
    private static extern int GetCurrentProcessExplicitAppUserModelID(out nint appId);

    private static string RandomToken() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

    private static JsonObject ValidateSpec(JsonObject spec)
    {
        if (J.S(spec, "kind", "normal") != "normal" || J.S(spec, "chrome", "system") != "system" ||
            J.B(spec, "draggable") || J.B(spec, "resizableWidth") || J.N(spec, "cornerRadius") != 0 ||
            J.B(spec, "centerOnActiveDisplay") || J.B(spec, "keyEvents") || J.S(spec, "interactionGroup") != "")
            throw new HostError("UNSUPPORTED_CAPABILITY", "Windows trusted windows require a normal window with system chrome", "trustedWindow");
        if (J.B(spec, "allowChromeChange") && !J.B(spec, "appOwned"))
            throw new HostError("INVALID_SPEC", "a chrome grant requires an App Mode owner", "dynamicChrome");
        if (spec["trustedContent"] is not JsonObject snapshot || snapshot.Count != 1 ||
            snapshot["html"] is not JsonValue html || !html.TryGetValue<string>(out var value) ||
            TrustedWebPolicy.Utf8.GetByteCount(value) > TrustedWebPolicy.MaxHtmlBytes ||
            spec["content"] is not (null or JsonObject { Count: 0 }) ||
            new[] { "controls", "notification", "toolbar", "measurement", "referenceSelection" }.Any(spec.ContainsKey))
            throw new HostError("INVALID_SPEC", "trusted windows require a separate UTF-8 HTML snapshot of at most 8 MiB", "trustedWindow");
        return spec;
    }

    internal override async Task Initialize()
    {
        InitializeFrame();
        document = TrustedWebPolicy.Utf8.GetBytes(J.S(Spec["trustedContent"], "html"));
        Spec.Remove("trustedContent");
        string folder = Directory.CreateTempSubdirectory("opendesk-trusted-").FullName;
        profile = folder;
        Host.TrackTrustedProfile(folder, null);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        string stage = "creating the isolated environment";
        try
        {
            var options = new CoreWebView2EnvironmentOptions(BrowserArguments)
            {
                ExclusiveUserDataFolderAccess = true,
                ReleaseChannels = CoreWebView2ReleaseChannels.Stable,
                AreBrowserExtensionsEnabled = false
            };
            var creatingEnvironment = CoreWebView2Environment.CreateAsync(null, folder, options);
            try { environment = await creatingEnvironment.WaitAsync(timeout.Token); }
            catch (OperationCanceledException) when (!creatingEnvironment.IsCompleted)
            {
                _ = CleanLateEnvironment(Host, folder, creatingEnvironment);
                throw;
            }
            if (CheckRuntimeVersion(environment.BrowserVersionString) is string reason)
                throw new HostError("UNSUPPORTED_CAPABILITY", reason, "trustedWindow");
            if (!Path.GetFullPath(environment.UserDataFolder).Equals(folder, StringComparison.OrdinalIgnoreCase))
                throw new HostError("UNSUPPORTED_CAPABILITY", "WebView2 changed the isolated trusted window profile location", "trustedWindow");
            Host host = Host;
            host.TrackTrustedProfile(folder, environment);
            environment.BrowserProcessExited += (_, _) => host.TryDeleteTrustedProfile(folder);

            stage = "creating the InPrivate controller";
            var controllerOptions = environment.CreateCoreWebView2ControllerOptions();
            controllerOptions.IsInPrivateModeEnabled = true;
            await web.EnsureCoreWebView2Async(environment, controllerOptions).WaitAsync(timeout.Token);
            if (!web.CoreWebView2.Profile.IsInPrivateModeEnabled)
                throw new HostError("UNSUPPORTED_CAPABILITY", "WebView2 did not create an InPrivate trusted window controller", "trustedWindow");

            stage = "installing required browser controls";
            var core = web.CoreWebView2;
            Configure(core);
            // Intercept at Chromium's picker boundary, including controls
            // inside closed shadow trees and direct picker activation.
            await core.CallDevToolsProtocolMethodAsync("Page.setInterceptFileChooserDialog", "{\"enabled\":true}").WaitAsync(timeout.Token);
            using var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("OpenDesk.UIHost.trusted-bridge.js")
                ?? throw new HostError("UI_DRIVER_FAILURE", "trusted WebView2 preload is missing", "trustedWindow");
            using var reader = new StreamReader(resource, TrustedWebPolicy.Utf8);
            var config = new JsonObject { ["url"] = url, ["nonce"] = nonce };
            await core.AddScriptToExecuteOnDocumentCreatedAsync(reader.ReadToEnd().Replace("__CONFIG__", config.ToJsonString())).WaitAsync(timeout.Token);

            stage = "loading the fixed document and awaiting its bridge handshake";
            acceptInitialNavigation = true;
            core.Navigate(url);
            await ready.Task.WaitAsync(timeout.Token);
            if (!IsCurrentDocument(core)) throw new HostError("UI_DRIVER_FAILURE", "trusted WebView2 document lost its authorization", "trustedWindow");
        }
        catch (OperationCanceledException)
        {
            throw new HostError("UI_DRIVER_FAILURE", $"Windows trusted window timed out while {stage}", "trustedWindow");
        }
        catch (Exception e) when (e is not HostError)
        {
            string code = e is NotImplementedException or NotSupportedException or WebView2RuntimeNotFoundException ||
                e.HResult is unchecked((int)0x80004002) or unchecked((int)0x80004001) ? "UNSUPPORTED_CAPABILITY" : "UI_DRIVER_FAILURE";
            throw new HostError(code, $"Windows trusted window failed while {stage} ({e.GetType().Name}, HRESULT 0x{e.HResult:X8}); requires WebView2 Runtime {MinimumRuntime} or later", "trustedWindow");
        }
    }

    private static async Task CleanLateEnvironment(Host host, string folder, Task<CoreWebView2Environment> creating)
    {
        try { await creating; }
        catch (Exception error) { Console.Error.WriteLine($"late trusted WebView2 environment failed (HRESULT 0x{error.HResult:X8})"); }
        host.TryDeleteTrustedProfile(folder);
    }

    private void Configure(CoreWebView2 core)
    {
        var settings = core.Settings;
        // WebView2 reads app-region support at navigation. Only the compact
        // grip is draggable. No bridge command or host object is exposed.
        if (allowChromeChange) settings.IsNonClientRegionSupportEnabled = true;
        settings.IsScriptEnabled = true;
        settings.IsWebMessageEnabled = true;
        settings.AreHostObjectsAllowed = false;
        settings.AreDefaultScriptDialogsEnabled = false;
        settings.AreDevToolsEnabled = false;
        settings.AreDefaultContextMenusEnabled = false;
        settings.IsBuiltInErrorPageEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = false;
        settings.IsZoomControlEnabled = false;
        settings.IsPinchZoomEnabled = false;
        settings.IsSwipeNavigationEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        web.AllowExternalDrop = false;

        core.PermissionRequested += (_, e) => { e.SavesInProfile = false; e.State = CoreWebView2PermissionState.Deny; };
        core.ScreenCaptureStarting += (_, e) => { e.Handled = true; e.Cancel = true; };
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.DownloadStarting += (_, e) => { e.Handled = true; e.Cancel = true; };
        core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
        core.BasicAuthenticationRequested += (_, e) => e.Cancel = true;
        core.ClientCertificateRequested += (_, e) => { e.Cancel = true; e.Handled = true; };
        core.FrameNavigationStarting += (_, e) => e.Cancel = true;
        core.ProcessFailed += (_, _) => Revoke("webview-failed", "trusted WebView2 process failed");
        core.NavigationStarting += (_, e) =>
        {
            if (acceptInitialNavigation && !revoked && !e.IsRedirected && e.Uri == url)
            {
                acceptInitialNavigation = false;
                navigationId = e.NavigationId;
            }
            else e.Cancel = true;
        };
        core.SourceChanged += (_, _) =>
        {
            if (documentServed && core.Source != url) Revoke("document-changed", "trusted window navigated away from its fixed document");
        };
        core.NavigationCompleted += (_, e) =>
        {
            if (e.NavigationId != navigationId) return;
            if (e.IsSuccess && documentServed && core.Source == url)
            {
                navigationComplete = true;
                CompleteHandshake();
            }
            else Revoke("navigation-failed", "trusted WebView2 navigation was not served by the fixed resource interceptor: " + e.WebErrorStatus);
        };
        deniedResponse = environment!.CreateWebResourceResponse(new MemoryStream(), 403, "Forbidden", "Content-Type: text/plain\r\nCache-Control: no-store");
        core.WebResourceRequested += ResourceRequested;
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebMessageReceived += MessageReceived; // The Core event receives top-level document messages only.
    }

    private void ResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            e.Response = deniedResponse!;
            if (revoked || document is null || documentServed || e.Request.Uri != url ||
                e.Request.Method != "GET" || e.ResourceContext != CoreWebView2WebResourceContext.Document) return;

            e.Response = environment!.CreateWebResourceResponse(new MemoryStream(document, writable: false), 200, "OK", TrustedWebPolicy.DocumentHeaders);
            documentServed = true;
            document = null;
        }
        catch (Exception)
        {
            // Tear down an interception failure instead of continuing with a weakened browser.
            try { (sender as CoreWebView2)?.Stop(); }
            catch (Exception) { }
            finally { Revoke("resource-interceptor-failed", "trusted WebView2 could not enforce the resource interceptor"); }
        }
    }

    private void MessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (sender is not CoreWebView2 core || !IsCurrentDocument(core) || e.Source != url) return;
        long now = Stopwatch.GetTimestamp();
        if (!messages.Take(now) || !Host.TrustedMessages.Take(now))
        {
            Revoke("message-rate-limit", "trusted WebView2 message rate exceeded");
            return;
        }
        string text;
        try { text = e.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }

        if (TrustedWebPolicy.ReadEnvelope(text, nonce) is not { } message) return;
        if (message.Kind == "ready" && !bridgeReady)
        {
            bridgeReady = true;
            CompleteHandshake();
        }
        else if (message.Kind == "message" && bridgeReady && navigationComplete && Registered)
            Emit("message", messageJson: message.Json);
    }

    private bool IsCurrentDocument(CoreWebView2 core) => !Closed && !revoked && documentServed && core.Source == url;

    private void CompleteHandshake()
    {
        if (bridgeReady && navigationComplete) ready.TrySetResult();
    }

    private void Revoke(string reason, string message)
    {
        if (revoked) return;
        revoked = true;
        if (!Registered) ready.TrySetException(new HostError("UI_DRIVER_FAILURE", message, "trustedWindow"));
        else Form.BeginInvoke(new Action(() => Close(reason)));
    }

    protected override void OnShown() => web.Focus();

    internal override JsonObject State()
    {
        var result = base.State();
        result["chrome"] = Form.FormBorderStyle == FormBorderStyle.None ? "none" : "system";
        return result;
    }

    private void UpdateFrameRegion()
    {
        // CSS alone leaves the WebView background and HWND hit area square.
        // WinForms disposes the previous region when it is replaced or cleared.
        Form.Region = Form.FormBorderStyle == FormBorderStyle.None && Form.WindowState == FormWindowState.Normal
            ? Native.RoundedRegion(Form.Size, Form.DeviceDpi, 13) : null;
    }

    private void ApplyFrame(Rectangle frame, FormBorderStyle style)
    {
        var previous = Form.FormBorderStyle;
        var state = Form.WindowState;
        var bounds = state == FormWindowState.Normal ? Native.Bounds(Form.Handle) : Form.RestoreBounds;
        Form.SuspendLayout();
        applyingFrame = true;
        try
        {
            if (state != FormWindowState.Normal) Form.WindowState = FormWindowState.Normal;
            if (style != previous) Form.FormBorderStyle = style;
            Native.Place(Form, frame);
            UpdateFrameRegion();
        }
        catch
        {
            Form.FormBorderStyle = previous;
            Native.Place(Form, bounds);
            Form.WindowState = state;
            UpdateFrameRegion();
            throw;
        }
        finally
        {
            applyingFrame = false;
            Form.ResumeLayout(true);
        }
    }

    internal override Task<JsonNode?> Apply(string operation, JsonObject payload)
    {
        if (operation is "setDraggable" or "enableManagedClose" || (operation == "show" && J.B(payload, "focus")))
            throw new HostError("UNSUPPORTED_CAPABILITY", "operation is not supported for Windows trusted windows: " + operation, "trustedWindow");
        if (operation == "setBounds" && payload.ContainsKey("chrome"))
        {
            if (!allowChromeChange)
                throw new HostError("UNSUPPORTED_CAPABILITY", "this window cannot change chrome", "dynamicChrome");
            if (payload["chrome"] is not JsonValue field || !field.TryGetValue<string>(out var chrome) || chrome is not ("system" or "none"))
                throw new HostError("INVALID_SPEC", "chrome must be system or none", "dynamicChrome");
            // Validate and map the outer frame before changing any WinForms state.
            var frame = J.Rect(payload);
            if (frame.Width <= 0 || frame.Height <= 0)
                throw new HostError("INVALID_SPEC", "window dimensions must be positive");
            ApplyFrame(frame, chrome == "none" ? FormBorderStyle.None : FormBorderStyle.Sizable);
            Revision++;
            return Task.FromResult<JsonNode?>(State());
        }
        if (operation != "postMessage") return base.Apply(operation, payload);

        var core = web.CoreWebView2;
        if (core is null || !bridgeReady || !navigationComplete || !IsCurrentDocument(core))
            throw new HostError("INVALID_STATE", "trusted WebView2 bridge is closed or is not ready", "trustedWindow");
        if (payload["json"] is not JsonValue value || !value.TryGetValue<string>(out var json) || !TrustedWebPolicy.IsMessage(json))
            throw new HostError("INVALID_SPEC", "message must be bounded UTF-8 JSON", "trustedWindow");
        core.PostWebMessageAsJson(new JsonObject { ["nonce"] = nonce, ["kind"] = "message", ["json"] = json }.ToJsonString());
        return Task.FromResult<JsonNode?>(null);
    }

    protected override void Release()
    {
        revoked = true;
        try { web.Dispose(); }
        catch (Exception e) { Console.Error.WriteLine($"trusted WebView2 controller disposal failed (HRESULT 0x{e.HResult:X8})"); }
        document = null;
        deniedResponse = null;
        environment = null;
        if (profile is not null) Host.TryDeleteTrustedProfile(profile);
    }
}
