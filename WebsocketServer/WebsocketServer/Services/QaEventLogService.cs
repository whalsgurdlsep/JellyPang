using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Text.Unicode;

namespace WebsocketServer.Services;

/// <summary>
/// 게임 무관(Game-Agnostic) QA / 테스트 이벤트 로거입니다.
/// 클라이언트나 릴레이 서버에서 전달된 임의 JSON 이벤트를 해석하지 않고
/// 터미널 콘솔 + 일별 JSONL 파일(logs/qa-YYYY-MM-DD.jsonl)에 기록합니다.
/// </summary>
public sealed class QaEventLogService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private static readonly Regex SafeDateRegex = new(@"^\d{4}-\d{2}-\d{2}$", RegexOptions.Compiled);

    private readonly object _writeLock = new();
    private readonly ILogger<QaEventLogService> _logger;
    private readonly bool _enabled;
    private readonly string _logDir;
    private readonly int _retainDays;

    public bool Enabled => _enabled;
    public string LogDirectory => _logDir;

    public QaEventLogService(
        IConfiguration configuration,
        IHostEnvironment environment,
        ILogger<QaEventLogService> logger)
    {
        _logger = logger;
        _enabled = configuration.GetValue("QaLog:Enabled", true);
        var rawDir = configuration.GetValue("QaLog:Directory", "logs") ?? "logs";
        _logDir = Path.IsPathRooted(rawDir)
            ? rawDir
            : Path.Combine(environment.ContentRootPath, rawDir);
        _retainDays = Math.Max(0, configuration.GetValue("QaLog:RetainDays", 7));

        if (_enabled)
        {
            try
            {
                Directory.CreateDirectory(_logDir);
                CleanupOldFiles();
                _logger.LogInformation("QA event logging enabled. Directory={Dir}, RetainDays={RetainDays}", _logDir, _retainDays);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to initialize QA log directory: {Dir}", _logDir);
            }
        }
    }

    public void Record(
        string source,
        string eventName,
        string? room,
        string? senderId,
        string? sender,
        JsonElement? data)
    {
        if (!_enabled)
        {
            return;
        }

        var cleanEvent = SanitizeEventName(eventName);
        var nowLocal = DateTimeOffset.Now;
        var nowMs = nowLocal.ToUnixTimeMilliseconds();

        var entry = new
        {
            timestamp = nowLocal.ToString("yyyy-MM-dd HH:mm:ss.fff zzz"),
            serverTimeMs = nowMs,
            source = string.IsNullOrWhiteSpace(source) ? "client" : source,
            @event = cleanEvent,
            room = string.IsNullOrWhiteSpace(room) ? null : room,
            senderId = string.IsNullOrWhiteSpace(senderId) ? null : senderId,
            sender = string.IsNullOrWhiteSpace(sender) ? null : sender,
            data = data.HasValue && data.Value.ValueKind != JsonValueKind.Undefined && data.Value.ValueKind != JsonValueKind.Null
                ? data.Value
                : (JsonElement?)null
        };

        var jsonLine = JsonSerializer.Serialize(entry, JsonOptions);
        var filePath = Path.Combine(_logDir, $"qa-{nowLocal:yyyy-MM-dd}.jsonl");

        try
        {
            lock (_writeLock)
            {
                Directory.CreateDirectory(_logDir);
                File.AppendAllText(filePath, jsonLine + Environment.NewLine, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to append QA log entry to {File}", filePath);
        }

        var dataPreview = entry.data.HasValue ? entry.data.Value.GetRawText() : "{}";
        if (dataPreview.Length > 400)
        {
            dataPreview = dataPreview[..400] + "...";
        }

        _logger.LogInformation(
            "[QA][{Event}] room={Room} sender={Sender}({SenderId}) data={Data}",
            cleanEvent,
            room ?? "-",
            sender ?? "-",
            senderId ?? "-",
            dataPreview);
    }

    public IReadOnlyList<string> ListLogDates()
    {
        if (!Directory.Exists(_logDir))
        {
            return Array.Empty<string>();
        }

        var dates = new List<string>();
        foreach (var file in Directory.GetFiles(_logDir, "qa-*.jsonl"))
        {
            var name = Path.GetFileNameWithoutExtension(file);
            if (name.StartsWith("qa-", StringComparison.OrdinalIgnoreCase))
            {
                var datePart = name[3..];
                if (SafeDateRegex.IsMatch(datePart))
                {
                    dates.Add(datePart);
                }
            }
        }

        dates.Sort(StringComparer.Ordinal);
        dates.Reverse();
        return dates;
    }

    public string? TryGetLogFilePath(string? date)
    {
        var targetDate = string.IsNullOrWhiteSpace(date)
            ? DateTimeOffset.Now.ToString("yyyy-MM-dd")
            : date.Trim();

        if (!SafeDateRegex.IsMatch(targetDate))
        {
            return null;
        }

        var path = Path.Combine(_logDir, $"qa-{targetDate}.jsonl");
        return File.Exists(path) ? path : null;
    }

    public IReadOnlyList<JsonElement> ReadRecent(string? date, int limit = 200)
    {
        var path = TryGetLogFilePath(date);
        if (path is null)
        {
            return Array.Empty<JsonElement>();
        }

        var clampedLimit = Math.Clamp(limit, 1, 2000);
        string[] lines;
        lock (_writeLock)
        {
            lines = File.ReadAllLines(path, Encoding.UTF8);
        }

        var start = Math.Max(0, lines.Length - clampedLimit);
        var list = new List<JsonElement>(lines.Length - start);
        for (var i = start; i < lines.Length; i++)
        {
            var line = lines[i].Trim();
            if (string.IsNullOrEmpty(line)) continue;
            try
            {
                using var doc = JsonDocument.Parse(line);
                list.Add(doc.RootElement.Clone());
            }
            catch (JsonException)
            {
                // 손상된 줄은 건너뜀
            }
        }

        return list;
    }

    private void CleanupOldFiles()
    {
        if (_retainDays <= 0 || !Directory.Exists(_logDir))
        {
            return;
        }

        var cutoff = DateTime.Now.Date.AddDays(-_retainDays);
        foreach (var file in Directory.GetFiles(_logDir, "qa-*.jsonl"))
        {
            var name = Path.GetFileNameWithoutExtension(file);
            if (name.Length == 13 &&
                name.StartsWith("qa-", StringComparison.OrdinalIgnoreCase) &&
                DateTime.TryParseExact(name[3..], "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out var fileDate) &&
                fileDate < cutoff)
            {
                try
                {
                    File.Delete(file);
                }
                catch
                {
                    // 삭제 실패 무시
                }
            }
        }
    }

    private static string SanitizeEventName(string? raw)
    {
        var cleaned = Regex.Replace((raw ?? string.Empty).Trim(), @"[^a-zA-Z0-9_.:-]+", "_");
        if (string.IsNullOrEmpty(cleaned)) return "event";
        return cleaned.Length > 48 ? cleaned[..48] : cleaned;
    }
}
