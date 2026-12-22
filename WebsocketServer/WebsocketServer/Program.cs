using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;
using WebsocketServer.Handlers;
using WebsocketServer.Models;
using WebsocketServer.Services;

var builder = WebApplication.CreateBuilder(args);

// 통합 게임 + 채팅 + 매치 라이프사이클 허브 서비스
builder.Services.AddSingleton<JellyMultiplayerService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<JellyMultiplayerService>());
builder.Services.AddSingleton<JellyWebSocketHandler>();

// 기존 Circle Arena 프로토타입 게임 엔진 유지 (/arena.html, /ws/game)
builder.Services.AddSingleton<GameEngineService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<GameEngineService>());
builder.Services.AddSingleton<GameWebSocketHandler>();

// CORS 허용 (외부 클라이언트/프론트엔드에서 REST API 호출 가능하도록 API 형태 지원)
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

// 3D 모델(.jgmpak, .rgba16fz, .fbx) 및 폰트/오디오/웹매니페스트 등 게임 에셋 MIME 타입 등록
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

// 바깥 JellyGameWeb-main(원본 무수정) 빌드 출력(jelly-v2-dist) 및 public 에셋 폴더 탐색
var jellyV2DistPath = ResolveJellyV2DistPath(app.Environment.ContentRootPath);
var jellyV2PublicPath = ResolveJellyV2PublicPath(app.Environment.ContentRootPath);
var legacyDistPath = ResolveLegacyJellyDistPath(app.Environment.ContentRootPath);

var useJellyV2 = jellyV2DistPath is not null && jellyV2PublicPath is not null;

if (useJellyV2)
{
    var indexHtmlPath = Path.Combine(jellyV2DistPath!, "index.html");

    string GetBridgeVersion(string fileName)
    {
        var webRoot = app.Environment.WebRootPath;
        if (!string.IsNullOrEmpty(webRoot))
        {
            var fullPath = Path.Combine(webRoot, fileName);
            if (File.Exists(fullPath))
            {
                return File.GetLastWriteTimeUtc(fullPath).Ticks.ToString();
            }
        }
        return "1";
    }

    async Task ServeInjectedIndexAsync(HttpContext ctx)
    {
        var cssVer = GetBridgeVersion("jelly-mp-bridge.css");
        var jsVer = GetBridgeVersion("jelly-mp-bridge.js");
        var bridgeInjection =
            $"    <link rel=\"stylesheet\" href=\"/jelly-mp-bridge.css?v={cssVer}\" />\n" +
            $"    <script src=\"/jelly-mp-bridge.js?v={jsVer}\"></script>\n";

        var html = await File.ReadAllTextAsync(indexHtmlPath, ctx.RequestAborted);
        var headCloseIdx = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        if (headCloseIdx >= 0)
        {
            html = html.Insert(headCloseIdx, bridgeInjection);
        }
        else
        {
            html += "\n" + bridgeInjection;
        }

        ctx.Response.ContentType = "text/html; charset=utf-8";
        ctx.Response.Headers.CacheControl = "no-cache";
        await ctx.Response.WriteAsync(html, ctx.RequestAborted);
    }

    app.MapGet("/", ServeInjectedIndexAsync);
    app.MapGet("/index.html", ServeInjectedIndexAsync);

    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(jellyV2DistPath!),
        ContentTypeProvider = contentTypeProvider
    });

    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(jellyV2PublicPath!),
        ContentTypeProvider = contentTypeProvider
    });

    app.Logger.LogInformation("Serving JellyGameWeb v2 (unmodified) with Unified Match API + MP bridge. Dist={Dist}, Public={Public}", jellyV2DistPath, jellyV2PublicPath);
}
else if (legacyDistPath is not null)
{
    var jellyProvider = new PhysicalFileProvider(legacyDistPath);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = jellyProvider });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = jellyProvider, ContentTypeProvider = contentTypeProvider });
    app.Logger.LogInformation("Serving legacy JellyGameWeb from: {Path}", legacyDistPath);
}
else
{
    app.Logger.LogWarning("JellyGameWeb dist folder not found.");
}

app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = contentTypeProvider,
    OnPrepareResponse = ctx =>
    {
        var reqPath = ctx.Context.Request.Path.Value;
        if (string.Equals(reqPath, "/jelly-mp-bridge.css", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(reqPath, "/jelly-mp-bridge.js", StringComparison.OrdinalIgnoreCase))
        {
            ctx.Context.Response.Headers.CacheControl = "no-cache";
        }
    }
});

