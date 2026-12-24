using System.Text.Json;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;
using WebsocketServer.Handlers;
using WebsocketServer.Models;
using WebsocketServer.Services;

var builder = WebApplication.CreateBuilder(args);

// 범용 방 기반 WebSocket 에코/릴레이 서버 서비스 (게임 코어·모드 무관)
builder.Services.AddSingleton<QaEventLogService>();
builder.Services.AddSingleton<RelayServerService>();
builder.Services.AddSingleton<RelayWebSocketHandler>();

// CORS 허용 (분리된 클라이언트/외부 게임 코어에서 REST API 호출 지원)
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy => policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod());
});

var app = builder.Build();

app.UseCors();

var keepAliveSeconds = app.Configuration.GetValue("WebSocketOptions:KeepAliveIntervalSeconds", 30);

app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(keepAliveSeconds)
});

// 3D 모델(.jgmpak, .rgba16fz, .fbx) 및 폰트/오디오/웹매니페스트 등 정적 에셋 MIME 타입 등록
var contentTypeProvider = new FileExtensionContentTypeProvider();
contentTypeProvider.Mappings[".jgmpak"] = "application/octet-stream";
contentTypeProvider.Mappings[".rgba16fz"] = "application/octet-stream";
contentTypeProvider.Mappings[".jgm"] = "application/octet-stream";
contentTypeProvider.Mappings[".webp"] = "image/webp";
contentTypeProvider.Mappings[".m4a"] = "audio/mp4";
contentTypeProvider.Mappings[".webmanifest"] = "application/manifest+json";
contentTypeProvider.Mappings[".fbx"] = "application/octet-stream";
contentTypeProvider.Mappings[".otf"] = "font/otf";
contentTypeProvider.Mappings[".wav"] = "audio/wav";
contentTypeProvider.Mappings[".mp3"] = "audio/mpeg";
contentTypeProvider.Mappings[".svg"] = "image/svg+xml";

// 클라이언트 빌드 출력(JellyGameWeb-main/dist) 및 public 에셋 폴더 탐색
var clientDistPath = ResolveClientDistPath(app.Environment.ContentRootPath);
var clientPublicPath = ResolveClientPublicPath(app.Environment.ContentRootPath);
var hasClientDist = clientDistPath is not null;

static void ApplyNoCacheIfEntryAsset(StaticFileResponseContext ctx)
{
    var reqPath = ctx.Context.Request.Path.Value;
    if (string.Equals(reqPath, "/", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(reqPath, "/index.html", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(reqPath, "/mp/jelly-mp-bridge.css", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(reqPath, "/mp/jelly-mp-bridge.js", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(reqPath, "/mp/jelly-host-engine.js", StringComparison.OrdinalIgnoreCase))
    {
        ctx.Context.Response.Headers.CacheControl = "no-cache";
    }
}

if (hasClientDist)
{
    var distProvider = new PhysicalFileProvider(clientDistPath!);
    app.UseDefaultFiles(new DefaultFilesOptions
    {
        FileProvider = distProvider
    });

    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = distProvider,
        ContentTypeProvider = contentTypeProvider,
        OnPrepareResponse = ApplyNoCacheIfEntryAsset
    });

    if (clientPublicPath is not null)
    {
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(clientPublicPath),
            ContentTypeProvider = contentTypeProvider,
            OnPrepareResponse = ApplyNoCacheIfEntryAsset
        });
    }

    app.Logger.LogInformation("Serving client static build. Dist={Dist}, Public={Public}", clientDistPath, clientPublicPath);
}
else
{
    app.Logger.LogWarning("Client dist folder not found. Run 'npm run build' in JellyGameWeb-main or use Vite dev server with proxy.");
}

// wwwroot 정적 파일 서빙 (/chat.html 등)
app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = contentTypeProvider
});

// ============================================================================
// WebSocket Endpoints (Generic Room Echo / Relay + Unified Chat)
// ============================================================================
app.Map("/ws/relay", async (HttpContext context, RelayWebSocketHandler handler, CancellationToken ct) =>
{
    await handler.HandleAsync(context, ct, defaultClientType: "game");
});

app.Map("/ws/jelly", async (HttpContext context, RelayWebSocketHandler handler, CancellationToken ct) =>
{
    await handler.HandleAsync(context, ct, defaultClientType: "game");
});

// [CHAT DISABLED] 채팅 전용 WebSocket 엔드포인트 비활성화
// app.Map("/ws", async (HttpContext context, RelayWebSocketHandler handler, CancellationToken ct) =>
// {
//     await handler.HandleAsync(context, ct, defaultClientType: "chat");
// });

// ============================================================================
// REST API Endpoints (Generic Room Registry & Clock Sync Only)
// ============================================================================
app.MapGet("/api/time", () => Results.Ok(new
{
    serverTimeMs = RelayServerService.NowMs(),
    iso = DateTimeOffset.UtcNow.ToString("O")
}));

app.MapGet("/api/rooms", (RelayServerService relayService) => Results.Ok(new
{
    serverTimeMs = RelayServerService.NowMs(),
    totalConnections = relayService.ConnectedCount,
    gamePlayers = relayService.GameClientCount,
    chatUsers = relayService.ChatClientCount,
    rooms = relayService.GetRooms()
}));

app.MapPost("/api/rooms", (CreateRoomRequest? req, RelayServerService relayService) =>
{
    var created = relayService.CreateOrGetRoom(req?.RoomId, req?.Label);
    return Results.Ok(new
    {
        serverTimeMs = RelayServerService.NowMs(),
        room = created
    });
});

