using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Unicode;
using WebsocketServer.Models;

namespace WebsocketServer.Services;

public sealed class JellyClientConnection
{
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    public string Id { get; } = Guid.NewGuid().ToString("N")[..10];
    public WebSocket Socket { get; }
    public string DefaultClientType { get; }

    public JellyClientConnection(WebSocket socket, string defaultClientType = "game")
    {
        Socket = socket;
        DefaultClientType = defaultClientType == "chat" ? "chat" : "game";
    }

    public async Task<bool> SendAsync(ReadOnlyMemory<byte> payload, bool dropIfBusy = false, CancellationToken cancellationToken = default)
    {
        if (Socket.State != WebSocketState.Open)
        {
            return false;
        }

        if (dropIfBusy)
        {
            if (!_sendLock.Wait(0))
            {
                return false;
            }
        }
        else
        {
            await _sendLock.WaitAsync(cancellationToken);
        }

        try
        {
            if (Socket.State != WebSocketState.Open)
            {
                return false;
            }

            using var sendCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            sendCts.CancelAfter(TimeSpan.FromSeconds(5));
            await Socket.SendAsync(payload, WebSocketMessageType.Text, endOfMessage: true, sendCts.Token);
            return true;
        }
        catch (WebSocketException)
        {
            return false;
        }
        catch (ObjectDisposedException)
        {
            return false;
        }
        catch (OperationCanceledException)
        {
            return false;
        }
        finally
        {
            _sendLock.Release();
        }
    }
}

internal sealed class JellyPlayerRecord
{
    public required string Id { get; init; }
    public required JellyClientConnection Connection { get; init; }
    public string ClientType { get; set; } = "game"; // "game" | "chat"
    public string Nickname { get; set; } = string.Empty;
    public string Room { get; set; } = "server-1";
    public bool IsJoined { get; set; }

    public float X { get; set; } = -104.8f;
    public float Y { get; set; } = -18.4f;
    public float Z { get; set; } = -52.7f;
    public float Yaw { get; set; }
    public float Scale { get; set; } = 2f;
    public int ScaleLevel { get; set; } = 1;
    public int R { get; set; } = 255;
    public int G { get; set; } = 255;
    public int B { get; set; } = 255;
    public string Anim { get; set; } = "idle";
    public int Score { get; set; }
    public bool Cleared { get; set; }
    public int ClearRank { get; set; }

    // 모드 2 (잡아먹기 배틀) 및 투표 상태
    public int Kills { get; set; }
    public int Deaths { get; set; }
    public long EatenUntilMs { get; set; }
    public long ShieldUntilMs { get; set; }
    public string? VotedModeId { get; set; }
    public bool IsReady { get; set; }

    // 모드 3 (서바이벌) & 모드 4 (색채우기) 상태
    public bool Alive { get; set; } = true;
    public int SurvivalJelliesEaten { get; set; }
    public long LastFallHandledAtMs { get; set; }
    public int PaintCount { get; set; }
    public int? AssignedR { get; set; }
    public int? AssignedG { get; set; }
    public int? AssignedB { get; set; }
}

internal sealed class SurvivalTileRecord
{
    public int Id { get; init; }
    public int Col { get; init; }
    public int Row { get; init; }
    public float X { get; init; }
    public float Z { get; init; }
    public string State { get; set; } = "normal"; // normal | blinking | gone
    public long StateChangedAtMs { get; set; }
    public long StateEndsAtMs { get; set; }
}

internal sealed class SurvivalJellyRecord
{
    public required string Id { get; init; }
    public int TileId { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public float Z { get; set; }
    public int R { get; set; }
    public int G { get; set; }
    public int B { get; set; }
    public bool Falling { get; set; }
    public long FallenAtMs { get; set; }
}

internal sealed class SurvivalMatchState
{
    public const int GridCols = 5;
    public const int GridRows = 5;
    public const float TileSize = 10.0f;
    public const float TileGap = 0.35f;
    public const float FloorY = 0f;

    public List<SurvivalTileRecord> Tiles { get; } = new();
    public List<SurvivalJellyRecord> Jellies { get; } = new();
    public int Cycle { get; set; }
    public int SpeedTier { get; set; }
    public int SafeIntervalMs { get; set; } = 5000;
    public int BlinkDurationMs { get; set; } = 1600;
    public const int GoneDurationMs = 3000; // 사라져있는 시간은 절대 빨라지지 않음 (3초 고정)
    public long NextWaveAtMs { get; set; }
    public long NextJellyReplenishAtMs { get; set; }
    public bool WaveInProgress { get; set; }
    public int JellySeq { get; set; }
}

internal sealed class PaintJellyRecord
{
    public required string Id { get; init; }
    public float X { get; set; }
    public float Y { get; set; }
    public float Z { get; set; }
    public float HomeX { get; init; }
    public float HomeZ { get; init; }
    public float TargetX { get; set; }
    public float TargetZ { get; set; }
    public float Speed { get; init; }
    public float Yaw { get; set; }
    public bool HasAi { get; init; }
    public bool Walking { get; set; }
    public long WaitUntilMs { get; set; }
    public string? OwnerId { get; set; }
    public int R { get; set; } = 255;
    public int G { get; set; } = 255;
    public int B { get; set; } = 255;
}

internal readonly record struct NavTri(
    float Ax, float Ay, float Az,
    float Bx, float By, float Bz,
    float Cx, float Cy, float Cz,
    float CenterX, float CenterY, float CenterZ);

internal sealed class ColorPaintMatchState
{
    public List<PaintJellyRecord> Jellies { get; } = new();
}

internal sealed class JellyRoomState
{
    public required string Name { get; init; }
    public required string Label { get; init; }
    public bool IsDefault { get; init; }
    public int WaitSeconds { get; set; } = 5;

    public string TargetColor { get; set; } = "Red";
    public int TargetScaleLevel { get; set; } = 4;
    public int ClearedCount { get; set; }

    // 매치 라이프사이클 (서버 시간 기준)
    public string Phase { get; set; } = "waiting"; // waiting | voting | roulette | countdown | playing | ended
    public long? PhaseEndsAtMs { get; set; }
    public long? MatchStartedAtMs { get; set; }
    public long? MatchEndsAtMs { get; set; }

    public string? SelectedModeId { get; set; }
    public string? WinnerId { get; set; }
    public string? WinnerName { get; set; }
    public HashSet<string> ReadyPlayers { get; } = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, string> Votes { get; } = new(StringComparer.OrdinalIgnoreCase); // playerId -> modeId
    public List<RouletteTicket> RouletteTickets { get; set; } = new();
    public int? WinningTicketIndex { get; set; }

    // 모드 3 (서바이벌) & 모드 4 (색채우기) 런타임 상태
    public SurvivalMatchState? Survival { get; set; }
    public ColorPaintMatchState? ColorPaint { get; set; }
}

/// <summary>
/// 게임 서버 + 채팅 서버 + 매치 라이프사이클(2명 이상 + 과반수 시작 동의 -> 카운트다운 -> 투표 -> 룰렛 -> 3·2·1 -> 게임) 통합 허브 서비스입니다.
/// 모든 시간은 서버 UTC 타임스탬프 기준으로 통일되며, 게임이 시작된 방에는 신규 플레이어 입장이 차단됩니다.
/// </summary>
public sealed class JellyMultiplayerService : BackgroundService
{
    private const int SyncRateHz = 20;
    public const string DefaultServerId = "server-1";
    public const int MinPlayersToStart = 2;

    private const int DefaultWaitSeconds = 5;
    private const int VotingDurationMs = 10000;
    private const int VotingFastFinishMs = 1500;
    private const int RouletteDurationMs = 4500;
    private const int CountdownDurationMs = 3400;
    private const int MatchDurationMs = 150_000;
    private const int SurvivalMatchDurationMs = 240_000;
    private const int ColorPaintMatchDurationMs = 90_000;
    private const int EndedResetDurationMs = 5000;
    private const int EatRespawnDurationMs = 3000;
    private const int RespawnShieldDurationMs = 3500;
    private const int SurvivalJelliesPerLevel = 2;

    private static readonly float[] SurvivalScales = { 2.0f, 3.1f, 4.2f, 5.3f, 6.4f };

    private static readonly (int R, int G, int B)[] PaintPlayerPalette =
    {
        (239, 68, 68),   // Red
        (59, 130, 246),  // Blue
        (16, 185, 129),  // Emerald
        (250, 204, 21),  // Yellow
        (168, 85, 247),  // Purple
        (6, 182, 212),   // Cyan
        (249, 115, 22),  // Orange
        (236, 72, 153),  // Pink
        (132, 204, 22),  // Lime
        (99, 102, 241),  // Indigo
        (251, 113, 133), // Coral
        (20, 184, 166),  // Teal
    };

    private static readonly (int R, int G, int B)[] SurvivalJellyPalette =
    {
        (248, 113, 113),
        (96, 165, 250),
        (52, 211, 153),
        (251, 191, 36),
        (192, 132, 252),
        (45, 212, 191),
    };

    public static int RequiredMajority(int gamePlayerCount)
    {
        return gamePlayerCount < MinPlayersToStart ? MinPlayersToStart : (gamePlayerCount / 2) + 1;
    }

    public static readonly IReadOnlyList<GameModeDefinition> GameModes = new List<GameModeDefinition>
    {
        new(
            Id: "classic",
            Index: 1,
            Name: "모드 1 · 클래식 젤리팡",
            ShortName: "클래식",
            Description: "젤리를 먹어 목표 색과 크기를 맞추고 저울 위에서 가장 먼저 클리어하세요!",
            Icon: "🧸",
            AccentColor: "#34d399"),
        new(
            Id: "eat_battle",
            Index: 2,
            Name: "모드 2 · 젤리곰 잡아먹기",
            ShortName: "잡아먹기",
            Description: "젤리들을 먹어치우세요! 몸집을 키워 나보다 작은 다른 플레이어를 잡아먹으세요!",
            Icon: "⚔️",
            AccentColor: "#fb7185"),
        new(
            Id: "survival",
            Index: 3,
            Name: "모드 3 · 비스킷 서바이벌",
            ShortName: "서바이벌",
            Description: "사라지는 비스킷 발판 위에서 끝까지 살아남으세요! Lv.1 낙하 시 즉시 탈락, Lv.2+는 Lv.1 감소 후 부활!",
            Icon: "🍪",
            AccentColor: "#f59e0b"),
        new(
            Id: "color_paint",
            Index: 4,
            Name: "모드 4 · 젤리 색채우기",
            ShortName: "색채우기",
            Description: "흰색 곰돌이 젤리에 닿아 내 고유 색으로 칠하세요! 시간 종료 시 가장 많은 젤리를 칠한 플레이어가 우승!",
            Icon: "🎨",
            AccentColor: "#a855f7"),
    };

    private static readonly (string Id, string Label)[] DefaultServers =
    {
        ("server-1", "1서버 · 초원 무대"),
        ("server-2", "2서버 · 디저트 무대"),
        ("server-3", "3서버 · 별빛 무대"),
    };

