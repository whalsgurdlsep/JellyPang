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
    public HashSet<string> ReadyPlayers { get; } = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, string> Votes { get; } = new(StringComparer.OrdinalIgnoreCase); // playerId -> modeId
    public List<RouletteTicket> RouletteTickets { get; set; } = new();
    public int? WinningTicketIndex { get; set; }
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
    private const int EndedResetDurationMs = 5000;
    private const int EatRespawnDurationMs = 3000;
    private const int RespawnShieldDurationMs = 3500;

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

    public JellyMultiplayerService(ILogger<JellyMultiplayerService> logger)
    {
        _logger = logger;
        lock (_lock)
        {
            foreach (var (id, label) in DefaultServers)
            {
                _rooms[id] = CreateRoomStateLocked(id, label, isDefault: true, waitSeconds: DefaultWaitSeconds);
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

            p.X = Math.Clamp(payload.X, -500f, 500f);
            p.Y = Math.Clamp(payload.Y, -120f, 200f);
            p.Z = Math.Clamp(payload.Z, -500f, 500f);
            p.Yaw = payload.Yaw;
            p.Scale = Math.Clamp(payload.Scale, 1f, 30f);
            p.ScaleLevel = Math.Clamp(payload.ScaleLevel, 1, 5);
            p.R = Math.Clamp(payload.R, 0, 255);
            p.G = Math.Clamp(payload.G, 0, 255);
            p.B = Math.Clamp(payload.B, 0, 255);
            p.Anim = payload.Anim is "idle" or "move" or "jump" or "fail" ? payload.Anim : "idle";
            p.Score = Math.Max(p.Kills * 500, Math.Max(0, payload.Score));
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

                        if (room.MatchEndsAtMs.HasValue && nowMs >= room.MatchEndsAtMs.Value)
                        {
                            room.Phase = "ended";
                            room.PhaseEndsAtMs = nowMs + EndedResetDurationMs;
                            roomListDirty = true;
                            var winner = BuildRoomSnapshotLocked(room.Name).FirstOrDefault();
                            var endNotice = winner is not null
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

                    // 2) 20Hz 플레이어 상태 스냅샷 전송 (서버 시간·현재 단계·준비 현황 포함)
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
        room.Phase = "playing";
        room.MatchStartedAtMs = nowMs;
        room.MatchEndsAtMs = nowMs + MatchDurationMs;
        room.PhaseEndsAtMs = room.MatchEndsAtMs;
        room.ClearedCount = 0;

        foreach (var p in gamePlayers)
        {
            p.Cleared = false;
            p.ClearRank = 0;
            p.Kills = 0;
            p.Deaths = 0;
            p.EatenUntilMs = 0;
            p.ShieldUntilMs = string.Equals(room.SelectedModeId, "eat_battle", StringComparison.OrdinalIgnoreCase)
                ? nowMs + 3000L
                : 0;
        }
    }

    private void ResetRoomToWaitingLocked(JellyRoomState room)
    {
        room.Phase = "waiting";
        room.PhaseEndsAtMs = null;
        room.MatchStartedAtMs = null;
        room.MatchEndsAtMs = null;
        room.SelectedModeId = null;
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
        var gameCount = CountGamePlayersLocked(room.Name);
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
            Content = content
        };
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
        var isEatBattle = _rooms.TryGetValue(roomName, out var r) &&
                          string.Equals(r.SelectedModeId, "eat_battle", StringComparison.OrdinalIgnoreCase);

        var query = _players.Values
            .Where(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, roomName, StringComparison.OrdinalIgnoreCase));

        var ordered = isEatBattle
            ? query.OrderByDescending(p => p.Kills).ThenByDescending(p => p.ScaleLevel).ThenByDescending(p => p.Score)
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
                p.IsReady))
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