// ============================================================================
// WebSocket Endpoints (Unified Game + Chat + Match Lifecycle)
// ============================================================================
app.Map("/ws/jelly", async (HttpContext context, JellyWebSocketHandler handler, CancellationToken ct) =>
{
    await handler.HandleAsync(context, ct, defaultClientType: "game");
});

app.Map("/ws", async (HttpContext context, JellyWebSocketHandler handler, CancellationToken ct) =>
{
    await handler.HandleAsync(context, ct, defaultClientType: "chat");
});

app.Map("/ws/game", async (HttpContext context, GameWebSocketHandler handler, CancellationToken ct) =>
{
    await handler.HandleAsync(context, ct);
});

// ============================================================================
// REST API Endpoints (서버 시간 · 게임 모드 · 방 CRUD · 투표 · 매치 제어)
// ============================================================================

// 1) 서버 기준 시간 조회 (클라이언트 시계 오차 보정용)
app.MapGet("/api/time", () => Results.Ok(new
{
    serverTimeMs = JellyMultiplayerService.NowMs(),
    iso = DateTimeOffset.UtcNow.ToString("O")
}));

// 2) 지원 게임 모드 목록 조회
app.MapGet("/api/modes", () => Results.Ok(new
{
    serverTimeMs = JellyMultiplayerService.NowMs(),
    modes = JellyMultiplayerService.GameModes
}));

// 3) 방(무대 서버) 목록 조회
app.MapGet("/api/rooms", (JellyMultiplayerService jellyService) => Results.Ok(new
{
    serverTimeMs = JellyMultiplayerService.NowMs(),
    totalConnections = jellyService.ConnectedCount,
    gamePlayers = jellyService.GamePlayerCount,
    chatUsers = jellyService.ChatOnlyUserCount,
    rooms = jellyService.GetServerStages()
}));

// 4) 새 방 생성
app.MapPost("/api/rooms", (CreateRoomRequest? req, JellyMultiplayerService jellyService) =>
{
    var created = jellyService.CreateOrGetRoom(req?.RoomId, req?.Label, req?.WaitSeconds);
    return Results.Ok(new
    {
        serverTimeMs = JellyMultiplayerService.NowMs(),
        room = created
    });
});

// 5) 특정 방 상세 상태 조회
app.MapGet("/api/rooms/{roomId}", (string roomId, JellyMultiplayerService jellyService) =>
{
    var detail = jellyService.GetRoomDetail(roomId);
    return detail is null
        ? Results.NotFound(new { error = "방을 찾을 수 없습니다.", roomId })
        : Results.Ok(detail);
});

// 6) 대기실 시작 준비(투표하자) 동의 토글 (REST API)
app.MapPost("/api/rooms/{roomId}/ready", async (string roomId, ReadyVoteRequest req, JellyMultiplayerService jellyService, CancellationToken ct) =>
{
    var (ok, message) = await jellyService.HandleReadyVoteAsync(req.PlayerId, req.Ready, ct);
    return ok
        ? Results.Ok(new { ok = true, message, serverTimeMs = JellyMultiplayerService.NowMs() })
        : Results.BadRequest(new { ok = false, error = message, serverTimeMs = JellyMultiplayerService.NowMs() });
});

// 7) 방 모드 투표 (REST API 형태 지원)
app.MapPost("/api/rooms/{roomId}/vote", async (string roomId, VoteModeRequest req, JellyMultiplayerService jellyService, CancellationToken ct) =>
{
    var (ok, message) = await jellyService.HandleVoteModeAsync(req.PlayerId, req.ModeId, ct);
    return ok
        ? Results.Ok(new { ok = true, message, serverTimeMs = JellyMultiplayerService.NowMs() })
        : Results.BadRequest(new { ok = false, error = message, serverTimeMs = JellyMultiplayerService.NowMs() });
});

// 7) 대기 중인 방 즉시 투표 시작 (호스트/테스트용)
app.MapPost("/api/rooms/{roomId}/start", async (string roomId, JellyMultiplayerService jellyService, CancellationToken ct) =>
{
    var (ok, message) = await jellyService.ForceStartRoomAsync(roomId, ct);
    return ok
        ? Results.Ok(new { ok = true, message, serverTimeMs = JellyMultiplayerService.NowMs() })
        : Results.BadRequest(new { ok = false, error = message, serverTimeMs = JellyMultiplayerService.NowMs() });
});

