using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Unicode;
using WebsocketServer.Models;

namespace WebsocketServer.Services;

public sealed class GameClientConnection
{
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    public string Id { get; } = Guid.NewGuid().ToString("N")[..10];
    public WebSocket Socket { get; }

    public GameClientConnection(WebSocket socket)
    {
        Socket = socket;
    }

    /// <summary>
    /// dropIfBusy가 true이면 이전 프레임 전송 중일 때 현재 프레임 스냅샷을 건너뛰어 지연을 방지합니다.
    /// </summary>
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

internal sealed class PlayerEntity
{
    public required string Id { get; init; }
    public required GameClientConnection Connection { get; init; }
    public string Nickname { get; set; } = string.Empty;
    public string Color { get; set; } = "#5b7cfa";
    public float X { get; set; }
    public float Y { get; set; }
    public float Mass { get; set; } = 25f;
    public float InputDx { get; set; }
    public float InputDy { get; set; }
    public bool IsJoined { get; set; }
    public bool IsAlive { get; set; }
    public int Kills { get; set; }
    public DateTimeOffset ProtectedUntilUtc { get; set; }

    public float Radius => MathF.Sqrt(Mass) * 4.4f;
    public bool IsShielded(DateTimeOffset now) => now < ProtectedUntilUtc;
}

internal sealed class SquareEntity
{
    public int Id { get; init; }
    public float X { get; set; }
    public float Y { get; set; }
    public float Vx { get; set; }
    public float Vy { get; set; }
    public float Size { get; set; }
    public float MassValue { get; set; }
    public float Angle { get; set; }
    public float AngularSpeed { get; set; }
    public float WanderTimer { get; set; }
    public string Color { get; set; } = "#34d399";
}

/// <summary>
/// 30Hz 서버 권한형 실시간 게임 엔진입니다.
/// 플레이어(원) 이동, 랜덤으로 배회하는 네모 먹이, 크기 성장 및 플레이어 간 먹기 판정을 처리합니다.
/// </summary>
public sealed class GameEngineService : BackgroundService
{
    public const float WorldWidth = 2400f;
    public const float WorldHeight = 2400f;

    private const int TickRateHz = 30;
    private const int SquareCount = 120;
    private const float InitialMass = 25f;
    private const float MaxMass = 2500f;
    private const float BaseSpeed = 290f;
    private const float MinSpeed = 115f;
    private const float EatMassRatio = 1.15f;
    private const float SpawnShieldSeconds = 2.5f;

    private static readonly string[] PlayerPalette =
    {
        "#5b7cfa", "#34d399", "#f472b6", "#fbbf24", "#38bdf8",
        "#a78bfa", "#fb7185", "#2dd4bf", "#fb923c", "#4ade80"
    };