// 하위호환 별칭
app.MapGet("/api/servers", (RelayServerService relayService) => Results.Ok(new
{
    serverTimeMs = RelayServerService.NowMs(),
    totalConnections = relayService.ConnectedCount,
    gamePlayers = relayService.GameClientCount,
    chatUsers = relayService.ChatClientCount,
    servers = relayService.GetRooms()
}));

app.MapGet("/api/jelly/rooms", (RelayServerService relayService) => Results.Ok(new
{
    serverTimeMs = RelayServerService.NowMs(),
    players = relayService.GameClientCount,
    totalConnections = relayService.ConnectedCount,
    rooms = relayService.GetRooms()
}));

app.MapPost("/api/qa-log", async (HttpContext context, QaEventLogService qaLog) =>
{
    if (!qaLog.Enabled)
    {
        return Results.Ok(new { logged = false });
    }

    using var reader = new StreamReader(context.Request.Body);
    var body = await reader.ReadToEndAsync();
    if (string.IsNullOrWhiteSpace(body) || body.Length > 32768)
    {
        return Results.BadRequest(new { error = "Invalid QA log payload" });
    }

    try
    {
        using var doc = JsonDocument.Parse(body);
        if (doc.RootElement.ValueKind != JsonValueKind.Object)
        {
            return Results.BadRequest(new { error = "JSON object required" });
        }

        var root = doc.RootElement;
        var eventName = root.TryGetProperty("event", out var evProp) && evProp.ValueKind == JsonValueKind.String
            ? evProp.GetString() ?? "http_event"
            : "http_event";
        var room = root.TryGetProperty("room", out var rProp) && rProp.ValueKind == JsonValueKind.String
            ? rProp.GetString()
            : null;
        var senderId = root.TryGetProperty("senderId", out var sidProp) && sidProp.ValueKind == JsonValueKind.String
            ? sidProp.GetString()
            : null;
        var sender = root.TryGetProperty("sender", out var sProp) && sProp.ValueKind == JsonValueKind.String
            ? sProp.GetString()
            : null;
        JsonElement? data = root.TryGetProperty("data", out var dProp)
            ? dProp.Clone()
            : root.Clone();

        qaLog.Record("http", eventName, room, senderId, sender, data);
        return Results.Ok(new { logged = true });
    }
    catch (JsonException)
    {
        return Results.BadRequest(new { error = "Invalid JSON" });
    }
});

app.MapGet("/api/qa-logs", (string? date, int? limit, int? download, QaEventLogService qaLog) =>
{
    if (download == 1)
    {
        var path = qaLog.TryGetLogFilePath(date);
        if (path is null)
        {
            return Results.NotFound(new { error = "Log file not found" });
        }

        return Results.File(path, "application/x-ndjson", Path.GetFileName(path));
    }

    var dates = qaLog.ListLogDates();
    var targetDate = string.IsNullOrWhiteSpace(date)
        ? (dates.Count > 0 ? dates[0] : DateTimeOffset.Now.ToString("yyyy-MM-dd"))
        : date.Trim();
    var events = qaLog.ReadRecent(targetDate, limit ?? 200);
    return Results.Ok(new
    {
        enabled = qaLog.Enabled,
        directory = qaLog.LogDirectory,
        date = targetDate,
        dates,
        count = events.Count,
        events
    });
});

app.MapGet("/api/status", (RelayServerService relayService, QaEventLogService qaLog) => Results.Ok(new
{
    status = "running",
    architecture = "pure-room-echo-relay",
    serverTimeMs = RelayServerService.NowMs(),
    ready = hasClientDist,
    qaLogEnabled = qaLog.Enabled,
    totalConnections = relayService.ConnectedCount,
    gamePlayers = relayService.GameClientCount,
    chatUsers = relayService.ChatClientCount,
    roomCount = relayService.ActiveRoomCount,
    rooms = relayService.GetRooms(),
    endpoints = new
    {
        gameUrl = "/",
        chatUrl = "/chat.html",
        wsRelay = "/ws/relay",
        wsJellyAlias = "/ws/jelly",
        wsChat = "/ws",
        timeApi = "/api/time",
        roomsApi = "/api/rooms",
        qaLogApi = "/api/qa-log",
        qaLogsApi = "/api/qa-logs"
    }
}));

app.Run();

static string? ResolveClientDistPath(string contentRoot)
{
    var dir = new DirectoryInfo(contentRoot);
    for (var i = 0; i < 6 && dir is not null; i++, dir = dir.Parent)
    {
        var separatedDist = Path.Combine(dir.FullName, "JellyGameWeb-main", "dist");
        if (File.Exists(Path.Combine(separatedDist, "index.html")))
        {
            return separatedDist;
        }

        var legacyV2 = Path.Combine(dir.FullName, "jelly-v2-dist");
        if (File.Exists(Path.Combine(legacyV2, "index.html")))
        {
            return legacyV2;
        }
    }

    return null;
}

static string? ResolveClientPublicPath(string contentRoot)
{
    var dir = new DirectoryInfo(contentRoot);
    for (var i = 0; i < 6 && dir is not null; i++, dir = dir.Parent)
    {
        var separatedPublic = Path.Combine(dir.FullName, "JellyGameWeb-main", "public");
        if (Directory.Exists(Path.Combine(separatedPublic, "content")))
        {
            return separatedPublic;
        }
    }

    return null;
}
