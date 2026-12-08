using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace OpenDesk.UIHost;

internal static class TrustedWebPolicy
{
    internal const int MaxHtmlBytes = 8 * 1024 * 1024;
    internal const int MaxMessageBytes = 64 * 1024;
    private const int MaxEnvelopeBytes = 6 * MaxMessageBytes + 256;
    internal static readonly UTF8Encoding Utf8 = new(false, true);

    internal const string DocumentHeaders =
        "Content-Type: text/html; charset=utf-8\r\n" +
        "Cache-Control: no-store\r\n" +
        "X-Content-Type-Options: nosniff\r\n" +
        "Referrer-Policy: no-referrer\r\n" +
        "X-DNS-Prefetch-Control: off\r\n" +
        "Permissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=(), " +
            "publickey-credentials-get=(), publickey-credentials-create=(), usb=(), serial=(), hid=()\r\n" +
        "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; " +
            "style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; " +
            "worker-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; " +
            "frame-ancestors 'none'; sandbox allow-scripts allow-same-origin";

    internal static bool IsMessage(string json)
    {
        if (!WithinLimit(json, MaxMessageBytes)) return false;
        try
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 33 });
            int nodes = 0;
            return CountValue(doc.RootElement, 0, ref nodes);
        }
        catch (JsonException) { return false; }
    }

    private static bool CountValue(JsonElement value, int depth, ref int nodes)
    {
        if (depth > 32 || ++nodes > 4096) return false;
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var item in value.EnumerateObject())
                    if (!CountValue(item.Value, depth + 1, ref nodes)) return false;
                break;
            case JsonValueKind.Array:
                foreach (var item in value.EnumerateArray())
                    if (!CountValue(item, depth + 1, ref nodes)) return false;
                break;
            case JsonValueKind.Number:
                return value.TryGetDouble(out double number) && double.IsFinite(number);
        }
        return true;
    }

    internal static (string Kind, string Json)? ReadEnvelope(string text, string nonce)
    {
        if (!WithinLimit(text, MaxEnvelopeBytes)) return null;
        try
        {
            using var doc = JsonDocument.Parse(text, new JsonDocumentOptions { MaxDepth = 2 });
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;
            string? kind = null, json = null, token = null;
            foreach (var member in doc.RootElement.EnumerateObject())
            {
                if (member.Value.ValueKind != JsonValueKind.String) return null;
                switch (member.Name)
                {
                    case "nonce" when token is null: token = member.Value.GetString(); break;
                    case "kind" when kind is null: kind = member.Value.GetString(); break;
                    case "json" when json is null: json = member.Value.GetString(); break;
                    default: return null;
                }
            }
            if (token != nonce || json is null) return null;
            if (kind == "ready" && json == "null") return (kind, json);
            if (kind == "message" && !json.Contains('\r') && !json.Contains('\n') && IsMessage(json)) return (kind, json);
        }
        catch (JsonException) { }
        catch (InvalidOperationException) { } // Invalid escaped Unicode in an envelope string.
        return null;
    }

    private static bool WithinLimit(string text, int maximum)
    {
        if (text.Length > maximum) return false;
        try { return Utf8.GetByteCount(text) <= maximum; }
        catch (EncoderFallbackException) { return false; }
    }
}

// A token bucket shared on the STA. Charge before copying browser messages over COM.
internal sealed class TrustedMessageRate
{
    private readonly double perSecond;
    private double tokens;
    private long updatedAt = Stopwatch.GetTimestamp();

    internal TrustedMessageRate(double perSecond) => this.perSecond = tokens = perSecond;

    internal bool Take(long now)
    {
        tokens = Math.Min(perSecond, tokens + Math.Max(0, now - updatedAt) * perSecond / Stopwatch.Frequency);
        updatedAt = now;
        if (tokens < 1) return false;
        tokens--;
        return true;
    }
}