    private static readonly string[] SquarePalette =
    {
        "#fde047", "#67e8f9", "#f9a8d4", "#86efac", "#fdba74", "#c4b5fd", "#fca5a5"
    };

    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All)
    };

    private readonly object _worldLock = new();
    private readonly ConcurrentDictionary<string, GameClientConnection> _connections = new();
    private readonly Dictionary<string, PlayerEntity> _players = new();
    private readonly List<SquareEntity> _squares = new(SquareCount);
    private readonly Random _rng = new();
    private readonly ILogger<GameEngineService> _logger;
    private int _nextSquareId = 1;

    public GameEngineService(ILogger<GameEngineService> logger)
    {
        _logger = logger;
        InitializeSquares();
    }

    public int ConnectedPlayerCount => _connections.Count;

    public int AlivePlayerCount
    {
        get
        {
            lock (_worldLock)
            {
                return _players.Values.Count(p => p.IsJoined && p.IsAlive);
            }
        }
    }

    private void InitializeSquares()
    {
        lock (_worldLock)
        {
            _squares.Clear();
            for (var i = 0; i < SquareCount; i++)
            {
                _squares.Add(CreateRandomSquare());
            }
        }
    }

    private SquareEntity CreateRandomSquare()
    {
        var size = 11f + (float)_rng.NextDouble() * 6f; // 11 ~ 17px
        var massValue = 2.5f + ((size - 11f) / 6f) * 3.0f; // 2.5 ~ 5.5
        var angle = (float)(_rng.NextDouble() * Math.PI * 2);
        var speed = 35f + (float)_rng.NextDouble() * 60f;

        return new SquareEntity
        {
            Id = _nextSquareId++,
            X = 60f + (float)_rng.NextDouble() * (WorldWidth - 120f),
            Y = 60f + (float)_rng.NextDouble() * (WorldHeight - 120f),
            Vx = MathF.Cos(angle) * speed,
            Vy = MathF.Sin(angle) * speed,
            Size = size,
            MassValue = massValue,
            Angle = (float)(_rng.NextDouble() * Math.PI * 2),
            AngularSpeed = ((float)_rng.NextDouble() * 2f - 1f) * 2.4f,
            WanderTimer = 1.2f + (float)_rng.NextDouble() * 2.8f,
            Color = SquarePalette[_rng.Next(SquarePalette.Length)]
        };
    }

    public GameClientConnection AddConnection(WebSocket socket)
    {
        var client = new GameClientConnection(socket);
        _connections[client.Id] = client;

        lock (_worldLock)
        {
            _players[client.Id] = new PlayerEntity
            {
                Id = client.Id,
                Connection = client,
                Color = PlayerPalette[_rng.Next(PlayerPalette.Length)]
            };
        }

        _logger.LogInformation("Game client connected: {ClientId} (Total: {Count})", client.Id, _connections.Count);
        return client;
    }

    public async Task RemoveConnectionAsync(string clientId)
    {
        _connections.TryRemove(clientId, out _);

        string? leftNickname = null;
        lock (_worldLock)
        {
            if (_players.Remove(clientId, out var player) && player.IsJoined)
            {
                leftNickname = player.Nickname;
            }
        }

        _logger.LogInformation("Game client disconnected: {ClientId} (Total: {Count})", clientId, _connections.Count);

        if (!string.IsNullOrEmpty(leftNickname))
        {
            await BroadcastAsync(new GameServerMessage
            {
                Type = "system",
                Content = $"{leftNickname} 님이 게임에서 나갔습니다."
            });
        }
    }

    public async Task JoinOrRespawnAsync(GameClientConnection client, string? rawNickname, string? requestedColor, CancellationToken cancellationToken)
    {
        string nickname;
        string color;
        bool isRespawn;

        lock (_worldLock)
        {
            if (!_players.TryGetValue(client.Id, out var player))
            {
                return;
            }

            isRespawn = player.IsJoined;

            var cleaned = SanitizeNickname(rawNickname);
            if (!string.IsNullOrWhiteSpace(cleaned))
            {
                player.Nickname = cleaned;
            }
            else if (string.IsNullOrWhiteSpace(player.Nickname))
            {
                player.Nickname = $"Player-{client.Id[..4]}";
            }

            if (IsValidHexColor(requestedColor))
            {
                player.Color = requestedColor!;
            }

            SpawnPlayerLocked(player);
            nickname = player.Nickname;
            color = player.Color;
        }

        await SendToClientAsync(client, new GameServerMessage
        {
            Type = "welcome",
            PlayerId = client.Id,
            Sender = nickname,
            Color = color,
            WorldWidth = WorldWidth,
            WorldHeight = WorldHeight
        }, cancellationToken);

        await BroadcastAsync(new GameServerMessage
        {
            Type = "system",
            Content = isRespawn ? $"{nickname} 님이 다시 참가했습니다." : $"{nickname} 님이 아레나에 입장했습니다."
        }, cancellationToken);
    }

    public void UpdateInput(string clientId, float dx, float dy)
    {
        if (float.IsNaN(dx) || float.IsInfinity(dx) || float.IsNaN(dy) || float.IsInfinity(dy))
        {
            return;
        }

        var magSq = dx * dx + dy * dy;
        if (magSq > 1f)
        {
            var mag = MathF.Sqrt(magSq);
            dx /= mag;
            dy /= mag;
        }

        lock (_worldLock)
        {
            if (_players.TryGetValue(clientId, out var player) && player.IsAlive)
            {
                player.InputDx = dx;
                player.InputDy = dy;
            }
        }
    }

    public async Task BroadcastChatAsync(string clientId, string? rawContent, CancellationToken cancellationToken)
    {
        var content = rawContent?.Trim();
        if (string.IsNullOrWhiteSpace(content))
        {
            return;
        }

        if (content.Length > 300)
        {
            content = content[..300];
        }

        string? sender = null;
        string? color = null;
        lock (_worldLock)
        {
            if (_players.TryGetValue(clientId, out var player) && player.IsJoined)
            {
                sender = player.Nickname;
                color = player.Color;
            }
        }

        if (sender is null)
        {
            return;
        }

        await BroadcastAsync(new GameServerMessage
        {
            Type = "chat",
            PlayerId = clientId,
            Sender = sender,
            Color = color,
            Content = content
        }, cancellationToken);
    }

    public Task SendPongAsync(GameClientConnection client, CancellationToken cancellationToken)
    {
        return SendToClientAsync(client, new GameServerMessage { Type = "pong" }, cancellationToken);
    }

    private void SpawnPlayerLocked(PlayerEntity player)
    {
        var bestX = WorldWidth / 2f;
        var bestY = WorldHeight / 2f;
        var bestMinDistSq = -1f;

        const float margin = 120f;
        var aliveOthers = _players.Values.Where(p => p.Id != player.Id && p.IsJoined && p.IsAlive).ToList();

        for (var attempt = 0; attempt < 15; attempt++)
        {
            var cx = margin + (float)_rng.NextDouble() * (WorldWidth - margin * 2f);
            var cy = margin + (float)_rng.NextDouble() * (WorldHeight - margin * 2f);

            if (aliveOthers.Count == 0)
            {
                bestX = cx;
                bestY = cy;
                break;
            }

            var minDistSq = float.MaxValue;
            foreach (var other in aliveOthers)
            {
                var dx = cx - other.X;
                var dy = cy - other.Y;
                var dSq = dx * dx + dy * dy;
                if (dSq < minDistSq)
                {
                    minDistSq = dSq;
                }
            }

            if (minDistSq > bestMinDistSq)
            {
                bestMinDistSq = minDistSq;
                bestX = cx;
                bestY = cy;
            }
        }

        player.X = bestX;
        player.Y = bestY;
        player.Mass = InitialMass;
        player.InputDx = 0f;
        player.InputDy = 0f;
        player.Kills = 0;
        player.IsJoined = true;
        player.IsAlive = true;
        player.ProtectedUntilUtc = DateTimeOffset.UtcNow.AddSeconds(SpawnShieldSeconds);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(1000.0 / TickRateHz));
        var lastTick = DateTimeOffset.UtcNow;

        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            var now = DateTimeOffset.UtcNow;
            var dt = (float)(now - lastTick).TotalSeconds;
            lastTick = now;

            if (dt <= 0f)
            {
                continue;
            }

            dt = Math.Min(dt, 0.1f);

            GameServerMessage? stateSnapshot;
            List<(GameClientConnection Victim, GameServerMessage Msg)> eliminations;
            List<GameServerMessage> feedEvents;

            lock (_worldLock)
            {
                if (_connections.IsEmpty)
                {
                    // 연결된 클라이언트가 없어도 네모들은 가볍게 계속 배회시킴
                    UpdateSquaresLocked(dt);
                    continue;
                }

                UpdateSquaresLocked(dt);
                UpdatePlayersLocked(dt);
                ResolveSquareEatingLocked();
                (eliminations, feedEvents) = ResolvePlayerEatingLocked(now);
                stateSnapshot = BuildStateSnapshotLocked(now);
            }

            // 네트워크 전송은 락 바깥에서 병렬 처리
            foreach (var (victim, msg) in eliminations)
            {
                await SendToClientAsync(victim, msg, stoppingToken);
            }

            foreach (var feed in feedEvents)
            {
                await BroadcastAsync(feed, stoppingToken);
            }

            if (stateSnapshot is not null)
            {
                BroadcastStateNonBlocking(stateSnapshot, stoppingToken);
            }
        }
    }

    private void UpdateSquaresLocked(float dt)
    {
        for (var i = 0; i < _squares.Count; i++)
        {
            var sq = _squares[i];
            sq.WanderTimer -= dt;
            if (sq.WanderTimer <= 0f)
            {
                var angle = (float)(_rng.NextDouble() * Math.PI * 2);
                var speed = 35f + (float)_rng.NextDouble() * 65f;
                sq.Vx = MathF.Cos(angle) * speed;
                sq.Vy = MathF.Sin(angle) * speed;
                sq.WanderTimer = 1.4f + (float)_rng.NextDouble() * 3.0f;
            }

            sq.X += sq.Vx * dt;
            sq.Y += sq.Vy * dt;
            sq.Angle += sq.AngularSpeed * dt;

            var pad = sq.Size;
            if (sq.X < pad)
            {
                sq.X = pad;
                sq.Vx = MathF.Abs(sq.Vx);
            }
            else if (sq.X > WorldWidth - pad)
            {
                sq.X = WorldWidth - pad;
                sq.Vx = -MathF.Abs(sq.Vx);
            }

            if (sq.Y < pad)
            {
                sq.Y = pad;
                sq.Vy = MathF.Abs(sq.Vy);
            }
            else if (sq.Y > WorldHeight - pad)
            {
                sq.Y = WorldHeight - pad;
                sq.Vy = -MathF.Abs(sq.Vy);
            }
        }
    }

    private void UpdatePlayersLocked(float dt)
    {
        foreach (var player in _players.Values)
        {
            if (!player.IsJoined || !player.IsAlive)
            {
                continue;
            }

            var speed = Math.Clamp(BaseSpeed / MathF.Pow(player.Mass / InitialMass, 0.22f), MinSpeed, BaseSpeed);
            player.X += player.InputDx * speed * dt;
            player.Y += player.InputDy * speed * dt;

            var r = player.Radius;
            player.X = Math.Clamp(player.X, r, WorldWidth - r);
            player.Y = Math.Clamp(player.Y, r, WorldHeight - r);
        }
    }

    private void ResolveSquareEatingLocked()
    {
        var alivePlayers = _players.Values.Where(p => p.IsJoined && p.IsAlive).ToList();
        if (alivePlayers.Count == 0)
        {
            return;
        }

        for (var i = 0; i < _squares.Count; i++)
        {
            var sq = _squares[i];
            PlayerEntity? eater = null;

            for (var j = 0; j < alivePlayers.Count; j++)
            {
                var p = alivePlayers[j];
                var eatDist = p.Radius + sq.Size * 0.45f;
                var dx = p.X - sq.X;
                var dy = p.Y - sq.Y;
                if (dx * dx + dy * dy <= eatDist * eatDist)
                {
                    eater = p;
                    break;
                }
            }

            if (eater is not null)
            {
                eater.Mass = Math.Min(MaxMass, eater.Mass + sq.MassValue);
                _squares[i] = CreateRandomSquare();
            }
        }
    }

    private (List<(GameClientConnection, GameServerMessage)>, List<GameServerMessage>) ResolvePlayerEatingLocked(DateTimeOffset now)
    {
        var eliminations = new List<(GameClientConnection, GameServerMessage)>();
        var feedEvents = new List<GameServerMessage>();

        var alivePlayers = _players.Values
            .Where(p => p.IsJoined && p.IsAlive)
            .OrderByDescending(p => p.Mass)
            .ToList();

        for (var i = 0; i < alivePlayers.Count; i++)
        {
            var attacker = alivePlayers[i];
            if (!attacker.IsAlive)
            {
                continue;
            }

            for (var j = i + 1; j < alivePlayers.Count; j++)
            {
                var victim = alivePlayers[j];
                if (!victim.IsAlive || victim.IsShielded(now))
                {
                    continue;
                }

                // 더 큰 플레이어만 작은 플레이어를 먹을 수 있음 (질량 15% 이상 우위)
                if (attacker.Mass < victim.Mass * EatMassRatio)
                {
                    continue;
                }

                var attackerR = attacker.Radius;
                var victimR = victim.Radius;
                var engulfDist = MathF.Max(8f, attackerR - victimR * 0.30f);

                var dx = attacker.X - victim.X;
                var dy = attacker.Y - victim.Y;

                if (dx * dx + dy * dy <= engulfDist * engulfDist)
                {
                    var victimMassInt = (int)MathF.Round(victim.Mass);
                    var victimKills = victim.Kills;

                    attacker.Mass = Math.Min(MaxMass, attacker.Mass + victim.Mass * 0.75f);
                    attacker.Kills++;
                    victim.IsAlive = false;

                    eliminations.Add((victim.Connection, new GameServerMessage
                    {
                        Type = "eliminated",
                        Killer = attacker.Nickname,
                        FinalMass = victimMassInt,
                        Kills = victimKills
                    }));

                    feedEvents.Add(new GameServerMessage
                    {
                        Type = "kill_feed",
                        Content = $"{attacker.Nickname} 님이 {victim.Nickname} 님을 먹었습니다! (+{(int)MathF.Round(victim.Mass * 0.75f)})"
                    });
                }
            }
        }

        return (eliminations, feedEvents);
    }

    private GameServerMessage BuildStateSnapshotLocked(DateTimeOffset now)
    {
        var alivePlayers = _players.Values
            .Where(p => p.IsJoined && p.IsAlive)
            .OrderByDescending(p => p.Mass)
            .ToList();

        var playerSnapshots = alivePlayers
            .Select(p => new PlayerSnapshot(
                p.Id,
                p.Nickname,
                MathF.Round(p.X, 1),
                MathF.Round(p.Y, 1),
                MathF.Round(p.Radius, 1),
                (int)MathF.Round(p.Mass),
                p.Color,
                p.Kills,
                p.IsShielded(now)))
            .ToList();

        var leaderboard = alivePlayers
            .Take(8)
            .Select(p => new LeaderboardEntry(p.Id, p.Nickname, (int)MathF.Round(p.Mass), p.Kills, p.Color))
            .ToList();

        var squareSnapshots = _squares
            .Select(s => new SquareSnapshot(
                s.Id,
                MathF.Round(s.X, 1),
                MathF.Round(s.Y, 1),
                MathF.Round(s.Size, 1),
                MathF.Round(s.Angle, 2),
                s.Color))
            .ToList();

        return new GameServerMessage
        {
            Type = "state",
            Players = playerSnapshots,
            Squares = squareSnapshots,
            Leaderboard = leaderboard
        };
    }

    private Task SendToClientAsync(GameClientConnection client, GameServerMessage message, CancellationToken cancellationToken = default)
    {
        var bytes = SerializeMessage(message);
        return client.SendAsync(bytes, dropIfBusy: false, cancellationToken);
    }

    private Task BroadcastAsync(GameServerMessage message, CancellationToken cancellationToken = default)
    {
        var bytes = SerializeMessage(message);
        var tasks = _connections.Values.Select(c => c.SendAsync(bytes, dropIfBusy: false, cancellationToken));
        return Task.WhenAll(tasks);
    }

    private void BroadcastStateNonBlocking(GameServerMessage stateMessage, CancellationToken cancellationToken = default)
    {
        var bytes = SerializeMessage(stateMessage);
        foreach (var client in _connections.Values)
        {
            _ = client.SendAsync(bytes, dropIfBusy: true, cancellationToken);
        }
    }

    private static byte[] SerializeMessage(GameServerMessage message)
    {
        var json = JsonSerializer.Serialize(message, SerializerOptions);
        return Encoding.UTF8.GetBytes(json);
    }

    private static string SanitizeNickname(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var cleaned = raw.Replace("\r", "").Replace("\n", "").Trim();
        return cleaned.Length > 16 ? cleaned[..16] : cleaned;
    }

    private static bool IsValidHexColor(string? color)
    {
        if (string.IsNullOrWhiteSpace(color) || color.Length != 7 || color[0] != '#')
        {
            return false;
        }

        for (var i = 1; i < 7; i++)
        {
            if (!Uri.IsHexDigit(color[i]))
            {
                return false;
            }
        }

        return true;
    }
}