    private static readonly string[] TargetColors = { "Red", "Green", "Blue", "Cyan", "Magenta", "Yellow" };

    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All)
    };

    private readonly object _lock = new();
    private readonly ConcurrentDictionary<string, JellyClientConnection> _connections = new();
    private readonly Dictionary<string, JellyPlayerRecord> _players = new();
    private readonly Dictionary<string, JellyRoomState> _rooms = new(StringComparer.OrdinalIgnoreCase);
    private readonly Random _rng = new();
    private readonly ILogger<JellyMultiplayerService> _logger;
    private readonly List<(float X, float Y, float Z)> _mapJellySpawns = new();
    private readonly List<NavTri> _navTris = new();
    private readonly Dictionary<(int Cx, int Cz), List<int>> _navGrid = new();
    private const float NavCellSize = 8f;

    public JellyMultiplayerService(ILogger<JellyMultiplayerService> logger, IHostEnvironment env)
    {
        _logger = logger;
        LoadMapJellySpawns(env.ContentRootPath);
        lock (_lock)
        {
            foreach (var (id, label) in DefaultServers)
            {
                _rooms[id] = CreateRoomStateLocked(id, label, isDefault: true, waitSeconds: DefaultWaitSeconds);
            }
        }
    }

    private void AddNavTriToGrid(int triIdx, NavTri t)
    {
        var minX = MathF.Min(t.Ax, MathF.Min(t.Bx, t.Cx));
        var maxX = MathF.Max(t.Ax, MathF.Max(t.Bx, t.Cx));
        var minZ = MathF.Min(t.Az, MathF.Min(t.Bz, t.Cz));
        var maxZ = MathF.Max(t.Az, MathF.Max(t.Bz, t.Cz));
        var cx0 = (int)MathF.Floor(minX / NavCellSize);
        var cx1 = (int)MathF.Floor(maxX / NavCellSize);
        var cz0 = (int)MathF.Floor(minZ / NavCellSize);
        var cz1 = (int)MathF.Floor(maxZ / NavCellSize);
        for (var cx = cx0; cx <= cx1; cx++)
        {
            for (var cz = cz0; cz <= cz1; cz++)
            {
                var key = (cx, cz);
                if (!_navGrid.TryGetValue(key, out var list))
                {
                    list = new List<int>();
                    _navGrid[key] = list;
                }
                list.Add(triIdx);
            }
        }
    }

    private bool TrySampleNavMesh(float x, float z, float refY, float maxStepY, out float groundY)
    {
        groundY = refY;
        if (_navTris.Count == 0) return false;
        var cx = (int)MathF.Floor(x / NavCellSize);
        var cz = (int)MathF.Floor(z / NavCellSize);
        if (!_navGrid.TryGetValue((cx, cz), out var list)) return false;

        var found = false;
        var bestDy = float.MaxValue;
        var bestY = refY;

        foreach (var idx in list)
        {
            var t = _navTris[idx];
            var v0x = t.Cx - t.Ax; var v0z = t.Cz - t.Az;
            var v1x = t.Bx - t.Ax; var v1z = t.Bz - t.Az;
            var v2x = x - t.Ax;    var v2z = z - t.Az;

            var dot00 = v0x * v0x + v0z * v0z;
            var dot01 = v0x * v1x + v0z * v1z;
            var dot02 = v0x * v2x + v0z * v2z;
            var dot11 = v1x * v1x + v1z * v1z;
            var dot12 = v1x * v2x + v1z * v2z;
            var denom = dot00 * dot11 - dot01 * dot01;
            if (MathF.Abs(denom) < 1e-6f) continue;

            var invDenom = 1f / denom;
            var u = (dot11 * dot02 - dot01 * dot12) * invDenom;
            var v = (dot00 * dot12 - dot01 * dot02) * invDenom;
            if (u >= -0.01f && v >= -0.01f && (u + v) <= 1.01f)
            {
                var w = 1f - u - v;
                var y = w * t.Ay + v * t.By + u * t.Cy;
                var dy = MathF.Abs(y - refY);
                if (dy <= maxStepY && dy < bestDy)
                {
                    bestDy = dy;
                    bestY = y;
                    found = true;
                }
            }
        }

        if (found)
        {
            groundY = bestY;
            return true;
        }
        return false;
    }

    private (float X, float Z) PickNearbyNavTargetLocked(float curX, float curY, float curZ, float homeX, float homeZ)
    {
        if (_navTris.Count == 0)
        {
            var a = (float)(_rng.NextDouble() * Math.PI * 2.0);
            var r = 4f + (float)_rng.NextDouble() * 6f;
            return (homeX + MathF.Cos(a) * r, homeZ + MathF.Sin(a) * r);
        }

        // 현재 위치와 홈 주변의 실제 NavMesh 삼각형 중에서 이동 가능한 목표 선택
        for (var attempt = 0; attempt < 16; attempt++)
        {
            var a = (float)(_rng.NextDouble() * Math.PI * 2.0);
            var r = 4.5f + (float)_rng.NextDouble() * 11f;
            var tx = curX + MathF.Cos(a) * r;
            var tz = curZ + MathF.Sin(a) * r;
            // 홈에서 너무 멀리 벗어나지 않도록 반경 22m 제한
            var hdx = tx - homeX;
            var hdz = tz - homeZ;
            if (hdx * hdx + hdz * hdz > 22f * 22f)
            {
                tx = homeX + MathF.Cos(a) * (3f + (float)_rng.NextDouble() * 8f);
                tz = homeZ + MathF.Sin(a) * (3f + (float)_rng.NextDouble() * 8f);
            }
            if (TrySampleNavMesh(tx, tz, curY, maxStepY: 4.0f, out _))
            {
                return (tx, tz);
            }
        }
        return (homeX, homeZ);
    }

    private void LoadMapJellySpawns(string contentRootPath)
    {
        try
        {
            var dir = new DirectoryInfo(contentRootPath);
            string? playJsonPath = null;
            for (var i = 0; i < 6 && dir is not null; i++)
            {
                var candidate = Path.Combine(dir.FullName, "JellyGameWeb-main", "public", "content", "play.json");
                if (File.Exists(candidate))
                {
                    playJsonPath = candidate;
                    break;
                }
                dir = dir.Parent;
            }

            if (playJsonPath is not null)
            {
                using var stream = File.OpenRead(playJsonPath);
                using var doc = JsonDocument.Parse(stream);

                // 0) Unity NavMesh 삼각형 로드 (모드 4 곰젤리 지형 높이/프랍 충돌/맵 경계 처리용)
                if (doc.RootElement.TryGetProperty("map", out var mapEl0)
                    && mapEl0.TryGetProperty("navigation", out var navEl0)
                    && navEl0.TryGetProperty("vertices", out var vertsEl0)
                    && navEl0.TryGetProperty("indices", out var indicesEl0)
                    && vertsEl0.ValueKind == JsonValueKind.Array
                    && indicesEl0.ValueKind == JsonValueKind.Array)
                {
                    var navVerts = new List<(float X, float Y, float Z)>();
                    foreach (var v in vertsEl0.EnumerateArray())
                    {
                        navVerts.Add((
                            v.GetProperty("x").GetSingle(),
                            v.GetProperty("y").GetSingle(),
                            -v.GetProperty("z").GetSingle()));
                    }
                    var idxList = new List<int>();
                    foreach (var idxEl in indicesEl0.EnumerateArray())
                    {
                        idxList.Add(idxEl.GetInt32());
                    }
                    for (var i = 0; i + 2 < idxList.Count; i += 3)
                    {
                        var i0 = idxList[i]; var i1 = idxList[i + 1]; var i2 = idxList[i + 2];
                        if (i0 < 0 || i1 < 0 || i2 < 0 || i0 >= navVerts.Count || i1 >= navVerts.Count || i2 >= navVerts.Count) continue;
                        var a = navVerts[i0]; var b = navVerts[i1]; var c = navVerts[i2];
                        var tri = new NavTri(
                            a.X, a.Y, a.Z, b.X, b.Y, b.Z, c.X, c.Y, c.Z,
                            (a.X + b.X + c.X) / 3f, (a.Y + b.Y + c.Y) / 3f, (a.Z + b.Z + c.Z) / 3f);
                        var triIdx = _navTris.Count;
                        _navTris.Add(tri);
                        AddNavTriToGrid(triIdx, tri);
                    }
                    _logger.LogInformation("Loaded {Count} Unity NavMesh triangles for Mode 4 terrain-aware AI", _navTris.Count);
                }

                // 1) 기존 맵의 바닥(평지) 위 곰돌이 위치만 선별 + NavMesh 높이 스냅 (프랍 위 제외)
                if (doc.RootElement.TryGetProperty("jellies", out var jelliesEl) && jelliesEl.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in jelliesEl.EnumerateArray())
                    {
                        if (!item.TryGetProperty("position", out var posEl)) continue;
                        var x = posEl.GetProperty("x").GetSingle();
                        var rawY = posEl.GetProperty("y").GetSingle();
                        var z = -posEl.GetProperty("z").GetSingle(); // UnitySpace.worldVector flips Z

                        // 메인 하단 바닥(-31.5 ~ -27.0) 또는 상단 광장(-9.5 ~ -5.0)만 허용 (프랍 위 제외)
                        var isLowerGround = rawY >= -31.5f && rawY <= -27.0f;
                        var isUpperPlaza = rawY >= -9.5f && rawY <= -5.0f;
                        if (!isLowerGround && !isUpperPlaza) continue;

                        if (TrySampleNavMesh(x, z, rawY - 1.35f, maxStepY: 3.5f, out var navY))
                        {
                            _mapJellySpawns.Add((x, navY, z));
                        }
                    }
                }

                // 2) 스폰 지점이 부족하면 NavMesh 삼각형 중심에서 프랍 없는 열린 공간 보충 (최대 44개)
                if (_mapJellySpawns.Count < 44 && _navTris.Count > 0)
                {
                    const float minDistSq = 9.0f * 9.0f;
                    var step = Math.Max(1, _navTris.Count / 260);
                    for (var i = 0; i < _navTris.Count && _mapJellySpawns.Count < 44; i += step)
                    {
                        var t = _navTris[i];
                        var isOpenFloor = (t.CenterY >= -31.5f && t.CenterY <= -27.0f) || (t.CenterY >= -9.5f && t.CenterY <= -5.5f);
                        if (!isOpenFloor) continue;

                        var tooClose = false;
                        foreach (var ex in _mapJellySpawns)
                        {
                            var dx = ex.X - t.CenterX;
                            var dz = ex.Z - t.CenterZ;
                            if (dx * dx + dz * dz < minDistSq)
                            {
                                tooClose = true;
                                break;
                            }
                        }
                        if (!tooClose)
                        {
                            _mapJellySpawns.Add((t.CenterX, t.CenterY, t.CenterZ));
                        }
                    }
                }

                _logger.LogInformation("Loaded {Count} NavMesh-verified Mode 4 jelly spawn points from play.json", _mapJellySpawns.Count);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to parse play.json jelly spawns; using fallback positions.");
        }

        if (_mapJellySpawns.Count == 0)
        {
            for (var gx = -3; gx <= 3; gx++)
            {
                for (var gz = -3; gz <= 3; gz++)
                {
                    _mapJellySpawns.Add((-104.8f + gx * 8f, -18.4f, -52.7f + gz * 8f));
                }
            }
        }
    }

    public static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public static GameModeDefinition? FindMode(string? modeId)
    {
        if (string.IsNullOrWhiteSpace(modeId)) return null;
        return GameModes.FirstOrDefault(m => string.Equals(m.Id, modeId.Trim(), StringComparison.OrdinalIgnoreCase));
    }

    public int ConnectedCount => _connections.Count;

    public int GamePlayerCount
    {
        get
        {
            lock (_lock)
            {
                return _players.Values.Count(p => p.IsJoined && p.ClientType == "game");
            }
        }
    }

    public int ChatOnlyUserCount
    {
        get
        {
            lock (_lock)
            {
                return _players.Values.Count(p => p.IsJoined && p.ClientType == "chat");
            }
        }
    }

    public int ActiveRoomCount
    {
        get
        {
            lock (_lock)
            {
                return _rooms.Count;
            }
        }
    }

    public IReadOnlyList<JellyServerStageInfo> GetServerStages()
    {
        lock (_lock)
        {
            return BuildServerStageListLocked();
        }
    }

    public object? GetRoomDetail(string roomId)
    {
        var normalized = NormalizeRoom(roomId);
        lock (_lock)
        {
            if (!_rooms.TryGetValue(normalized, out var room))
            {
                return null;
            }

            var mode = FindMode(room.SelectedModeId);
            var gameCount = CountGamePlayersLocked(room.Name);
            return new
            {
                serverTimeMs = NowMs(),
                id = room.Name,
                label = room.Label,
                isDefault = room.IsDefault,
                waitSeconds = room.WaitSeconds,
                minPlayers = MinPlayersToStart,
                readyCount = room.ReadyPlayers.Count,
                requiredMajority = RequiredMajority(gameCount),
                readyPlayerIds = room.ReadyPlayers.ToList(),
                phase = room.Phase,
                joinable = room.Phase == "waiting",
                phaseEndsAtMs = room.PhaseEndsAtMs,
                matchStartedAtMs = room.MatchStartedAtMs,
                matchEndsAtMs = room.MatchEndsAtMs,
                selectedModeId = room.SelectedModeId,
                selectedMode = mode,
                targetColor = room.TargetColor,
                targetScaleLevel = room.TargetScaleLevel,
                votes = BuildVoteCountsLocked(room),
                rouletteTickets = room.RouletteTickets,
                winningTicketIndex = room.WinningTicketIndex,
                players = BuildRoomSnapshotLocked(room.Name),
                users = BuildRoomUserListLocked(room.Name),
                modes = GameModes
            };
        }
    }

    public JellyServerStageInfo CreateOrGetRoom(string? rawRoomId, string? rawLabel, int? waitSeconds)
    {
        var id = string.IsNullOrWhiteSpace(rawRoomId)
            ? $"room-{Guid.NewGuid().ToString("N")[..5]}"
            : NormalizeRoom(rawRoomId);
        var clampedWait = waitSeconds.HasValue ? Math.Clamp(waitSeconds.Value, 2, 60) : DefaultWaitSeconds;

        lock (_lock)
        {
            if (!_rooms.TryGetValue(id, out var existing))
            {
                var label = string.IsNullOrWhiteSpace(rawLabel) ? $"#{id} 무대" : rawLabel.Trim();
                if (label.Length > 28) label = label[..28];
                existing = CreateRoomStateLocked(id, label, isDefault: false, waitSeconds: clampedWait);
                _rooms[id] = existing;
            }
            else if (waitSeconds.HasValue && existing.Phase == "waiting")
            {
                existing.WaitSeconds = clampedWait;
            }

            return BuildSingleStageInfoLocked(existing);
        }
    }

    public async Task<(bool Ok, string Message)> ForceStartRoomAsync(string roomId, CancellationToken cancellationToken = default)
    {
        var normalized = NormalizeRoom(roomId);
        List<JellyClientConnection> targets = new();
        byte[]? phasePayload = null;
        List<JellyClientConnection> allJoined = new();
        byte[]? roomListPayload = null;

        lock (_lock)
        {
            if (!_rooms.TryGetValue(normalized, out var room))
            {
                return (false, "존재하지 않는 방입니다.");
            }
            if (room.Phase != "waiting")
            {
                return (false, $"현재 '{room.Phase}' 단계가 진행 중입니다.");
            }
            var gameCount = CountGamePlayersLocked(room.Name);
            if (gameCount < MinPlayersToStart)
            {
                return (false, $"혼자서는 시작할 수 없습니다. 최소 {MinPlayersToStart}명 이상 필요합니다.");
            }

            var nowMs = NowMs();
            TransitionToVotingLocked(room, nowMs);
            targets = GetRoomConnectionsLocked(room.Name);
            phasePayload = Serialize(BuildPhaseMessageLocked(room, nowMs, "🗳️ 게임 모드를 투표해 주세요!"));
            allJoined = GetAllJoinedConnectionsLocked();
            roomListPayload = Serialize(new JellyServerMessage
            {
                Type = "room_list",
                ServerTimeMs = nowMs,
                Rooms = BuildChatRoomListLocked(),
                Servers = BuildServerStageListLocked()
            });
        }

        if (phasePayload is not null && targets.Count > 0)
        {
            await Task.WhenAll(targets.Select(c => c.SendAsync(phasePayload, dropIfBusy: false, cancellationToken)));
        }
        if (roomListPayload is not null && allJoined.Count > 0)
        {
            await Task.WhenAll(allJoined.Select(c => c.SendAsync(roomListPayload, dropIfBusy: false, cancellationToken)));
        }

        return (true, "모드 투표를 시작했습니다.");
    }

    public JellyClientConnection AddConnection(WebSocket socket, string defaultClientType = "game")
    {
        var client = new JellyClientConnection(socket, defaultClientType);
        _connections[client.Id] = client;

        lock (_lock)
        {
            _players[client.Id] = new JellyPlayerRecord
            {
                Id = client.Id,
                Connection = client,
                ClientType = client.DefaultClientType
            };
        }

        _logger.LogInformation("Unified WS connected: {ClientId} ({Mode}, Total: {Count})", client.Id, client.DefaultClientType, _connections.Count);
        return client;
    }

    public async Task RemoveConnectionAsync(string clientId)
    {
        _connections.TryRemove(clientId, out _);

        string? room = null;
        string? nickname = null;
        string? clientType = null;
        List<JellyClientConnection> remainingTargets = new();
        List<UserInfo>? updatedUsers = null;
        byte[]? rollbackPhasePayload = null;
        List<JellyClientConnection> allJoined = new();
        List<RoomInfo>? updatedRooms = null;
        List<JellyServerStageInfo>? updatedServers = null;

        var nowMs = NowMs();
        lock (_lock)
        {
            if (_players.Remove(clientId, out var player) && player.IsJoined)
            {
                room = player.Room;
                nickname = player.Nickname;
                clientType = player.ClientType;
                remainingTargets = GetRoomConnectionsLocked(room);

                if (_rooms.TryGetValue(room, out var roomState))
                {
                    var wasReady = roomState.ReadyPlayers.Remove(clientId);
                    var hadVoted = roomState.Votes.Remove(clientId);
                    var remainingGamePlayers = CountGamePlayersLocked(room);

                    if (remainingGamePlayers == 0)
                    {
                        if (!roomState.IsDefault && remainingTargets.Count == 0)
                        {
                            _rooms.Remove(room);
                        }
                        else
                        {
                            ResetRoomToWaitingLocked(roomState);
                        }
                    }
                    else if (clientType == "game")
                    {
                        rollbackPhasePayload = EvaluateDepartureRollbackLocked(roomState, nickname, wasReady, hadVoted, remainingGamePlayers, nowMs);
                    }
                }

                updatedUsers = BuildRoomUserListLocked(room);
                allJoined = GetAllJoinedConnectionsLocked();
                updatedRooms = BuildChatRoomListLocked();
                updatedServers = BuildServerStageListLocked();
            }
        }

        _logger.LogInformation("Unified WS disconnected: {ClientId} (Total: {Count})", clientId, _connections.Count);

        if (room is not null && nickname is not null)
        {
            if (remainingTargets.Count > 0)
            {
                var roleTag = clientType == "chat" ? "[채팅]" : "[게임]";
                var leaveMsg = Serialize(new JellyServerMessage
                {
                    Type = "player_left",
                    ServerTimeMs = nowMs,
                    PlayerId = clientId,
                    SenderId = clientId,
                    Sender = nickname,
                    Room = room,
                    ClientType = clientType,
                    Content = $"{roleTag} {nickname} 님이 퇴장했습니다."
                });
                var userListMsg = Serialize(new JellyServerMessage
                {
                    Type = "user_list",
                    ServerTimeMs = nowMs,
                    Room = room,
                    Users = updatedUsers
                });
                await Task.WhenAll(remainingTargets.Select(async c =>
                {
                    await c.SendAsync(leaveMsg, dropIfBusy: false);
                    await c.SendAsync(userListMsg, dropIfBusy: false);
                    if (rollbackPhasePayload is not null)
                    {
                        await c.SendAsync(rollbackPhasePayload, dropIfBusy: false);
                    }
                }));
            }

            if (allJoined.Count > 0 && updatedRooms is not null)
            {
                var roomListMsg = Serialize(new JellyServerMessage
                {
                    Type = "room_list",
                    ServerTimeMs = nowMs,
                    Rooms = updatedRooms,
                    Servers = updatedServers
                });
                await Task.WhenAll(allJoined.Select(c => c.SendAsync(roomListMsg, dropIfBusy: false)));
            }
        }
    }

    public async Task HandleJoinAsync(
        JellyClientConnection client,
        string? rawNickname,
        string? rawRoom,
        string? rawClientType,
        CancellationToken cancellationToken)
    {
        var nickname = SanitizeNickname(rawNickname, client.Id);
        var roomName = NormalizeRoom(rawRoom);
        var clientType = NormalizeClientType(rawClientType, client.DefaultClientType);

        await JoinOrSwitchRoomInternalAsync(client, nickname, roomName, clientType, isRoomSwitch: false, cancellationToken);
    }

    public async Task HandleChangeRoomAsync(
        JellyClientConnection client,
        string? rawRoom,
        CancellationToken cancellationToken)
    {
        string currentNickname;
        string currentClientType;
        bool isJoined;

        lock (_lock)
        {
            if (!_players.TryGetValue(client.Id, out var p))
            {
                return;
            }
            currentNickname = p.Nickname;
            currentClientType = p.ClientType;
            isJoined = p.IsJoined;
        }

        if (!isJoined)
        {
            await SendErrorAsync(client, "먼저 서버에 입장(join)해 주세요.", cancellationToken);
            return;
        }

        var nextRoom = NormalizeRoom(rawRoom);
        await JoinOrSwitchRoomInternalAsync(client, currentNickname, nextRoom, currentClientType, isRoomSwitch: true, cancellationToken);
    }

    private async Task JoinOrSwitchRoomInternalAsync(
        JellyClientConnection client,
        string nickname,
        string roomName,
        string clientType,
        bool isRoomSwitch,
        CancellationToken cancellationToken)
    {
        JellyRoomState roomState;
        List<JellyPlayerState> initialPlayers;
        List<UserInfo> roomUsers;
        List<RoomInfo> allRooms;
        List<JellyServerStageInfo> allServers;
        List<JellyClientConnection> newRoomOthers;
        List<JellyClientConnection> allJoined;

        string? previousRoom = null;
        List<JellyClientConnection> prevRoomTargets = new();
        List<UserInfo>? prevRoomUsers = null;
        byte[]? prevRoomRollbackPayload = null;
        byte[]? newRoomReadySyncPayload = null;

        byte[]? rejectPayload = null;
        var nowMs = NowMs();

        lock (_lock)
        {
            if (!_players.TryGetValue(client.Id, out var player))
            {
                return;
            }

            if (!_rooms.TryGetValue(roomName, out roomState!))
            {
                roomState = CreateRoomStateLocked(roomName, $"#{roomName} 무대", isDefault: false, waitSeconds: DefaultWaitSeconds);
                _rooms[roomName] = roomState;
            }

            // 게임이 이미 시작된 방(waiting 외 단계)에는 신규 게임 플레이어 접속 차단!
            var alreadyInSameRoom = player.IsJoined && string.Equals(player.Room, roomName, StringComparison.OrdinalIgnoreCase);
            if (clientType == "game" && !alreadyInSameRoom && roomState.Phase != "waiting")
            {
                rejectPayload = Serialize(new JellyServerMessage
                {
                    Type = "join_rejected",
                    Code = "ROOM_ALREADY_STARTED",
                    ServerTimeMs = nowMs,
                    Room = roomState.Name,
                    ServerLabel = roomState.Label,
                    Phase = roomState.Phase,
                    Content = $"🔒 {roomState.Label}은(는) 이미 게임이 시작되어 입장할 수 없습니다. 대기 중인 다른 방을 선택하거나 새 방을 만들어 주세요.",
                    Servers = BuildServerStageListLocked()
                });
                initialPlayers = new();
                roomUsers = new();
                allRooms = new();
                allServers = new();
                newRoomOthers = new();
                allJoined = new();
            }
            else
            {
                if (player.IsJoined && !alreadyInSameRoom)
                {
                    previousRoom = player.Room;
                }

                player.Nickname = nickname;
                player.Room = roomName;
                player.ClientType = clientType;
                player.IsJoined = true;
                if (!isRoomSwitch)
                {
                    player.X = -104.8f;
                    player.Y = -18.4f;
                    player.Z = -52.7f;
                }
                player.Score = 0;
                player.Scale = 2f;
                player.ScaleLevel = 1;
                player.R = 255;
                player.G = 255;
                player.B = 255;
                player.Anim = "idle";
                player.Cleared = false;
                player.ClearRank = 0;
                player.Kills = 0;
                player.Deaths = 0;
                player.EatenUntilMs = 0;
                player.ShieldUntilMs = 0;
                player.VotedModeId = null;
                player.IsReady = false;

                // 혼자서는 시작 불가 — 2명 이상 모인 뒤 과반수가 '투표 시작 준비'를 눌러야 카운트다운 시작!
                // 만약 이미 대기 카운트다운 중에 새 플레이어가 들어와 과반수 기준이 미달되면 카운트다운을 취소하고 재확인 유도
                if (clientType == "game" && roomState.Phase == "waiting" && roomState.PhaseEndsAtMs.HasValue)
                {
                    var currentGameCount = CountGamePlayersLocked(roomName);
                    if (roomState.ReadyPlayers.Count < RequiredMajority(currentGameCount))
                    {
                        roomState.PhaseEndsAtMs = null;
                        newRoomReadySyncPayload = Serialize(BuildPhaseMessageLocked(
                            roomState,
                            nowMs,
                            $"📢 {nickname} 님이 합류해 과반수 기준이 변경되었습니다({roomState.ReadyPlayers.Count}/{currentGameCount}명). 다시 시작 준비를 확인해 주세요!"));
                    }
                }

                if (previousRoom is not null)
                {
                    prevRoomTargets = GetRoomConnectionsLocked(previousRoom);
                    if (_rooms.TryGetValue(previousRoom, out var oldRoomState))
                    {
                        var wasReady = oldRoomState.ReadyPlayers.Remove(client.Id);
                        var hadVoted = oldRoomState.Votes.Remove(client.Id);
                        var oldGameCount = CountGamePlayersLocked(previousRoom);
                        if (oldGameCount == 0)
                        {
                            if (!oldRoomState.IsDefault && prevRoomTargets.Count == 0)
                            {
                                _rooms.Remove(previousRoom);
                            }
                            else
                            {
                                ResetRoomToWaitingLocked(oldRoomState);
                            }
                        }
                        else if (clientType == "game")
                        {
                            prevRoomRollbackPayload = EvaluateDepartureRollbackLocked(oldRoomState, nickname, wasReady, hadVoted, oldGameCount, nowMs);
                        }
                    }
                    prevRoomUsers = BuildRoomUserListLocked(previousRoom);
                }

                initialPlayers = BuildRoomSnapshotLocked(roomName);
                roomUsers = BuildRoomUserListLocked(roomName);
                allRooms = BuildChatRoomListLocked();
                allServers = BuildServerStageListLocked();
                newRoomOthers = GetRoomConnectionsLocked(roomName, excludeId: client.Id);
                allJoined = GetAllJoinedConnectionsLocked();
            }
        }

        if (rejectPayload is not null)
        {
            await client.SendAsync(rejectPayload, dropIfBusy: false, cancellationToken);
            return;
        }

        if (previousRoom is not null && prevRoomTargets.Count > 0)
        {
            var leftPrevMsg = Serialize(new JellyServerMessage
            {
                Type = "player_left",
                ServerTimeMs = nowMs,
                PlayerId = client.Id,
                SenderId = client.Id,
                Sender = nickname,
                Room = previousRoom,
                ClientType = clientType,
                Content = $"{nickname} 님이 {roomState.Label}(#{roomName})로 이동했습니다."
            });
            var prevUserListMsg = Serialize(new JellyServerMessage
            {
                Type = "user_list",
                ServerTimeMs = nowMs,
                Room = previousRoom,
                Users = prevRoomUsers
            });
            await Task.WhenAll(prevRoomTargets.Select(async c =>
            {
                await c.SendAsync(leftPrevMsg, dropIfBusy: false, cancellationToken);
                await c.SendAsync(prevUserListMsg, dropIfBusy: false, cancellationToken);
                if (prevRoomRollbackPayload is not null)
                {
                    await c.SendAsync(prevRoomRollbackPayload, dropIfBusy: false, cancellationToken);
                }
            }));
        }

        var ackType = clientType == "chat"
            ? (isRoomSwitch ? "room_changed" : "joined")
            : "welcome";

        Dictionary<string, int> voteCounts;
        Dictionary<string, string> playerVotes;
        GameModeDefinition? selectedMode;
        List<RouletteTicket> rouletteTickets;
        int? winningTicketIndex;
        int readyCount;
        int requiredMajority;
        List<string> readyPlayerIds;

        lock (_lock)
        {
            voteCounts = BuildVoteCountsLocked(roomState);
            playerVotes = new Dictionary<string, string>(roomState.Votes);
            selectedMode = FindMode(roomState.SelectedModeId);
            rouletteTickets = roomState.RouletteTickets.ToList();
            winningTicketIndex = roomState.WinningTicketIndex;
            readyCount = roomState.ReadyPlayers.Count;
            requiredMajority = RequiredMajority(CountGamePlayersLocked(roomName));
            readyPlayerIds = roomState.ReadyPlayers.ToList();
        }

        var ack = Serialize(new JellyServerMessage
        {
            Type = ackType,
            ServerTimeMs = nowMs,
            PlayerId = client.Id,
            SenderId = client.Id,
            Room = roomName,
            ServerLabel = roomState.Label,
            ClientType = clientType,
            Sender = nickname,
            TargetColor = roomState.TargetColor,
            TargetScaleLevel = roomState.TargetScaleLevel,
            Phase = roomState.Phase,
            PhaseEndsAtMs = roomState.PhaseEndsAtMs,
            MatchStartedAtMs = roomState.MatchStartedAtMs,
            MatchEndsAtMs = roomState.MatchEndsAtMs,
            SelectedModeId = roomState.SelectedModeId,
            SelectedMode = selectedMode,
            Modes = GameModes,
            Votes = voteCounts,
            PlayerVotes = playerVotes,
            RouletteTickets = rouletteTickets.Count > 0 ? rouletteTickets : null,
            WinningTicketIndex = winningTicketIndex,
            MinPlayers = MinPlayersToStart,
            ReadyCount = readyCount,
            RequiredMajority = requiredMajority,
            ReadyPlayerIds = readyPlayerIds,
            Players = initialPlayers,
            Users = roomUsers,
            Rooms = allRooms,
            Servers = allServers
        });
        await client.SendAsync(ack, dropIfBusy: false, cancellationToken);

        if (newRoomOthers.Count > 0)
        {
            var roleTag = clientType == "chat" ? "[채팅]" : "[게임]";
            var joinedNotice = Serialize(new JellyServerMessage
            {
                Type = "system",
                ServerTimeMs = nowMs,
                PlayerId = client.Id,
                SenderId = client.Id,
                Sender = nickname,
                Room = roomName,
                ServerLabel = roomState.Label,
                ClientType = clientType,
                Content = $"{roleTag} {nickname} 님이 {roomState.Label}에 입장했습니다!"
            });
            var userListMsg = Serialize(new JellyServerMessage
            {
                Type = "user_list",
                ServerTimeMs = nowMs,
                Room = roomName,
                Users = roomUsers
            });
            await Task.WhenAll(newRoomOthers.Select(async c =>
            {
                await c.SendAsync(joinedNotice, dropIfBusy: false, cancellationToken);
                await c.SendAsync(userListMsg, dropIfBusy: false, cancellationToken);
                if (newRoomReadySyncPayload is not null)
                {
                    await c.SendAsync(newRoomReadySyncPayload, dropIfBusy: false, cancellationToken);
                }
            }));
        }

        if (allJoined.Count > 0)
        {
            var roomListMsg = Serialize(new JellyServerMessage
            {
                Type = "room_list",
                ServerTimeMs = nowMs,
                Rooms = allRooms,
                Servers = allServers
            });
            await Task.WhenAll(allJoined.Select(c => c.SendAsync(roomListMsg, dropIfBusy: false, cancellationToken)));
        }
    }

    public async Task<(bool Ok, string Message)> HandleReadyVoteAsync(string clientId, bool ready, CancellationToken cancellationToken = default)
    {
        List<JellyClientConnection> targets = new();
        byte[]? payload = null;
        List<JellyClientConnection> allJoined = new();
        byte[]? roomListPayload = null;
        var nowMs = NowMs();

        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var player) || !player.IsJoined || player.ClientType != "game")
            {
                return (false, "게임 방에 참가 중인 플레이어만 시작 준비를 누를 수 있습니다.");
            }
            if (!_rooms.TryGetValue(player.Room, out var room))
            {
                return (false, "방을 찾을 수 없습니다.");
            }
            if (room.Phase != "waiting")
            {
                return (false, "현재 대기실 단계가 아닙니다.");
            }

            var gameCount = CountGamePlayersLocked(room.Name);
            if (ready && gameCount < MinPlayersToStart)
            {
                return (false, $"혼자서는 시작할 수 없습니다. 최소 {MinPlayersToStart}명 이상 모이면 투표 시작을 누를 수 있습니다.");
            }

            if (ready)
            {
                room.ReadyPlayers.Add(player.Id);
                player.IsReady = true;
            }
            else
            {
                room.ReadyPlayers.Remove(player.Id);
                player.IsReady = false;
            }

            var readyCount = room.ReadyPlayers.Count;
            var required = RequiredMajority(gameCount);
            string notice;

            if (gameCount >= MinPlayersToStart && readyCount >= required)
            {
                if (!room.PhaseEndsAtMs.HasValue)
                {
                    room.PhaseEndsAtMs = nowMs + room.WaitSeconds * 1000L;
                    notice = $"🔥 과반수({readyCount}/{gameCount}명)가 투표 시작에 동의했습니다! {room.WaitSeconds}초 후 모드 투표가 시작됩니다!";
                }
                else
                {
                    notice = $"✋ {player.Nickname} 님이 투표 시작에 동의했습니다 ({readyCount}/{gameCount}명).";
                }
            }
            else
            {
                if (room.PhaseEndsAtMs.HasValue)
                {
                    room.PhaseEndsAtMs = null;
                    notice = $"⏸️ {player.Nickname} 님이 시작 동의를 취소해 카운트다운이 중단되었습니다 ({readyCount}/{gameCount}명, 과반수 {required}명 필요).";
                }
                else
                {
                    notice = ready
                        ? $"✋ {player.Nickname} 님이 투표 시작에 동의했습니다 ({readyCount}/{gameCount}명, 과반수 {required}명 필요)."
                        : $"✋ {player.Nickname} 님이 투표 시작 동의를 취소했습니다 ({readyCount}/{gameCount}명).";
                }
            }

            targets = GetRoomConnectionsLocked(room.Name);
            payload = Serialize(BuildPhaseMessageLocked(room, nowMs, notice, messageType: "ready_update"));
            allJoined = GetAllJoinedConnectionsLocked();
            roomListPayload = Serialize(new JellyServerMessage
            {
                Type = "room_list",
                ServerTimeMs = nowMs,
                Rooms = BuildChatRoomListLocked(),
                Servers = BuildServerStageListLocked()
            });
        }

        if (payload is not null && targets.Count > 0)
        {
            await Task.WhenAll(targets.Select(c => c.SendAsync(payload, dropIfBusy: false, cancellationToken)));
        }
        if (roomListPayload is not null && allJoined.Count > 0)
        {
            await Task.WhenAll(allJoined.Select(c => c.SendAsync(roomListPayload, dropIfBusy: false, cancellationToken)));
        }

        return (true, ready ? "투표 시작에 동의했습니다." : "투표 시작 동의를 취소했습니다.");
    }

    public async Task<(bool Ok, string Message)> HandleVoteModeAsync(string clientId, string? rawModeId, CancellationToken cancellationToken = default)
    {
        var mode = FindMode(rawModeId);
        if (mode is null)
        {
            return (false, "지원하지 않는 게임 모드입니다.");
        }

        List<JellyClientConnection> targets = new();
        byte[]? votePayload = null;
        var nowMs = NowMs();

        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var player) || !player.IsJoined || player.ClientType != "game")
            {
                return (false, "게임 방에 참가 중인 플레이어만 투표할 수 있습니다.");
            }
            if (!_rooms.TryGetValue(player.Room, out var room))
            {
                return (false, "방을 찾을 수 없습니다.");
            }
            if (room.Phase != "voting")
            {
                return (false, "현재 투표 단계가 아닙니다.");
            }

            room.Votes[player.Id] = mode.Id;
            player.VotedModeId = mode.Id;

            // 방 안의 모든 게임 플레이어가 투표 완료하면 남은 시간을 1.5초로 단축해 빠르게 룰렛 진행
            var gamePlayerIds = _players.Values
                .Where(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase))
                .Select(p => p.Id)
                .ToList();

            if (gamePlayerIds.Count > 0 && gamePlayerIds.All(id => room.Votes.ContainsKey(id)))
            {
                var fastEnd = nowMs + VotingFastFinishMs;
                if (room.PhaseEndsAtMs is null || room.PhaseEndsAtMs.Value > fastEnd)
                {
                    room.PhaseEndsAtMs = fastEnd;
                }
            }

            targets = GetRoomConnectionsLocked(room.Name);
            votePayload = Serialize(new JellyServerMessage
            {
                Type = "vote_update",
                ServerTimeMs = nowMs,
                Room = room.Name,
                ServerLabel = room.Label,
                Phase = room.Phase,
                PhaseEndsAtMs = room.PhaseEndsAtMs,
                PlayerId = player.Id,
                Sender = player.Nickname,
                SelectedModeId = mode.Id,
                Modes = GameModes,
                Votes = BuildVoteCountsLocked(room),
                PlayerVotes = new Dictionary<string, string>(room.Votes),
                Content = $"🗳️ {player.Nickname} 님이 [{mode.ShortName}]에 투표했습니다."
            });
        }

        if (votePayload is not null && targets.Count > 0)
        {
            await Task.WhenAll(targets.Select(c => c.SendAsync(votePayload, dropIfBusy: false, cancellationToken)));
        }

        return (true, $"{mode.Name}에 투표했습니다.");
    }

    public void UpdatePlayerState(string clientId, JellyClientPayload payload)
    {
        if (float.IsNaN(payload.X) || float.IsNaN(payload.Y) || float.IsNaN(payload.Z) || float.IsNaN(payload.Yaw))
        {
            return;
        }

        var nowMs = NowMs();
        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined || p.ClientType != "game")
            {
                return;
            }

            // 잡아먹혀서 부활 대기 중인 플레이어는 위치/크기 갱신을 무시
            if (p.EatenUntilMs > nowMs)
            {
                return;
            }

            _rooms.TryGetValue(p.Room, out var room);
            var isSurvivalPlaying = room is not null && room.Phase == "playing" && string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase);
            var isColorPaintPlaying = room is not null && room.Phase == "playing" && string.Equals(room.SelectedModeId, "color_paint", StringComparison.OrdinalIgnoreCase);

            if (isSurvivalPlaying && !p.Alive)
            {
                return;
            }

            if (isSurvivalPlaying)
            {
                // 서바이벌 시작 직후(2.5초) 기존 맵 좌표(y < -14)가 잔류 패킷으로 들어와 즉시 낙하 판정되는 것을 차단
                var sinceStart = room!.MatchStartedAtMs.HasValue ? (nowMs - room.MatchStartedAtMs.Value) : 0;
                if (sinceStart < 2500 && payload.Y < -14f)
                {
                    return;
                }
                p.X = Math.Clamp(payload.X, -500f, 500f);
                p.Y = Math.Clamp(payload.Y, -120f, 200f);
                p.Z = Math.Clamp(payload.Z, -500f, 500f);
                p.Yaw = payload.Yaw;
                p.Anim = payload.Anim is "idle" or "move" or "jump" or "fail" ? payload.Anim : "idle";
                // 서바이벌 모드에서는 레벨/크기를 서버 권한으로 유지
                p.R = Math.Clamp(payload.R, 0, 255);
                p.G = Math.Clamp(payload.G, 0, 255);
                p.B = Math.Clamp(payload.B, 0, 255);
            }
            else if (isColorPaintPlaying)
            {
                p.X = Math.Clamp(payload.X, -500f, 500f);
                p.Y = Math.Clamp(payload.Y, -120f, 200f);
                p.Z = Math.Clamp(payload.Z, -500f, 500f);
                p.Yaw = payload.Yaw;
                p.Anim = payload.Anim is "idle" or "move" or "jump" or "fail" ? payload.Anim : "idle";
                // 색채우기 모드에서는 고유 색상 고정 & 크기/레벨 증가 금지
                p.Scale = 2f;
                p.ScaleLevel = 1;
                if (p.AssignedR.HasValue && p.AssignedG.HasValue && p.AssignedB.HasValue)
                {
                    p.R = p.AssignedR.Value;
                    p.G = p.AssignedG.Value;
                    p.B = p.AssignedB.Value;
                }
                p.Score = p.PaintCount * 100;
            }
            else
            {
                p.X = Math.Clamp(payload.X, -500f, 500f);
                p.Y = Math.Clamp(payload.Y, -120f, 200f);
                p.Z = Math.Clamp(payload.Z, -500f, 500f);
                p.Yaw = payload.Yaw;
                p.Anim = payload.Anim is "idle" or "move" or "jump" or "fail" ? payload.Anim : "idle";
                p.Scale = Math.Clamp(payload.Scale, 1f, 30f);
                p.ScaleLevel = Math.Clamp(payload.ScaleLevel, 1, 5);
                p.R = Math.Clamp(payload.R, 0, 255);
                p.G = Math.Clamp(payload.G, 0, 255);
                p.B = Math.Clamp(payload.B, 0, 255);
                p.Score = Math.Max(p.Kills * 500, Math.Max(0, payload.Score));
            }
        }
    }

    public async Task HandleSurvivalFallAsync(string clientId, CancellationToken cancellationToken)
    {
        List<JellyClientConnection> targets = new();
        List<byte[]> messages = new();
        var nowMs = NowMs();

        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined || p.ClientType != "game") return;
            if (!_rooms.TryGetValue(p.Room, out var room) || room.Phase != "playing") return;
            if (!string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase) || room.Survival is null) return;
            if (!p.Alive) return;
            var sinceStart = room.MatchStartedAtMs.HasValue ? (nowMs - room.MatchStartedAtMs.Value) : 0;
            if (sinceStart < 2200) return;
            if (nowMs - p.LastFallHandledAtMs < 1500) return;

            p.LastFallHandledAtMs = nowMs;
            targets = GetRoomConnectionsLocked(room.Name);
            var evts = ApplySurvivalFallLocked(room, p, nowMs);
            foreach (var e in evts)
            {
                messages.Add(Serialize(e));
            }
        }

        foreach (var msg in messages)
        {
            if (targets.Count > 0)
            {
                await Task.WhenAll(targets.Select(c => c.SendAsync(msg, dropIfBusy: false, cancellationToken)));
            }
        }
    }

    public async Task HandleSurvivalEatJellyAsync(string clientId, string? jellyId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(jellyId)) return;

        List<JellyClientConnection> targets = new();
        byte[]? eventBytes = null;
        var nowMs = NowMs();

        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined || p.ClientType != "game" || !p.Alive) return;
            if (!_rooms.TryGetValue(p.Room, out var room) || room.Phase != "playing") return;
            if (!string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase) || room.Survival is null) return;

            var evt = TryConsumeSurvivalJellyLocked(room, p, jellyId, nowMs);
            if (evt is not null)
            {
                targets = GetRoomConnectionsLocked(room.Name);
                eventBytes = Serialize(evt);
            }
        }

        if (eventBytes is not null && targets.Count > 0)
        {
            await Task.WhenAll(targets.Select(c => c.SendAsync(eventBytes, dropIfBusy: false, cancellationToken)));
        }
    }

    public void HandleJellyEat(string clientId, float x, float y, float z, CancellationToken cancellationToken)
    {
        List<JellyClientConnection> others;
        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined || p.ClientType != "game")
            {
                return;
            }
            others = GetRoomConnectionsLocked(p.Room, excludeId: clientId, gameOnly: true);
        }

        if (others.Count == 0)
        {
            return;
        }

        var msg = Serialize(new JellyServerMessage
        {
            Type = "jelly_eaten",
            ServerTimeMs = NowMs(),
            PlayerId = clientId,
            X = MathF.Round(x, 2),
            Y = MathF.Round(y, 2),
            Z = MathF.Round(z, 2)
        });

        foreach (var target in others)
        {
            _ = target.SendAsync(msg, dropIfBusy: false, cancellationToken);
        }
    }

    public async Task HandlePlayerClearedAsync(string clientId, int stars, float clearTime, CancellationToken cancellationToken)
    {
        string? nickname = null;
        string? roomName = null;
        int rank = 0;
        List<JellyClientConnection> targets = new();

        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined || p.ClientType != "game")
            {
                return;
            }

            if (p.Cleared)
            {
                return;
            }

            if (_rooms.TryGetValue(p.Room, out var room))
            {
                if (room.Phase != "playing")
                {
                    return;
                }
                room.ClearedCount++;
                rank = room.ClearedCount;
            }
            else
            {
                rank = 1;
            }

            p.Cleared = true;
            p.ClearRank = rank;
            nickname = p.Nickname;
            roomName = p.Room;
            targets = GetRoomConnectionsLocked(p.Room);
        }

        if (nickname is null || targets.Count == 0)
        {
            return;
        }

        var timeSec = Math.Max(0, (int)MathF.Round(clearTime));
        var msg = Serialize(new JellyServerMessage
        {
            Type = "player_cleared",
            ServerTimeMs = NowMs(),
            PlayerId = clientId,
            SenderId = clientId,
            Sender = nickname,
            Room = roomName,
            Rank = rank,
            Stars = Math.Clamp(stars, 1, 3),
            Content = $"🏆 {nickname} 님이 {rank}등으로 클리어했습니다! ({timeSec}초)"
        });

        await Task.WhenAll(targets.Select(c => c.SendAsync(msg, dropIfBusy: false, cancellationToken)));
    }

    public async Task HandleRestartAsync(string clientId, CancellationToken cancellationToken)
    {
        JellyRoomState? roomState = null;
        string? roomName = null;
        List<JellyClientConnection> targets = new();

        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined || p.ClientType != "game")
            {
                return;
            }

            p.Cleared = false;
            p.ClearRank = 0;
            p.Score = 0;
            p.Scale = 2f;
            p.ScaleLevel = 1;
            p.R = 255;
            p.G = 255;
            p.B = 255;

            roomName = p.Room;
            if (_rooms.TryGetValue(p.Room, out var existing))
            {
                roomState = existing;
                targets = new List<JellyClientConnection> { p.Connection };
            }
        }

        if (roomState is not null && roomName is not null && targets.Count > 0)
        {
            var msg = Serialize(new JellyServerMessage
            {
                Type = "room_goal",
                ServerTimeMs = NowMs(),
                Room = roomName,
                ServerLabel = roomState.Label,
                TargetColor = roomState.TargetColor,
                TargetScaleLevel = roomState.TargetScaleLevel
            });
            await targets[0].SendAsync(msg, dropIfBusy: false, cancellationToken);
        }
    }

    public async Task HandleChatAsync(string clientId, string? rawContent, CancellationToken cancellationToken)
    {
        var content = rawContent?.Trim();
        if (string.IsNullOrWhiteSpace(content))
        {
            return;
        }
        if (content.Length > 500)
        {
            content = content[..500];
        }

        string? sender = null;
        string? roomName = null;
        string? clientType = null;
        List<JellyClientConnection> targets = new();
        lock (_lock)
        {
            if (!_players.TryGetValue(clientId, out var p) || !p.IsJoined)
            {
                return;
            }
            sender = p.Nickname;
            roomName = p.Room;
            clientType = p.ClientType;
            targets = GetRoomConnectionsLocked(p.Room);
        }

        if (sender is null || targets.Count == 0)
        {
            return;
        }

        var msg = Serialize(new JellyServerMessage
        {
            Type = "chat",
            ServerTimeMs = NowMs(),
            PlayerId = clientId,
            SenderId = clientId,
            Sender = sender,
            Room = roomName,
            ClientType = clientType,
            Content = content
        });

        await Task.WhenAll(targets.Select(c => c.SendAsync(msg, dropIfBusy: false, cancellationToken)));
    }

    public Task SendPongAsync(JellyClientConnection client, long? clientTimeMs, CancellationToken cancellationToken)
    {
        var bytes = Serialize(new JellyServerMessage
        {
            Type = "pong",
            ServerTimeMs = NowMs(),
            ClientTimeMs = clientTimeMs
        });
        return client.SendAsync(bytes, dropIfBusy: false, cancellationToken);
    }

    public Task SendErrorAsync(JellyClientConnection client, string message, CancellationToken cancellationToken)
    {
        var bytes = Serialize(new JellyServerMessage
        {
            Type = "error",
            ServerTimeMs = NowMs(),
            Content = message
        });
        return client.SendAsync(bytes, dropIfBusy: false, cancellationToken);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(1000.0 / SyncRateHz));

        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            var nowMs = NowMs();
            List<(List<JellyClientConnection> Targets, byte[] Payload, bool DropIfBusy)> broadcasts = new();
            var roomListDirty = false;

            lock (_lock)
            {
                foreach (var room in _rooms.Values)
                {
                    var gamePlayers = _players.Values
                        .Where(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase))
                        .ToList();

                    // 1) 매치 페이즈 상태 머신 진행 (서버 시간 기준)
                    if (gamePlayers.Count == 0)
                    {
                        if (room.Phase != "waiting" || room.PhaseEndsAtMs is not null)
                        {
                            ResetRoomToWaitingLocked(room);
                            roomListDirty = true;
                        }
                        continue;
                    }

                    if (room.Phase == "waiting" && room.PhaseEndsAtMs.HasValue)
                    {
                        var required = RequiredMajority(gamePlayers.Count);
                        if (gamePlayers.Count < MinPlayersToStart || room.ReadyPlayers.Count < required)
                        {
                            room.PhaseEndsAtMs = null;
                            roomListDirty = true;
                            broadcasts.Add((
                                GetRoomConnectionsLocked(room.Name),
                                Serialize(BuildPhaseMessageLocked(room, nowMs, "⏸️ 인원/과반수 조건이 충족되지 않아 시작 카운트다운이 취소되었습니다.")),
                                false));
                        }
                        else if (nowMs >= room.PhaseEndsAtMs.Value)
                        {
                            TransitionToVotingLocked(room, nowMs);
                            roomListDirty = true;
                            broadcasts.Add((
                                GetRoomConnectionsLocked(room.Name),
                                Serialize(BuildPhaseMessageLocked(room, nowMs, "🗳️ 게임 모드를 클릭해서 투표해 주세요!")),
                                false));
                        }
                    }
                    else if (room.Phase == "voting" && room.PhaseEndsAtMs.HasValue && nowMs >= room.PhaseEndsAtMs.Value)
                    {
                        TransitionToRouletteLocked(room, gamePlayers, nowMs);
                        roomListDirty = true;
                        broadcasts.Add((
                            GetRoomConnectionsLocked(room.Name),
                            Serialize(BuildPhaseMessageLocked(room, nowMs, "🎰 투표권 중에서 게임 모드를 추첨합니다!")),
                            false));
                    }
                    else if (room.Phase == "roulette" && room.PhaseEndsAtMs.HasValue && nowMs >= room.PhaseEndsAtMs.Value)
                    {
                        TransitionToCountdownLocked(room, nowMs);
                        roomListDirty = true;
                        var mode = FindMode(room.SelectedModeId);
                        broadcasts.Add((
                            GetRoomConnectionsLocked(room.Name),
                            Serialize(BuildPhaseMessageLocked(room, nowMs, $"⏱️ [{mode?.Name ?? room.SelectedModeId}] 선택 완료! 곧 시작합니다!")),
                            false));
                    }
                    else if (room.Phase == "countdown" && room.PhaseEndsAtMs.HasValue && nowMs >= room.PhaseEndsAtMs.Value)
                    {
                        TransitionToPlayingLocked(room, gamePlayers, nowMs);
                        roomListDirty = true;
                        var mode = FindMode(room.SelectedModeId);
                        broadcasts.Add((
                            GetRoomConnectionsLocked(room.Name),
                            Serialize(BuildPhaseMessageLocked(room, nowMs, $"🚀 [{mode?.Name ?? room.SelectedModeId}] 게임 시작!")),
                            false));
                    }
                    else if (room.Phase == "playing")
                    {
                        // 모드 2 (잡아먹기 배틀): 서버 권한형 포식 충돌 판정
                        if (string.Equals(room.SelectedModeId, "eat_battle", StringComparison.OrdinalIgnoreCase) && gamePlayers.Count >= 2)
                        {
                            var eatMessages = ProcessEatBattleCollisionsLocked(room, gamePlayers, nowMs);
                            if (eatMessages.Count > 0)
                            {
                                var allRoomConns = GetRoomConnectionsLocked(room.Name);
                                foreach (var em in eatMessages)
                                {
                                    broadcasts.Add((allRoomConns, Serialize(em), false));
                                }
                            }
                        }
                        // 모드 3 (서바이벌): 발판 점멸·소멸·3초 복구, 패턴 가속, 젤리 낙하/섭취, 최후의 1인 우승
                        else if (string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase))
                        {
                            var survivalMsgs = ProcessSurvivalTickLocked(room, gamePlayers, nowMs, out var survivalEnded);
                            if (survivalMsgs.Count > 0)
                            {
                                var allRoomConns = GetRoomConnectionsLocked(room.Name);
                                foreach (var sm in survivalMsgs)
                                {
                                    broadcasts.Add((allRoomConns, Serialize(sm), false));
                                }
                            }
                            if (survivalEnded)
                            {
                                roomListDirty = true;
                            }
                        }
                        // 모드 4 (색채우기): 흰색 곰돌이 터치 시 플레이어 고유 색으로 염색
                        else if (string.Equals(room.SelectedModeId, "color_paint", StringComparison.OrdinalIgnoreCase))
                        {
                            var paintMsgs = ProcessColorPaintTickLocked(room, gamePlayers, nowMs);
                            if (paintMsgs.Count > 0)
                            {
                                var allRoomConns = GetRoomConnectionsLocked(room.Name);
                                foreach (var pm in paintMsgs)
                                {
                                    broadcasts.Add((allRoomConns, Serialize(pm), false));
                                }
                            }
                        }

                        if (room.Phase == "playing" && room.MatchEndsAtMs.HasValue && nowMs >= room.MatchEndsAtMs.Value)
                        {
                            room.Phase = "ended";
                            room.PhaseEndsAtMs = nowMs + EndedResetDurationMs;
                            roomListDirty = true;
                            var winner = BuildRoomSnapshotLocked(room.Name).FirstOrDefault();
                            room.WinnerId = winner?.Id;
                            room.WinnerName = winner?.Name;
                            var endNotice = string.Equals(room.SelectedModeId, "color_paint", StringComparison.OrdinalIgnoreCase) && winner is not null
                                ? $"🎨 시간 종료! 우승: {winner.Name} ({winner.PaintCount}개 칠함! 잠시 후 대기실로 돌아갑니다)"
                                : winner is not null
                                    ? $"🏁 라운드 종료! 우승: {winner.Name} (잠시 후 대기실로 돌아갑니다)"
                                    : "🏁 라운드가 종료되었습니다!";
                            broadcasts.Add((
                                GetRoomConnectionsLocked(room.Name),
                                Serialize(BuildPhaseMessageLocked(room, nowMs, endNotice)),
                                false));
                        }
                    }
                    else if (room.Phase == "ended" && room.PhaseEndsAtMs.HasValue && nowMs >= room.PhaseEndsAtMs.Value)
                    {
                        ResetRoomToWaitingLocked(room);
                        roomListDirty = true;
                        broadcasts.Add((
                            GetRoomConnectionsLocked(room.Name),
                            Serialize(BuildPhaseMessageLocked(room, nowMs, "🔄 대기실로 돌아왔습니다! 2명 이상 과반수가 시작 준비를 누르면 다음 라운드가 시작됩니다.")),
                            false));
                    }

                    // 2) 20Hz 플레이어 상태 스냅샷 전송 (서버 시간·현재 단계·준비 현황·모드별 상태 포함)
                    var gameTargets = gamePlayers.Select(p => p.Connection).ToList();
                    var snapshot = BuildRoomSnapshotLocked(room.Name);
                    var bytes = Serialize(new JellyServerMessage
                    {
                        Type = "players_snapshot",
                        ServerTimeMs = nowMs,
                        Room = room.Name,
                        ServerLabel = room.Label,
                        Phase = room.Phase,
                        PhaseEndsAtMs = room.PhaseEndsAtMs,
                        MatchStartedAtMs = room.MatchStartedAtMs,
                        MatchEndsAtMs = room.MatchEndsAtMs,
                        SelectedModeId = room.SelectedModeId,
                        MinPlayers = MinPlayersToStart,
                        ReadyCount = room.ReadyPlayers.Count,
                        RequiredMajority = RequiredMajority(gamePlayers.Count),
                        ReadyPlayerIds = room.ReadyPlayers.ToList(),
                        WinnerId = room.WinnerId,
                        WinnerName = room.WinnerName,
                        Survival = BuildSurvivalDtoLocked(room, gamePlayers),
                        ColorPaint = BuildColorPaintDtoLocked(room, gamePlayers),
                        Players = snapshot
                    });
                    broadcasts.Add((gameTargets, bytes, true));
                }

                if (roomListDirty)
                {
                    var allJoined = GetAllJoinedConnectionsLocked();
                    if (allJoined.Count > 0)
                    {
                        broadcasts.Add((
                            allJoined,
                            Serialize(new JellyServerMessage
                            {
                                Type = "room_list",
                                ServerTimeMs = nowMs,
                                Rooms = BuildChatRoomListLocked(),
                                Servers = BuildServerStageListLocked()
                            }),
                            false));
                    }
                }
            }

            foreach (var (targets, payload, dropIfBusy) in broadcasts)
            {
                foreach (var client in targets)
                {
                    _ = client.SendAsync(payload, dropIfBusy: dropIfBusy, stoppingToken);
                }
            }
        }
    }

    private void TransitionToVotingLocked(JellyRoomState room, long nowMs)
    {
        room.Phase = "voting";
        room.PhaseEndsAtMs = nowMs + VotingDurationMs;
        room.Votes.Clear();
        room.RouletteTickets = new List<RouletteTicket>();
        room.WinningTicketIndex = null;
        room.SelectedModeId = null;
        room.MatchStartedAtMs = null;
        room.MatchEndsAtMs = null;

        foreach (var p in _players.Values.Where(p => p.IsJoined && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase)))
        {
            p.VotedModeId = null;
        }
    }

    private void TransitionToRouletteLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers, long nowMs)
    {
        var tickets = new List<RouletteTicket>();
        foreach (var p in gamePlayers)
        {
            if (room.Votes.TryGetValue(p.Id, out var votedId))
            {
                var mode = FindMode(votedId);
                if (mode is not null)
                {
                    tickets.Add(new RouletteTicket(p.Id, p.Nickname, mode.Id, mode.ShortName, mode.Icon, mode.AccentColor));
                }
            }
        }

        // 아무도 투표하지 않은 경우 모든 모드 1장씩 균등 풀에서 추첨
        if (tickets.Count == 0)
        {
            foreach (var mode in GameModes)
            {
                tickets.Add(new RouletteTicket("system", "기본 추첨", mode.Id, mode.ShortName, mode.Icon, mode.AccentColor));
            }
        }

        var winIdx = _rng.Next(tickets.Count);
        room.Phase = "roulette";
        room.RouletteTickets = tickets;
        room.WinningTicketIndex = winIdx;
        room.SelectedModeId = tickets[winIdx].ModeId;
        room.PhaseEndsAtMs = nowMs + RouletteDurationMs;
    }

    private void TransitionToCountdownLocked(JellyRoomState room, long nowMs)
    {
        room.Phase = "countdown";
        room.MatchStartedAtMs = nowMs + CountdownDurationMs;
        room.PhaseEndsAtMs = room.MatchStartedAtMs;
    }

    private void TransitionToPlayingLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers, long nowMs)
    {
        var isSurvival = string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase);
        var isColorPaint = string.Equals(room.SelectedModeId, "color_paint", StringComparison.OrdinalIgnoreCase);
        var isEatBattle = string.Equals(room.SelectedModeId, "eat_battle", StringComparison.OrdinalIgnoreCase);

        var durationMs = isSurvival
            ? SurvivalMatchDurationMs
            : isColorPaint
                ? ColorPaintMatchDurationMs
                : MatchDurationMs;

        room.Phase = "playing";
        room.MatchStartedAtMs = nowMs;
        room.MatchEndsAtMs = nowMs + durationMs;
        room.PhaseEndsAtMs = room.MatchEndsAtMs;
        room.ClearedCount = 0;
        room.WinnerId = null;
        room.WinnerName = null;
        room.Survival = null;
        room.ColorPaint = null;

        for (var i = 0; i < gamePlayers.Count; i++)
        {
            var p = gamePlayers[i];
            p.Cleared = false;
            p.ClearRank = 0;
            p.Kills = 0;
            p.Deaths = 0;
            p.EatenUntilMs = 0;
            p.ShieldUntilMs = isEatBattle ? nowMs + 3000L : 0;
            p.Alive = true;
            p.SurvivalJelliesEaten = 0;
            p.LastFallHandledAtMs = 0;
            p.PaintCount = 0;
            p.AssignedR = null;
            p.AssignedG = null;
            p.AssignedB = null;
            p.Score = 0;
        }

        if (isSurvival)
        {
            InitializeSurvivalStateLocked(room, gamePlayers, nowMs);
        }
        else if (isColorPaint)
        {
            InitializeColorPaintStateLocked(room, gamePlayers);
        }
    }

    private void ResetRoomToWaitingLocked(JellyRoomState room)
    {
        room.Phase = "waiting";
        room.PhaseEndsAtMs = null;
        room.MatchStartedAtMs = null;
        room.MatchEndsAtMs = null;
        room.SelectedModeId = null;
        room.WinnerId = null;
        room.WinnerName = null;
        room.Survival = null;
        room.ColorPaint = null;
        room.ReadyPlayers.Clear();
        room.Votes.Clear();
        room.RouletteTickets = new List<RouletteTicket>();
        room.WinningTicketIndex = null;
        room.ClearedCount = 0;
        room.TargetColor = TargetColors[_rng.Next(TargetColors.Length)];
        room.TargetScaleLevel = _rng.NextDouble() < 0.5 ? 4 : 5;

        foreach (var p in _players.Values.Where(p => p.IsJoined && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase)))
        {
            p.IsReady = false;
            p.VotedModeId = null;
            p.Alive = true;
            p.SurvivalJelliesEaten = 0;
            p.PaintCount = 0;
            p.AssignedR = null;
            p.AssignedG = null;
            p.AssignedB = null;
        }
    }

    /// <summary>
    /// 대기 카운트다운 / 투표 / 룰렛 / 3·2·1 진행 도중 플레이어가 퇴장했을 때
    /// 인원이 부족하거나 시작 동의/참가 인원이 빠졌는지 확인해 다시 시작 준비(waiting) 시퀀스로 복귀시킵니다.
    /// </summary>
    private byte[]? EvaluateDepartureRollbackLocked(
        JellyRoomState room,
        string departedNickname,
        bool wasReady,
        bool hadVoted,
        int remainingGamePlayers,
        long nowMs)
    {
        if (room.Phase == "waiting")
        {
            if (room.PhaseEndsAtMs.HasValue)
            {
                var required = RequiredMajority(remainingGamePlayers);
                if (remainingGamePlayers < MinPlayersToStart || wasReady || room.ReadyPlayers.Count < required)
                {
                    room.PhaseEndsAtMs = null;
                    room.ReadyPlayers.Clear();
                    foreach (var p in _players.Values.Where(p => p.IsJoined && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase)))
                    {
                        p.IsReady = false;
                    }
                    var msg = remainingGamePlayers < MinPlayersToStart
                        ? $"⚠️ {departedNickname} 님이 퇴장해 혼자 남았습니다. 2명 이상 모인 뒤 다시 시작 준비를 눌러 주세요."
                        : $"⚠️ {departedNickname} 님이 퇴장해 시작 카운트다운이 취소되었습니다. 인원을 확인하고 다시 시작 준비를 눌러 주세요!";
                    return Serialize(BuildPhaseMessageLocked(room, nowMs, msg));
                }
            }
            else if (wasReady || remainingGamePlayers < MinPlayersToStart)
            {
                if (remainingGamePlayers < MinPlayersToStart)
                {
                    room.ReadyPlayers.Clear();
                    foreach (var p in _players.Values.Where(p => p.IsJoined && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase)))
                    {
                        p.IsReady = false;
                    }
                }
                return Serialize(BuildPhaseMessageLocked(room, nowMs, $"📢 {departedNickname} 님이 퇴장했습니다. 현재 인원: {remainingGamePlayers}명", messageType: "ready_update"));
            }
            return null;
        }

        if (room.Phase is "voting" or "roulette" or "countdown")
        {
            // 시작/투표/룰렛/카운트다운 도중 인원이 빠지면(2명 미만 또는 투표/시작 참가자 이탈) 다시 시작 준비 시퀀스로 복귀!
            if (remainingGamePlayers < MinPlayersToStart || wasReady || hadVoted)
            {
                ResetRoomToWaitingLocked(room);
                var msg = remainingGamePlayers < MinPlayersToStart
                    ? $"⚠️ {departedNickname} 님이 퇴장해 인원이 부족합니다(1명). 다른 플레이어를 기다린 뒤 다시 시작 준비를 진행해 주세요!"
                    : $"⚠️ {departedNickname} 님이 진행 중 퇴장해 시작이 취소되었습니다! 인원을 확인하고 다시 시작 준비를 눌러 주세요.";
                return Serialize(BuildPhaseMessageLocked(room, nowMs, msg));
            }
        }
        else if (room.Phase == "playing" && string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase))
        {
            var survivors = _players.Values
                .Where(p => p.IsJoined && p.ClientType == "game" && p.Alive && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (survivors.Count <= 1)
            {
                var winner = survivors.FirstOrDefault();
                room.Phase = "ended";
                room.PhaseEndsAtMs = nowMs + EndedResetDurationMs;
                room.WinnerId = winner?.Id;
                room.WinnerName = winner?.Nickname;
                var msg = winner is not null
                    ? $"🏆 최후의 생존자 {winner.Nickname} 님 우승! ({departedNickname} 님 퇴장)"
                    : "🏁 서바이벌 라운드가 종료되었습니다!";
                return Serialize(BuildPhaseMessageLocked(room, nowMs, msg));
            }
        }

        return null;
    }

    private int CountGamePlayersLocked(string roomName)
    {
        return _players.Values.Count(p =>
            p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, roomName, StringComparison.OrdinalIgnoreCase));
    }

    private List<JellyServerMessage> ProcessEatBattleCollisionsLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers, long nowMs)
    {
        var events = new List<JellyServerMessage>();

        for (var i = 0; i < gamePlayers.Count; i++)
        {
            var a = gamePlayers[i];
            if (a.EatenUntilMs > nowMs) continue;

            for (var j = i + 1; j < gamePlayers.Count; j++)
            {
                var b = gamePlayers[j];
                if (b.EatenUntilMs > nowMs) continue;

                var dx = a.X - b.X;
                var dz = a.Z - b.Z;
                var dy = MathF.Abs(a.Y - b.Y);
                var eatRadius = MathF.Max(2.4f, (a.Scale + b.Scale) * 0.55f);
                var maxVertical = MathF.Max(3.5f, MathF.Max(a.Scale, b.Scale) * 1.15f);

                if (dy > maxVertical || (dx * dx + dz * dz) > (eatRadius * eatRadius))
                {
                    continue;
                }

                JellyPlayerRecord? killer = null;
                JellyPlayerRecord? victim = null;

                var aBigger = a.ScaleLevel > b.ScaleLevel || a.Scale >= b.Scale * 1.12f;
                var bBigger = b.ScaleLevel > a.ScaleLevel || b.Scale >= a.Scale * 1.12f;

                if (aBigger && b.ShieldUntilMs <= nowMs)
                {
                    killer = a;
                    victim = b;
                }
                else if (bBigger && a.ShieldUntilMs <= nowMs)
                {
                    killer = b;
                    victim = a;
                }

                if (killer is null || victim is null)
                {
                    continue;
                }

                killer.Kills++;
                killer.Score += 500;

                victim.Deaths++;
                victim.EatenUntilMs = nowMs + EatRespawnDurationMs;
                victim.ShieldUntilMs = nowMs + EatRespawnDurationMs + RespawnShieldDurationMs;
                victim.Scale = 2f;
                victim.ScaleLevel = 1;
                victim.R = 255;
                victim.G = 255;
                victim.B = 255;

                events.Add(new JellyServerMessage
                {
                    Type = "player_eaten",
                    ServerTimeMs = nowMs,
                    Room = room.Name,
                    ServerLabel = room.Label,
                    KillerId = killer.Id,
                    KillerName = killer.Nickname,
                    VictimId = victim.Id,
                    VictimName = victim.Nickname,
                    KillerKills = killer.Kills,
                    RespawnAtMs = victim.EatenUntilMs,
                    ShieldUntilMs = victim.ShieldUntilMs,
                    Content = $"🍽️ {killer.Nickname} 님이 {victim.Nickname} 님을 잡아먹었습니다! ({killer.Kills}킬)"
                });
            }
        }

        return events;
    }

    private JellyServerMessage BuildPhaseMessageLocked(JellyRoomState room, long nowMs, string content, string messageType = "phase_update")
    {
        var gamePlayers = _players.Values
            .Where(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, room.Name, StringComparison.OrdinalIgnoreCase))
            .ToList();
        var gameCount = gamePlayers.Count;
        return new JellyServerMessage
        {
            Type = messageType,
            ServerTimeMs = nowMs,
            Room = room.Name,
            ServerLabel = room.Label,
            Phase = room.Phase,
            PhaseEndsAtMs = room.PhaseEndsAtMs,
            MatchStartedAtMs = room.MatchStartedAtMs,
            MatchEndsAtMs = room.MatchEndsAtMs,
            SelectedModeId = room.SelectedModeId,
            SelectedMode = FindMode(room.SelectedModeId),
            Modes = GameModes,
            Votes = BuildVoteCountsLocked(room),
            PlayerVotes = new Dictionary<string, string>(room.Votes),
            RouletteTickets = room.RouletteTickets.Count > 0 ? room.RouletteTickets.ToList() : null,
            WinningTicketIndex = room.WinningTicketIndex,
            MinPlayers = MinPlayersToStart,
            ReadyCount = room.ReadyPlayers.Count,
            RequiredMajority = RequiredMajority(gameCount),
            ReadyPlayerIds = room.ReadyPlayers.ToList(),
            TargetColor = room.TargetColor,
            TargetScaleLevel = room.TargetScaleLevel,
            WinnerId = room.WinnerId,
            WinnerName = room.WinnerName,
            Survival = BuildSurvivalDtoLocked(room, gamePlayers),
            ColorPaint = BuildColorPaintDtoLocked(room, gamePlayers),
            Content = content
        };
    }

    // =========================================================================
    // 모드 3 (비스킷 서바이벌) 서버 권한형 엔진
    // =========================================================================
    private void InitializeSurvivalStateLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers, long nowMs)
    {
        var state = new SurvivalMatchState
        {
            Cycle = 0,
            SpeedTier = 0,
            SafeIntervalMs = 5000,
            BlinkDurationMs = 1600,
            NextWaveAtMs = nowMs + 5000,
            NextJellyReplenishAtMs = nowMs + 4500,
            WaveInProgress = false
        };

        var pitch = SurvivalMatchState.TileSize + SurvivalMatchState.TileGap;
        var halfCols = (SurvivalMatchState.GridCols - 1) * 0.5f;
        var halfRows = (SurvivalMatchState.GridRows - 1) * 0.5f;
        var id = 0;
        for (var r = 0; r < SurvivalMatchState.GridRows; r++)
        {
            for (var c = 0; c < SurvivalMatchState.GridCols; c++)
            {
                state.Tiles.Add(new SurvivalTileRecord
                {
                    Id = id++,
                    Col = c,
                    Row = r,
                    X = (c - halfCols) * pitch,
                    Z = (r - halfRows) * pitch,
                    State = "normal",
                    StateChangedAtMs = nowMs,
                    StateEndsAtMs = 0
                });
            }
        }

        // 플레이어들을 중앙 주변 서로 다른 발판 위에 배치 (Lv.1 시작)
        var centerTiles = state.Tiles
            .OrderBy(t => t.X * t.X + t.Z * t.Z)
            .ToList();
        for (var i = 0; i < gamePlayers.Count; i++)
        {
            var p = gamePlayers[i];
            var tile = centerTiles[i % centerTiles.Count];
            p.X = tile.X;
            p.Y = SurvivalMatchState.FloorY + 0.5f;
            p.Z = tile.Z;
            p.ScaleLevel = 1;
            p.Scale = SurvivalScales[0];
            p.Alive = true;
            p.SurvivalJelliesEaten = 0;
            p.Score = 0;
        }

        // 초기 가만히 있는 곰돌이 젤리 16마리 배치 (게임 시작 시 1회만 생성, 이후 추가 생성 없음)
        SpawnSurvivalJelliesLocked(state, targetCount: 16);
        room.Survival = state;
    }

    private void SpawnSurvivalJelliesLocked(SurvivalMatchState state, int targetCount)
    {
        var activeCount = state.Jellies.Count(j => !j.Falling);
        var toAdd = targetCount - activeCount;
        if (toAdd <= 0) return;

        var occupiedTiles = state.Jellies.Where(j => !j.Falling).Select(j => j.TileId).ToHashSet();
        var candidates = state.Tiles
            .Where(t => t.State == "normal" && !occupiedTiles.Contains(t.Id))
            .OrderBy(_ => _rng.Next())
            .Take(toAdd)
            .ToList();

        foreach (var tile in candidates)
        {
            var col = SurvivalJellyPalette[_rng.Next(SurvivalJellyPalette.Length)];
            var ox = ((float)_rng.NextDouble() - 0.5f) * (SurvivalMatchState.TileSize * 0.45f);
            var oz = ((float)_rng.NextDouble() - 0.5f) * (SurvivalMatchState.TileSize * 0.45f);
            state.Jellies.Add(new SurvivalJellyRecord
            {
                Id = $"sj-{++state.JellySeq}",
                TileId = tile.Id,
                X = tile.X + ox,
                Y = SurvivalMatchState.FloorY + 0.1f,
                Z = tile.Z + oz,
                R = col.R,
                G = col.G,
                B = col.B,
                Falling = false,
                FallenAtMs = 0
            });
        }
    }

    private static (int SpeedTier, int SafeIntervalMs, int BlinkDurationMs, int DropCount) ComputeSurvivalPattern(int cycle)
    {
        // 처음 2번(cycle 0, 1)은 기본 5초 간격, 이후 2~3회마다 점점 빨라짐 (단, 사라져있는 3초는 고정!)
        if (cycle < 2) return (0, 5000, 1600, 6);
        if (cycle < 4) return (1, 3800, 1350, 8);
        if (cycle < 6) return (2, 2800, 1100, 10);
        if (cycle < 8) return (3, 2000, 900, 12);
        return (4, 1400, 750, 14);
    }

    private List<JellyServerMessage> ProcessSurvivalTickLocked(
        JellyRoomState room,
        List<JellyPlayerRecord> gamePlayers,
        long nowMs,
        out bool matchEnded)
    {
        matchEnded = false;
        var events = new List<JellyServerMessage>();
        var s = room.Survival;
        if (s is null) return events;

        // 1) 이미 낙하한 지 1.8초 지난 젤리 정리
        s.Jellies.RemoveAll(j => j.Falling && nowMs - j.FallenAtMs >= 1800);

        // 2) 발판 상태 전이: blinking -> gone (3초 고정!), gone -> normal
        var anyTileChangedToNormal = false;
        var anyWaveActive = false;

        foreach (var tile in s.Tiles)
        {
            if (tile.State == "blinking")
            {
                if (nowMs >= tile.StateEndsAtMs)
                {
                    tile.State = "gone";
                    tile.StateChangedAtMs = nowMs;
                    tile.StateEndsAtMs = nowMs + SurvivalMatchState.GoneDurationMs; // 3초 고정!

                    // 이 발판 위에 있던 가만히 있는 곰돌이 젤리들은 즉시 아래로 낙하 (섭취 불가)
                    foreach (var j in s.Jellies)
                    {
                        if (!j.Falling && j.TileId == tile.Id)
                        {
                            j.Falling = true;
                            j.FallenAtMs = nowMs;
                        }
                    }
                }
                anyWaveActive = true;
            }
            else if (tile.State == "gone")
            {
                if (nowMs >= tile.StateEndsAtMs)
                {
                    tile.State = "normal";
                    tile.StateChangedAtMs = nowMs;
                    tile.StateEndsAtMs = 0;
                    anyTileChangedToNormal = true;
                }
                else
                {
                    anyWaveActive = true;
                }
            }
        }

        // 웨이브 완료 감지 -> 사이클 증가 & 2~3회 지나면 패턴 가속 (사라져있는 3초는 고정!)
        if (s.WaveInProgress && !anyWaveActive && anyTileChangedToNormal)
        {
            s.WaveInProgress = false;
            s.Cycle++;
            var prevTier = s.SpeedTier;
            var (tier, safeMs, blinkMs, _) = ComputeSurvivalPattern(s.Cycle);
            s.SpeedTier = tier;
            s.SafeIntervalMs = safeMs;
            s.BlinkDurationMs = blinkMs;
            s.NextWaveAtMs = nowMs + safeMs;

            if (tier > prevTier)
            {
                events.Add(new JellyServerMessage
                {
                    Type = "system",
                    ServerTimeMs = nowMs,
                    Room = room.Name,
                    Content = $"⚡ 서바이벌 패턴 가속! (단계 {tier + 1} · 간격 {safeMs / 1000.0:0.0}초 / 복구 3.0초 고정)"
                });
            }
        }

        // 다음 웨이브 시작: 랜덤 발판 선택 -> 빨간 점멸 시작
        if (!s.WaveInProgress && nowMs >= s.NextWaveAtMs)
        {
            var (_, _, blinkMs, dropCount) = ComputeSurvivalPattern(s.Cycle);
            var normalTiles = s.Tiles.Where(t => t.State == "normal").OrderBy(_ => _rng.Next()).ToList();
            var maxDrop = Math.Max(1, Math.Min(dropCount, normalTiles.Count - 4)); // 최소 4개 발판은 안전 유지
            for (var i = 0; i < maxDrop; i++)
            {
                var tile = normalTiles[i];
                tile.State = "blinking";
                tile.StateChangedAtMs = nowMs;
                tile.StateEndsAtMs = nowMs + blinkMs;
            }
            s.WaveInProgress = true;
        }

        // 3) 곰돌이 젤리는 게임 시작 시 1회만 배치 (추가 보충 없음)

        // 4) 서버 측 근접 젤리 섭취 판정 + 낙하 보조 판정 (우유 바다 데스존 y <= -12.5, 시작 후 2.5초 유예)
        var sinceMatchStart = room.MatchStartedAtMs.HasValue ? (nowMs - room.MatchStartedAtMs.Value) : 0;
        foreach (var p in gamePlayers)
        {
            if (!p.Alive) continue;

            // 낙하 보조 판정 (우유 바다 높이 y <= -12.5 에 실제로 빠졌을 때만 발동)
            if (sinceMatchStart >= 2500 && p.Y <= -12.5f && nowMs - p.LastFallHandledAtMs >= 1500)
            {
                p.LastFallHandledAtMs = nowMs;
                var fallEvts = ApplySurvivalFallLocked(room, p, nowMs);
                events.AddRange(fallEvts);
                if (room.Phase == "ended")
                {
                    matchEnded = true;
                    return events;
                }
                continue;
            }

            // 젤리 섭취 판정 (낙하 중이거나 사라진 발판의 젤리는 절대 섭취 불가)
            var eatRadius = 1.6f + p.Scale * 0.45f;
            var eatRadiusSq = eatRadius * eatRadius;
            for (var i = s.Jellies.Count - 1; i >= 0; i--)
            {
                var j = s.Jellies[i];
                if (j.Falling) continue;
                var tile = s.Tiles.FirstOrDefault(t => t.Id == j.TileId);
                if (tile is null || tile.State == "gone") continue;

                var dx = p.X - j.X;
                var dz = p.Z - j.Z;
                var dy = MathF.Abs(p.Y - j.Y);
                if (dy <= 3.5f && (dx * dx + dz * dz) <= eatRadiusSq)
                {
                    var evt = TryConsumeSurvivalJellyLocked(room, p, j.Id, nowMs);
                    if (evt is not null)
                    {
                        events.Add(evt);
                    }
                }
            }
        }

        // 5) 최후의 1인 체크
        var alivePlayers = gamePlayers.Where(p => p.Alive).ToList();
        if (gamePlayers.Count >= 2 && alivePlayers.Count <= 1 && room.Phase == "playing")
        {
            var winner = alivePlayers.FirstOrDefault();
            room.Phase = "ended";
            room.PhaseEndsAtMs = nowMs + EndedResetDurationMs;
            room.WinnerId = winner?.Id;
            room.WinnerName = winner?.Nickname;
            matchEnded = true;
            var notice = winner is not null
                ? $"🏆 서바이벌 우승: {winner.Nickname} 님! (최후의 1인 생존!)"
                : "🏁 전원 탈락으로 서바이벌이 종료되었습니다!";
            events.Add(BuildPhaseMessageLocked(room, nowMs, notice));
        }

        return events;
    }

    private JellyServerMessage? TryConsumeSurvivalJellyLocked(JellyRoomState room, JellyPlayerRecord p, string jellyId, long nowMs)
    {
        var s = room.Survival;
        if (s is null || !p.Alive) return null;

        var idx = s.Jellies.FindIndex(j => string.Equals(j.Id, jellyId, StringComparison.Ordinal));
        if (idx < 0) return null;

        var jelly = s.Jellies[idx];
        if (jelly.Falling) return null;

        var tile = s.Tiles.FirstOrDefault(t => t.Id == jelly.TileId);
        if (tile is null || tile.State == "gone") return null;

        s.Jellies.RemoveAt(idx);
        p.Score += 100;
        p.SurvivalJelliesEaten++;

        var leveledUp = false;
        if (p.ScaleLevel < 5 && p.SurvivalJelliesEaten >= SurvivalJelliesPerLevel)
        {
            p.SurvivalJelliesEaten = 0;
            p.ScaleLevel++;
            p.Scale = SurvivalScales[p.ScaleLevel - 1];
            leveledUp = true;
        }

        return new JellyServerMessage
        {
            Type = "survival_jelly_eaten",
            ServerTimeMs = nowMs,
            Room = room.Name,
            PlayerId = p.Id,
            Sender = p.Nickname,
            JellyId = jelly.Id,
            X = jelly.X,
            Y = jelly.Y,
            Z = jelly.Z,
            ScaleLevel = p.ScaleLevel,
            Scale = p.Scale,
            Content = leveledUp ? $"🍪 {p.Nickname} 님이 Lv.{p.ScaleLevel}(으)로 성장했습니다!" : null
        };
    }

    private List<JellyServerMessage> ApplySurvivalFallLocked(JellyRoomState room, JellyPlayerRecord p, long nowMs)
    {
        var events = new List<JellyServerMessage>();
        var s = room.Survival;
        if (s is null || !p.Alive) return events;

        if (p.ScaleLevel <= 1)
        {
            // Lv.1 낙하 -> 즉시 사망(탈락)
            p.Alive = false;
            p.Deaths++;
            events.Add(new JellyServerMessage
            {
                Type = "survival_eliminated",
                ServerTimeMs = nowMs,
                Room = room.Name,
                PlayerId = p.Id,
                Sender = p.Nickname,
                Content = $"💀 {p.Nickname} 님이 Lv.1 상태로 낙하하여 탈락했습니다!"
            });

            var gamePlayers = _players.Values
                .Where(x => x.IsJoined && x.ClientType == "game" && string.Equals(x.Room, room.Name, StringComparison.OrdinalIgnoreCase))
                .ToList();
            var alivePlayers = gamePlayers.Where(x => x.Alive).ToList();
            if (gamePlayers.Count >= 2 && alivePlayers.Count <= 1)
            {
                var winner = alivePlayers.FirstOrDefault();
                room.Phase = "ended";
                room.PhaseEndsAtMs = nowMs + EndedResetDurationMs;
                room.WinnerId = winner?.Id;
                room.WinnerName = winner?.Nickname;
                var notice = winner is not null
                    ? $"🏆 서바이벌 우승: {winner.Nickname} 님! (최후의 1인 생존!)"
                    : "🏁 전원 탈락으로 서바이벌이 종료되었습니다!";
                events.Add(BuildPhaseMessageLocked(room, nowMs, notice));
            }
        }
        else
        {
            // Lv.2 이상 낙하 -> 레벨 1 낮추고 사라지지 않은 발판 위로 소환
            p.ScaleLevel = Math.Max(1, p.ScaleLevel - 1);
            p.Scale = SurvivalScales[p.ScaleLevel - 1];
            p.SurvivalJelliesEaten = 0;

            var safeTiles = s.Tiles.Where(t => t.State == "normal").ToList();
            if (safeTiles.Count == 0)
            {
                safeTiles = s.Tiles.Where(t => t.State != "gone").ToList();
            }
            if (safeTiles.Count == 0)
            {
                safeTiles = s.Tiles;
            }

            var targetTile = safeTiles[_rng.Next(safeTiles.Count)];
            p.X = targetTile.X;
            p.Y = SurvivalMatchState.FloorY + 2.0f;
            p.Z = targetTile.Z;

            events.Add(new JellyServerMessage
            {
                Type = "survival_respawn",
                ServerTimeMs = nowMs,
                Room = room.Name,
                PlayerId = p.Id,
                Sender = p.Nickname,
                X = p.X,
                Y = p.Y,
                Z = p.Z,
                ScaleLevel = p.ScaleLevel,
                Scale = p.Scale,
                Content = $"🛟 {p.Nickname} 님이 Lv.{p.ScaleLevel}(으)로 줄어들며 안전 발판에 복귀했습니다!"
            });
        }

        return events;
    }

    private SurvivalStateDto? BuildSurvivalDtoLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers)
    {
        if (!string.Equals(room.SelectedModeId, "survival", StringComparison.OrdinalIgnoreCase) || room.Survival is null)
        {
            return null;
        }

        var s = room.Survival;
        return new SurvivalStateDto(
            SurvivalMatchState.GridCols,
            SurvivalMatchState.GridRows,
            SurvivalMatchState.TileSize,
            SurvivalMatchState.TileGap,
            SurvivalMatchState.FloorY,
            s.Cycle,
            s.SpeedTier,
            s.SafeIntervalMs,
            s.BlinkDurationMs,
            SurvivalMatchState.GoneDurationMs,
            s.NextWaveAtMs,
            gamePlayers.Count(p => p.Alive),
            s.Tiles.Select(t => new SurvivalTileState(t.Id, t.Col, t.Row, t.X, t.Z, t.State, t.StateChangedAtMs, t.StateEndsAtMs)).ToList(),
            s.Jellies.Select(j => new SurvivalJellyState(j.Id, j.TileId, MathF.Round(j.X, 2), MathF.Round(j.Y, 2), MathF.Round(j.Z, 2), j.R, j.G, j.B, j.Falling, j.FallenAtMs)).ToList()
        );
    }

    // =========================================================================
    // 모드 4 (젤리 색채우기) 서버 권한형 엔진
    // =========================================================================
    private void InitializeColorPaintStateLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers)
    {
        var cp = new ColorPaintMatchState();

        // 각 플레이어에게 고유한 색상 부여 (몸집 크기 Lv.1 고정)
        for (var i = 0; i < gamePlayers.Count; i++)
        {
            var p = gamePlayers[i];
            var col = PaintPlayerPalette[i % PaintPlayerPalette.Length];
            p.AssignedR = col.R;
            p.AssignedG = col.G;
            p.AssignedB = col.B;
            p.R = col.R;
            p.G = col.G;
            p.B = col.B;
            p.ScaleLevel = 1;
            p.Scale = 2f;
            p.PaintCount = 0;
            p.Score = 0;
        }

        // 기존 맵의 평지 곰돌이 위치에 흰색 곰돌이로 스폰 (약 55%는 NavMesh 기반 배회 AI, 나머지는 정지 곰돌이)
        var seq = 0;
        var nowMs = NowMs();
        foreach (var (x, y, z) in _mapJellySpawns)
        {
            var hasAi = (seq % 2 == 0) || (seq % 5 == 1);
            var (tx, tz) = hasAi ? PickNearbyNavTargetLocked(x, y, z, x, z) : (x, z);
            cp.Jellies.Add(new PaintJellyRecord
            {
                Id = $"pj-{++seq}",
                X = x,
                Y = y,
                Z = z,
                HomeX = x,
                HomeZ = z,
                TargetX = tx,
                TargetZ = tz,
                Speed = 3.4f + (float)_rng.NextDouble() * 2.2f,
                Yaw = MathF.Atan2(tx - x, tz - z),
                HasAi = hasAi,
                Walking = hasAi,
                WaitUntilMs = nowMs + _rng.Next(200, 1400),
                OwnerId = null,
                R = 255,
                G = 255,
                B = 255
            });
        }

        room.ColorPaint = cp;
    }

    private List<JellyServerMessage> ProcessColorPaintTickLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers, long nowMs)
    {
        var events = new List<JellyServerMessage>();
        var cp = room.ColorPaint;
        if (cp is null || gamePlayers.Count == 0) return events;

        // 1) 돌아다니는 곰돌이 AI 이동 (Unity NavMesh 삼각형 검사 -> 맵 밖/프랍 충돌 방지 + 경사/높낮이 자동 추종)
        const float dt = 1f / SyncRateHz;
        foreach (var j in cp.Jellies)
        {
            if (!j.HasAi) continue;
            if (nowMs < j.WaitUntilMs)
            {
                j.Walking = false;
                continue;
            }

            var dx = j.TargetX - j.X;
            var dz = j.TargetZ - j.Z;
            var distSq = dx * dx + dz * dz;
            if (distSq < 0.75f * 0.75f)
            {
                // 목표 도착 -> 잠시 멈춘 뒤 NavMesh 위의 새 목표 선택
                j.Walking = false;
                j.WaitUntilMs = nowMs + _rng.Next(600, 1800);
                var (ntx, ntz) = PickNearbyNavTargetLocked(j.X, j.Y, j.Z, j.HomeX, j.HomeZ);
                j.TargetX = ntx;
                j.TargetZ = ntz;
                continue;
            }

            var dist = MathF.Sqrt(distSq);
            var step = MathF.Min(dist, j.Speed * dt);
            var nx = j.X + (dx / dist) * step;
            var nz = j.Z + (dz / dist) * step;

            // 앞쪽 약간 여유 거리까지 NavMesh 위에 있는지 검사해 프랍/벽/맵 경계에 닿기 전에 방향 전환
            var probeX = j.X + (dx / dist) * (step + 0.7f);
            var probeZ = j.Z + (dz / dist) * (step + 0.7f);
            if (_navTris.Count == 0)
            {
                j.X = nx;
                j.Z = nz;
                j.Yaw = MathF.Atan2(dx, dz);
                j.Walking = true;
            }
            else if (TrySampleNavMesh(nx, nz, j.Y, maxStepY: 1.6f, out var nextY)
                     && TrySampleNavMesh(probeX, probeZ, nextY, maxStepY: 1.8f, out _))
            {
                j.X = nx;
                j.Y = nextY;
                j.Z = nz;
                j.Yaw = MathF.Atan2(dx, dz);
                j.Walking = true;
            }
            else
            {
                // 프랍/벽/맵 경계 감지 -> 즉시 NavMesh 위의 새 방향으로 전환
                j.Walking = false;
                j.WaitUntilMs = nowMs + _rng.Next(150, 450);
                var (ntx, ntz) = PickNearbyNavTargetLocked(j.X, j.Y, j.Z, j.HomeX, j.HomeZ);
                j.TargetX = ntx;
                j.TargetZ = ntz;
            }
        }

        // 2) 플레이어 터치 시 고유 색상으로 염색
        var changed = false;
        const float touchRadiusSq = 3.3f * 3.3f;

        foreach (var p in gamePlayers)
        {
            if (!p.AssignedR.HasValue || !p.AssignedG.HasValue || !p.AssignedB.HasValue) continue;
            var pr = p.AssignedR.Value;
            var pg = p.AssignedG.Value;
            var pb = p.AssignedB.Value;

            foreach (var j in cp.Jellies)
            {
                if (string.Equals(j.OwnerId, p.Id, StringComparison.Ordinal)) continue;

                var dx = p.X - j.X;
                var dz = p.Z - j.Z;
                var dy = MathF.Abs(p.Y - j.Y);
                if (dy <= 4.5f && (dx * dx + dz * dz) <= touchRadiusSq)
                {
                    j.OwnerId = p.Id;
                    j.R = pr;
                    j.G = pg;
                    j.B = pb;
                    changed = true;

                    events.Add(new JellyServerMessage
                    {
                        Type = "jelly_painted",
                        ServerTimeMs = nowMs,
                        Room = room.Name,
                        PlayerId = p.Id,
                        Sender = p.Nickname,
                        JellyId = j.Id,
                        X = MathF.Round(j.X, 2),
                        Y = MathF.Round(j.Y, 2),
                        Z = MathF.Round(j.Z, 2),
                        R = pr,
                        G = pg,
                        B = pb
                    });
                }
            }
        }

        if (changed)
        {
            var counts = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var j in cp.Jellies)
            {
                if (!string.IsNullOrEmpty(j.OwnerId))
                {
                    counts[j.OwnerId] = counts.TryGetValue(j.OwnerId, out var c) ? c + 1 : 1;
                }
            }

            foreach (var p in gamePlayers)
            {
                p.PaintCount = counts.TryGetValue(p.Id, out var c) ? c : 0;
                p.Score = p.PaintCount * 100;
            }
        }

        return events;
    }

    private ColorPaintStateDto? BuildColorPaintDtoLocked(JellyRoomState room, List<JellyPlayerRecord> gamePlayers)
    {
        if (!string.Equals(room.SelectedModeId, "color_paint", StringComparison.OrdinalIgnoreCase) || room.ColorPaint is null)
        {
            return null;
        }

        var cp = room.ColorPaint;
        var scores = gamePlayers
            .Select(p => new PaintColorScore(
                p.Id,
                p.Nickname,
                p.AssignedR ?? p.R,
                p.AssignedG ?? p.G,
                p.AssignedB ?? p.B,
                p.PaintCount))
            .OrderByDescending(s => s.Count)
            .ThenBy(s => s.PlayerName, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new ColorPaintStateDto(
            cp.Jellies.Count,
            cp.Jellies.Select(j => new PaintJellyState(
                j.Id,
                MathF.Round(j.X, 2),
                MathF.Round(j.Y, 2),
                MathF.Round(j.Z, 2),
                j.OwnerId,
                j.R,
                j.G,
                j.B,
                MathF.Round(j.Yaw, 2),
                j.Walking)).ToList(),
            scores);
    }

    private Dictionary<string, int> BuildVoteCountsLocked(JellyRoomState room)
    {
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var mode in GameModes)
        {
            counts[mode.Id] = 0;
        }
        foreach (var voted in room.Votes.Values)
        {
            if (counts.ContainsKey(voted))
            {
                counts[voted]++;
            }
        }
        return counts;
    }

    private JellyRoomState CreateRoomStateLocked(string roomName, string label, bool isDefault, int waitSeconds)
    {
        return new JellyRoomState
        {
            Name = roomName,
            Label = label,
            IsDefault = isDefault,
            WaitSeconds = waitSeconds,
            TargetColor = TargetColors[_rng.Next(TargetColors.Length)],
            TargetScaleLevel = _rng.NextDouble() < 0.5 ? 4 : 5,
            ClearedCount = 0,
            Phase = "waiting"
        };
    }

    private List<JellyPlayerState> BuildRoomSnapshotLocked(string roomName)
    {
        _rooms.TryGetValue(roomName, out var r);
        var modeId = r?.SelectedModeId;
        var isEatBattle = string.Equals(modeId, "eat_battle", StringComparison.OrdinalIgnoreCase);
        var isSurvival = string.Equals(modeId, "survival", StringComparison.OrdinalIgnoreCase);
        var isColorPaint = string.Equals(modeId, "color_paint", StringComparison.OrdinalIgnoreCase);

        var query = _players.Values
            .Where(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, roomName, StringComparison.OrdinalIgnoreCase));

        var ordered = isEatBattle
            ? query.OrderByDescending(p => p.Kills).ThenByDescending(p => p.ScaleLevel).ThenByDescending(p => p.Score)
            : isSurvival
                ? query.OrderByDescending(p => p.Alive).ThenByDescending(p => p.ScaleLevel).ThenByDescending(p => p.Score)
                : isColorPaint
                    ? query.OrderByDescending(p => p.PaintCount).ThenBy(p => p.Nickname, StringComparer.OrdinalIgnoreCase)
                    : query.OrderByDescending(p => p.Cleared).ThenBy(p => p.ClearRank == 0 ? int.MaxValue : p.ClearRank).ThenByDescending(p => p.ScaleLevel).ThenByDescending(p => p.Score);

        return ordered
            .Select(p => new JellyPlayerState(
                p.Id,
                p.Nickname,
                MathF.Round(p.X, 2),
                MathF.Round(p.Y, 2),
                MathF.Round(p.Z, 2),
                MathF.Round(p.Yaw, 3),
                MathF.Round(p.Scale, 2),
                p.ScaleLevel,
                p.R,
                p.G,
                p.B,
                p.Anim,
                p.Score,
                p.Cleared,
                p.ClearRank,
                p.Kills,
                p.Deaths,
                p.EatenUntilMs,
                p.ShieldUntilMs,
                p.VotedModeId,
                p.IsReady,
                p.Alive,
                p.SurvivalJelliesEaten,
                p.PaintCount,
                p.AssignedR,
                p.AssignedG,
                p.AssignedB))
            .ToList();
    }

    private List<UserInfo> BuildRoomUserListLocked(string roomName)
    {
        return _players.Values
            .Where(p => p.IsJoined && string.Equals(p.Room, roomName, StringComparison.OrdinalIgnoreCase))
            .OrderBy(p => p.ClientType == "game" ? 0 : 1)
            .ThenBy(p => p.Nickname, StringComparer.OrdinalIgnoreCase)
            .Select(p => new UserInfo(p.Id, p.ClientType == "game" ? $"🎮 {p.Nickname}" : $"💬 {p.Nickname}"))
            .ToList();
    }

    private List<RoomInfo> BuildChatRoomListLocked()
    {
        return _rooms.Values
            .OrderByDescending(r => r.IsDefault)
            .ThenBy(r => r.Name, StringComparer.OrdinalIgnoreCase)
            .Select(r => new RoomInfo(
                r.Name,
                _players.Values.Count(p => p.IsJoined && string.Equals(p.Room, r.Name, StringComparison.OrdinalIgnoreCase))))
            .ToList();
    }

    private JellyServerStageInfo BuildSingleStageInfoLocked(JellyRoomState r)
    {
        var gameCount = _players.Values.Count(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, r.Name, StringComparison.OrdinalIgnoreCase));
        var chatCount = _players.Values.Count(p => p.IsJoined && p.ClientType == "chat" && string.Equals(p.Room, r.Name, StringComparison.OrdinalIgnoreCase));
        var mode = FindMode(r.SelectedModeId);
        return new JellyServerStageInfo(
            r.Name,
            r.Label,
            gameCount,
            chatCount,
            gameCount + chatCount,
            r.TargetColor,
            r.TargetScaleLevel,
            r.ClearedCount,
            r.IsDefault,
            r.Phase,
            r.Phase == "waiting",
            r.PhaseEndsAtMs,
            r.SelectedModeId,
            mode?.ShortName,
            r.MatchStartedAtMs,
            r.MatchEndsAtMs,
            r.ReadyPlayers.Count,
            RequiredMajority(gameCount));
    }

    private List<JellyServerStageInfo> BuildServerStageListLocked()
    {
        return _rooms.Values
            .OrderByDescending(r => r.IsDefault)
            .ThenBy(r => r.Name, StringComparer.OrdinalIgnoreCase)
            .Select(BuildSingleStageInfoLocked)
            .ToList();
    }

    private List<JellyClientConnection> GetRoomConnectionsLocked(string roomName, string? excludeId = null, bool gameOnly = false)
    {
        return _players.Values
            .Where(p => p.IsJoined
                        && (!gameOnly || p.ClientType == "game")
                        && string.Equals(p.Room, roomName, StringComparison.OrdinalIgnoreCase)
                        && (excludeId is null || p.Id != excludeId))
            .Select(p => p.Connection)
            .ToList();
    }

    private List<JellyClientConnection> GetAllJoinedConnectionsLocked()
    {
        return _players.Values
            .Where(p => p.IsJoined)
            .Select(p => p.Connection)
            .ToList();
    }

    private static byte[] Serialize(JellyServerMessage message)
    {
        var json = JsonSerializer.Serialize(message, SerializerOptions);
        return Encoding.UTF8.GetBytes(json);
    }

    private static string NormalizeClientType(string? raw, string fallback)
    {
        var cleaned = (raw ?? string.Empty).Trim().ToLowerInvariant();
        if (cleaned == "chat") return "chat";
        if (cleaned == "game") return "game";
        return fallback == "chat" ? "chat" : "game";
    }

    private static string SanitizeNickname(string? raw, string clientId)
    {
        var cleaned = (raw ?? string.Empty).Replace("\r", "").Replace("\n", "").Trim();
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return $"젤리곰-{clientId[..4]}";
        }
        return cleaned.Length > 14 ? cleaned[..14] : cleaned;
    }

    private static string NormalizeRoom(string? raw)
    {
        var cleaned = (raw ?? string.Empty).Replace("\r", "").Replace("\n", "").Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return DefaultServerId;
        }

        var sb = new StringBuilder(Math.Min(24, cleaned.Length));
        foreach (var ch in cleaned)
        {
            if (sb.Length >= 24) break;
            if (char.IsLetterOrDigit(ch) || ch is '-' or '_')
            {
                sb.Append(ch);
            }
            else if (char.IsWhiteSpace(ch))
            {
                sb.Append('-');
            }
        }
        var normalized = sb.ToString().Trim('-');
        return normalized.Length > 0 ? normalized : DefaultServerId;
    }
}
