using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenDesk.UIHost;

internal static class Program
{
    internal const string Protocol = "1.16.0";
    private const int MaxFrameBytes = 8 * 1024 * 1024;
    // A fixed 8 MiB HTML snapshot can expand sixfold as a JSON string.
    private const int MaxTrustedFrameBytes = 6 * TrustedWebPolicy.MaxHtmlBytes + 64 * 1024;
    private static readonly object OutputLock = new();
    private static StreamWriter? output;
    [STAThread]
    private static void Main()
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using var input = new StreamReader(Console.OpenStandardInput(), TrustedWebPolicy.Utf8, false, 65536);
        output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        using var dispatcher = new Control();
        _ = dispatcher.Handle;
        using var context = new ApplicationContext();
        string? trustedWindowReason = TrustedWebSurface.ProbeUnavailableReason();
        using var host = new Host(trustedWindowReason);
        var capabilities = new JsonObject {
            ["trustedWindow"] = trustedWindowReason is null,
            ["dynamicChrome"] = trustedWindowReason is null
        };
        if (trustedWindowReason is not null) capabilities["trustedWindowReason"] = trustedWindowReason;
        Emit(new JsonObject { ["version"] = Protocol, ["kind"] = "hello", ["capabilities"] = capabilities });
        // One request at a time, all GUI/COM operations on the STA owner. Native
        // callbacks may still run while an awaited WebView2 operation completes.
        var reader = Task.Run(async () => {
            try {
                var frames = new ProtocolInput(input);
                while (true) {
                    var line = await frames.Read();
                    if (line is null) break;
                    int bytes = TrustedWebPolicy.Utf8.GetByteCount(line);
                    if (bytes > MaxTrustedFrameBytes) throw new InvalidDataException("UI protocol frame exceeds the trusted HTML transport limit");
                    var request = JsonNode.Parse(line) as JsonObject ?? throw new InvalidDataException("UI request must be an object");
                    if (bytes > MaxFrameBytes &&
                        (J.S(request, "operation") != "create" || request["payload"] is not JsonObject payload || payload["trustedContent"] is not JsonObject))
                        throw new InvalidDataException("ordinary UI protocol frame exceeds 8 MiB");
                    var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                    dispatcher.BeginInvoke(new Action(async () => {
                        try {
                            await host.Handle(request);
                            done.TrySetResult();
                        } catch (Exception e) { done.TrySetException(e); }
                    }));
                    await done.Task;
                    if (J.S(request, "operation") == "shutdown") break;
                }
            } catch (Exception e) { Console.Error.WriteLine("native UI transport: " + e.Message); }
            finally { if (!dispatcher.IsDisposed) dispatcher.BeginInvoke(new Action(async () => { await host.Shutdown(); context.ExitThread(); })); }
        });
        Application.Run(context);
        host.Dispose();
        output.Dispose();
    }

    private sealed class ProtocolInput(StreamReader input)
    {
        private readonly char[] buffer = new char[65536];
        private int position, end;

        internal async Task<string?> Read()
        {
            StringBuilder? frame = null;
            while (true)
            {
                if (position == end)
                {
                    end = await input.ReadAsync(buffer.AsMemory());
                    position = 0;
                    if (end == 0) return frame?.ToString();
                }
                int newline = Array.IndexOf(buffer, '\n', position, end - position);
                int length = (newline < 0 ? end : newline) - position;
                if ((frame?.Length ?? 0) + length > MaxTrustedFrameBytes)
                    throw new InvalidDataException("UI protocol frame exceeds the trusted HTML transport limit");
                if (newline >= 0 && frame is null)
                {
                    string line = new(buffer, position, length);
                    position = newline + 1;
                    return line;
                }
                (frame ??= new StringBuilder()).Append(buffer, position, length);
                position += length;
                if (newline >= 0)
                {
                    position++;
                    return frame.ToString();
                }
            }
        }
    }
    internal static void Emit(JsonObject value)
    {
        lock (OutputLock) output?.WriteLine(value.ToJsonString());
    }

    internal static void EmitTrustedMessage(JsonObject fields, string messageJson)
    {
        using var line = new MemoryStream();
        using (var writer = new Utf8JsonWriter(line))
        {
            writer.WriteStartObject();
            writer.WriteString("version", Protocol);
            writer.WriteString("kind", "event");
            writer.WriteStartObject("event");
            foreach (var (name, value) in fields)
            {
                writer.WritePropertyName(name);
                if (value is null) writer.WriteNullValue();
                else value.WriteTo(writer);
            }
            writer.WritePropertyName("value");
            // Preserve the validated UTF-8 length across the NDJSON boundary.
            writer.WriteRawValue(messageJson);
            writer.WriteEndObject();
            writer.WriteEndObject();
        }
        lock (OutputLock) output?.WriteLine(Encoding.UTF8.GetString(line.GetBuffer(), 0, (int)line.Length));
    }
}

internal static class J
{
    internal static string S(JsonNode? o, string key, string fallback = "") => o?[key]?.GetValue<string>() ?? fallback;
    internal static bool B(JsonNode? o, string key, bool fallback = false) => o?[key]?.GetValue<bool>() ?? fallback;
    internal static double N(JsonNode? o, string key, double fallback = 0) {
        if(o?[key] is not JsonValue value)return fallback;
        if(value.TryGetValue<double>(out var d))return d;
        if(value.TryGetValue<int>(out var i))return i;
        if(value.TryGetValue<long>(out var l))return l;
        if(value.TryGetValue<float>(out var f))return f;
        throw new HostError("INVALID_SPEC",key+" must be a number");
    }
    internal static int I(JsonNode? o, string key, int fallback = 0) => (int)N(o, key, fallback);
    internal static JsonObject O(JsonNode? o, string key) => o?[key] as JsonObject ?? new JsonObject();
    internal static JsonArray A(JsonNode? o, string key) => o?[key] as JsonArray ?? new JsonArray();
    internal static JsonObject Copy(JsonObject o) => (JsonObject)o.DeepClone();
    // Only desktop rectangles cross this boundary. Local control bounds are already logical.
    internal static JsonObject Rect(Rectangle pixels)
    {
        var r = Native.MapDesktop(pixels, toPixels: false);
        return new() { ["x"] = r.X, ["y"] = r.Y, ["width"] = r.Width, ["height"] = r.Height };
    }
    internal static Rectangle Rect(JsonNode? o) => Native.MapDesktop(new Rectangle(I(o,"x"), I(o,"y"), I(o,"width"), I(o,"height")), toPixels: true);
}

internal sealed class HostError : Exception
{
    internal readonly string Code;
    internal readonly string? Capability;
    internal HostError(string code, string message, string? capability = null) : base(message) { Code = code; Capability = capability; }
}