// 하위호환 별칭 API
app.MapGet("/api/servers", (JellyMultiplayerService jellyService) => Results.Ok(new
{
    serverTimeMs = JellyMultiplayerService.NowMs(),
    totalConnections = jellyService.ConnectedCount,
    gamePlayers = jellyService.GamePlayerCount,
    chatUsers = jellyService.ChatOnlyUserCount,
    servers = jellyService.GetServerStages(),
    modes = JellyMultiplayerService.GameModes
}));

app.MapGet("/api/jelly/rooms", (JellyMultiplayerService jellyService) => Results.Ok(new
{
    serverTimeMs = JellyMultiplayerService.NowMs(),
    players = jellyService.GamePlayerCount,
    totalConnections = jellyService.ConnectedCount,
    rooms = jellyService.GetServerStages()
}));

// 서버 종합 상태 API
app.MapGet("/api/status", (GameEngineService gameEngine, JellyMultiplayerService jellyService) => Results.Ok(new
{
    status = "running",
    serverTimeMs = JellyMultiplayerService.NowMs(),
    unifiedServer = new
    {
        ready = useJellyV2 || legacyDistPath is not null,
        mode = useJellyV2 ? "v2-unified-match-api" : (legacyDistPath is not null ? "legacy-v1-unified" : "missing"),
        totalConnections = jellyService.ConnectedCount,
        gamePlayers = jellyService.GamePlayerCount,
        chatUsers = jellyService.ChatOnlyUserCount,
        serverCount = jellyService.ActiveRoomCount,
        modes = JellyMultiplayerService.GameModes,
        servers = jellyService.GetServerStages(),
        endpoints = new
        {
            gameUrl = "/",
            chatUrl = "/chat.html",
            wsGameUrl = "/ws/jelly",
            wsChatUrl = "/ws",
            timeApi = "/api/time",
            modesApi = "/api/modes",
            roomsApi = "/api/rooms"
        }
    },
    arena = new
    {
        connected = gameEngine.ConnectedPlayerCount,
        alive = gameEngine.AlivePlayerCount,
        worldWidth = GameEngineService.WorldWidth,
        worldHeight = GameEngineService.WorldHeight,
        url = "/arena.html"
    }
}));

app.Run();

static string? ResolveJellyV2DistPath(string contentRoot)
{
    string[] candidateRoots = { contentRoot, AppContext.BaseDirectory };

    foreach (var start in candidateRoots)
    {
        var dir = new DirectoryInfo(start);
        for (var depth = 0; depth < 6 && dir is not null; depth++)
        {
            var candidate = Path.Combine(dir.FullName, "jelly-v2-dist");
            if (Directory.Exists(candidate) && File.Exists(Path.Combine(candidate, "index.html")))
            {
                return candidate;
            }
            dir = dir.Parent;
        }
    }

    return null;
}

static string? ResolveJellyV2PublicPath(string contentRoot)
{
    string[] candidateRoots = { contentRoot, AppContext.BaseDirectory };

    foreach (var start in candidateRoots)
    {
        var dir = new DirectoryInfo(start);
        for (var depth = 0; depth < 6 && dir is not null; depth++)
        {
            var candidate = Path.Combine(dir.FullName, "JellyGameWeb-main", "public");
            if (Directory.Exists(candidate) && File.Exists(Path.Combine(candidate, "content", "play.json")))
            {
                return candidate;
            }
            dir = dir.Parent;
        }
    }

    return null;
}

static string? ResolveLegacyJellyDistPath(string contentRoot)
{
    string[] candidateRoots = { contentRoot, AppContext.BaseDirectory };

    foreach (var start in candidateRoots)
    {
        var dir = new DirectoryInfo(start);
        for (var depth = 0; depth < 6 && dir is not null; depth++)
        {
            var candidate1 = Path.Combine(dir.FullName, "JellygameWeb-main", "JellyGameWeb-main", "dist");
            if (Directory.Exists(candidate1) && File.Exists(Path.Combine(candidate1, "index.html")))
            {
                return candidate1;
            }

            var candidate2 = Path.Combine(dir.FullName, "JellygameWeb-main", "dist");
            if (Directory.Exists(candidate2) && File.Exists(Path.Combine(candidate2, "index.html")))
            {
                return candidate2;
            }

            dir = dir.Parent;
        }
    }

    return null;
}
