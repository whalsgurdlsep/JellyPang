using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Text.Unicode;
using WebsocketServer.Models;

namespace WebsocketServer.Services;

/// <summary>
/// 게임 로직을 전혀 알지 않는 범용 방(Room) 기반 WebSocket 에코/릴레이 서버 서비스입니다.
/// - 방 입장/퇴장 및 목록 관리
/// - 방장(Host) 자동 선출 및 이탈 시 자동 승계(Host Migration)
/// - 임의 JSON 페이로드 릴레이 (target: "others" | "all" | "host" | 특정 clientId)
/// - 호스트 전용 불투명 방 메타데이터/잠금 설정 (room_meta)
/// - 통합 채팅 릴레이 및 ping/pong 시계 동기화
/// </summary>
public sealed class RelayServerService
{
    public static readonly IReadOnlyList<(string Id, string Label)> DefaultRooms = new[]
    {
        ("server-1", "1서버 · 초원 무대"),
        ("server-2", "2서버 · 디저트 무대"),
        ("server-3", "3서버 · 별빛 무대")
    };

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly object _lock = new();
    private readonly ConcurrentDictionary<string, RelayClientConnection> _connections = new();
    private readonly Dictionary<string, RelayPeerState> _peers = new();
    private readonly Dictionary<string, RelayRoomState> _rooms = new(StringComparer.OrdinalIgnoreCase);
    private readonly ILogger<RelayServerService> _logger;
    private readonly QaEventLogService _qaLog;
    private long _joinSequence;

    public RelayServerService(ILogger<RelayServerService> logger, QaEventLogService qaLog)
    {
        _logger = logger;
        _qaLog = qaLog;
        foreach (var (id, label) in DefaultRooms)
        {
            _rooms[id] = new RelayRoomState
            {
                Id = id,
                Label = label,
                IsDefault = true
            };
        }
    }

    public static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public int ConnectedCount => _connections.Count;

    public int GameClientCount
    {
        get
        {
            lock (_lock)
            {
                return _peers.Values.Count(p => p.IsJoined && p.ClientType == "game");
            }
        }
    }

    public int ChatClientCount
    {
        get
        {
            lock (_lock)
            {
                return _peers.Values.Count(p => p.IsJoined && p.ClientType == "chat");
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

    public RelayClientConnection AddConnection(WebSocket socket, string defaultClientType)
    {
        var id = Guid.NewGuid().ToString("N")[..8];
        var clientType = NormalizeClientType(defaultClientType);
        var conn = new RelayClientConnection(id, socket);
        _connections[id] = conn;

        lock (_lock)
        {
            _peers[id] = new RelayPeerState
            {
                Id = id,
                Connection = conn,
                ClientType = clientType
            };
        }

        return conn;
    }

    public RelayRoomSummary CreateOrGetRoom(string? requestedId, string? requestedLabel)
    {
        lock (_lock)
        {
            var id = string.IsNullOrWhiteSpace(requestedId)
                ? $"room-{Guid.NewGuid().ToString("N")[..5]}"
                : SanitizeRoomId(requestedId);

            if (!_rooms.TryGetValue(id, out var room))
            {
                var label = string.IsNullOrWhiteSpace(requestedLabel)
                    ? $"#{id} 무대"
                    : requestedLabel.Trim();
                if (label.Length > 28) label = label[..28];

                room = new RelayRoomState
                {
                    Id = id,
                    Label = label,
                    IsDefault = false
                };
                _rooms[id] = room;
            }

            return BuildRoomSummaryLocked(room);
        }
    }

    public IReadOnlyList<RelayRoomSummary> GetRooms()
    {
        lock (_lock)
        {
            return BuildRoomSummariesLocked();
        }
    }

    public async Task HandleJoinAsync(
        RelayClientConnection conn,
        string? nickname,
        string? requestedRoom,
        string? requestedClientType,
        string? requestedSessionToken,
        CancellationToken ct)
    {
        var safeNick = SanitizeNickname(nickname, conn.Id);
        var targetRoomId = SanitizeRoomId(requestedRoom);
        var safeToken = SanitizeSessionToken(requestedSessionToken);
        var nowMs = NowMs();

        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound = new();

        lock (_lock)
        {
            if (!_peers.TryGetValue(conn.Id, out var peer))
            {
                return;
            }

            if (!string.IsNullOrWhiteSpace(requestedClientType))
            {
                peer.ClientType = NormalizeClientType(requestedClientType);
            }

            if (!string.IsNullOrEmpty(safeToken))
            {
                peer.SessionToken = safeToken;
            }

            var targetRoom = GetOrCreateRoomLocked(targetRoomId);
            var alreadyInSameRoom = peer.IsJoined && string.Equals(peer.Room, targetRoom.Id, StringComparison.OrdinalIgnoreCase);
            var canRejoin = !string.IsNullOrEmpty(peer.SessionToken) && targetRoom.LockedMemberTokens.Contains(peer.SessionToken);

            // 잠긴 방(진행 중 등)은 기존 참가자 토큰이 있는 재접속만 허용, 외부 신규 게임 입장은 거부 (채팅 전용은 허용)
            if (peer.ClientType == "game" && !alreadyInSameRoom && targetRoom.Locked && !canRejoin)
            {
                var rejectBytes = Serialize(new RelayServerMessage
                {
                    Type = "join_rejected",
                    Code = "ROOM_ALREADY_STARTED",
                    Room = targetRoom.Id,
                    RoomLabel = targetRoom.Label,
                    Locked = true,
                    Meta = targetRoom.Meta,
                    Servers = BuildRoomSummariesLocked(),
                    Rooms = BuildRoomSummariesLocked(),
                    ServerTimeMs = nowMs,
                    Content = $"🔒 {targetRoom.Label}(#{targetRoom.Id}) 방은 이미 게임이 시작되어 입장할 수 없습니다."
                });
                outbound.Add((new List<RelayClientConnection> { conn }, rejectBytes, false));
                goto Dispatch;
            }

            var isRejoin = peer.ClientType == "game" && !alreadyInSameRoom && targetRoom.Locked && canRejoin;

            if (peer.IsJoined && !alreadyInSameRoom)
            {
                LeaveRoomLocked(peer, outbound, nowMs);
            }

            peer.Nickname = safeNick;
            peer.Room = targetRoom.Id;
            peer.IsJoined = true;
            if (!alreadyInSameRoom)
            {
                peer.JoinedOrder = Interlocked.Increment(ref _joinSequence);
            }

            // 게임 클라이언트가 입장했는데 방장이 없으면 즉시 방장으로 선출
            if (peer.ClientType == "game" && string.IsNullOrEmpty(targetRoom.HostId))
            {
                targetRoom.HostId = peer.Id;
            }

            var roomPeers = BuildRoomPeersLocked(targetRoom);
            var roomUsers = BuildRoomUsersLocked(targetRoom);
            var roomSummaries = BuildRoomSummariesLocked();
            var isHost = string.Equals(targetRoom.HostId, peer.Id, StringComparison.Ordinal);

            if (peer.ClientType == "chat")
            {
                var joinedBytes = Serialize(new RelayServerMessage
                {
                    Type = "joined",
                    ClientId = peer.Id,
                    SenderId = peer.Id,
                    Sender = peer.Nickname,
                    ClientType = peer.ClientType,
                    Room = targetRoom.Id,
                    RoomLabel = targetRoom.Label,
                    HostId = targetRoom.HostId,
                    IsHost = false,
                    Locked = targetRoom.Locked,
                    Meta = targetRoom.Meta,
                    Peers = roomPeers,
                    Users = roomUsers,
                    Rooms = roomSummaries,
                    Servers = roomSummaries,
                    ServerTimeMs = nowMs
                });
                outbound.Add((new List<RelayClientConnection> { conn }, joinedBytes, false));
            }
            else
            {
                var welcomeBytes = Serialize(new RelayServerMessage
                {
                    Type = "relay_welcome",
                    ClientId = peer.Id,
                    SenderId = peer.Id,
                    Sender = peer.Nickname,
                    ClientType = peer.ClientType,
                    Room = targetRoom.Id,
                    RoomLabel = targetRoom.Label,
                    HostId = targetRoom.HostId,
                    IsHost = isHost,
                    Rejoined = isRejoin ? true : null,
                    Locked = targetRoom.Locked,
                    Meta = targetRoom.Meta,
                    Peers = roomPeers,
                    Users = roomUsers,
                    Rooms = roomSummaries,
                    Servers = roomSummaries,
                    ServerTimeMs = nowMs
                });
                outbound.Add((new List<RelayClientConnection> { conn }, welcomeBytes, false));
            }

            if (!alreadyInSameRoom)
            {
                var others = GetRoomConnectionsLocked(targetRoom.Id, excludeId: peer.Id);
                if (others.Count > 0)
                {
                    var peerInfo = new RelayPeerInfo(peer.Id, peer.Nickname, peer.ClientType, isHost, peer.JoinedOrder, peer.SessionToken);
                    var peerJoinedBytes = Serialize(new RelayServerMessage
                    {
                        Type = "peer_joined",
                        ClientId = peer.Id,
                        SenderId = peer.Id,
                        Sender = peer.Nickname,
                        ClientType = peer.ClientType,
                        Room = targetRoom.Id,
                        HostId = targetRoom.HostId,
                        Rejoined = isRejoin ? true : null,
                        Peer = peerInfo,
                        Peers = roomPeers,
                        Users = roomUsers,
                        ServerTimeMs = nowMs,
                        Content = peer.ClientType == "chat"
                            ? $"💬 {peer.Nickname} 님이 채팅방에 입장했습니다."
                            : (isRejoin ? $"🔄 {peer.Nickname} 님이 재접속했습니다." : $"🎮 {peer.Nickname} 님이 입장했습니다.")
                    });
                    outbound.Add((others, peerJoinedBytes, false));

                    var userListBytes = Serialize(new RelayServerMessage
                    {
                        Type = "user_list",
                        Room = targetRoom.Id,
                        HostId = targetRoom.HostId,
                        Users = roomUsers,
                        Peers = roomPeers,
                        ServerTimeMs = nowMs
                    });
                    outbound.Add((others, userListBytes, false));
                }
            }

            QueueRoomListBroadcastLocked(outbound, nowMs);
        }

    Dispatch:
        await DispatchOutboundAsync(outbound, ct);
    }

    public async Task HandleChangeRoomAsync(RelayClientConnection conn, string? nextRoomId, CancellationToken ct)
    {
        var targetRoomId = SanitizeRoomId(nextRoomId);
        var nowMs = NowMs();
        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound = new();

        lock (_lock)
        {
            if (!_peers.TryGetValue(conn.Id, out var peer) || !peer.IsJoined)
            {
                return;
            }

            if (string.Equals(peer.Room, targetRoomId, StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            var targetRoom = GetOrCreateRoomLocked(targetRoomId);
            var canRejoin = !string.IsNullOrEmpty(peer.SessionToken) && targetRoom.LockedMemberTokens.Contains(peer.SessionToken);
            if (peer.ClientType == "game" && targetRoom.Locked && !canRejoin)
            {
                var rejectBytes = Serialize(new RelayServerMessage
                {
                    Type = "error",
                    Code = "ROOM_ALREADY_STARTED",
                    Room = targetRoom.Id,
                    ServerTimeMs = nowMs,
                    Content = $"🔒 {targetRoom.Label}(#{targetRoom.Id}) 방은 이미 게임이 시작되어 이동할 수 없습니다."
                });
                outbound.Add((new List<RelayClientConnection> { conn }, rejectBytes, false));
                goto Dispatch;
            }
            var isRejoin = peer.ClientType == "game" && targetRoom.Locked && canRejoin;

            LeaveRoomLocked(peer, outbound, nowMs);

            peer.Room = targetRoom.Id;
            peer.IsJoined = true;
            peer.JoinedOrder = Interlocked.Increment(ref _joinSequence);

            if (peer.ClientType == "game" && string.IsNullOrEmpty(targetRoom.HostId))
            {
                targetRoom.HostId = peer.Id;
            }

            var roomPeers = BuildRoomPeersLocked(targetRoom);
            var roomUsers = BuildRoomUsersLocked(targetRoom);
            var roomSummaries = BuildRoomSummariesLocked();
            var isHost = string.Equals(targetRoom.HostId, peer.Id, StringComparison.Ordinal);

            var replyType = peer.ClientType == "chat" ? "room_changed" : "relay_welcome";
            var replyBytes = Serialize(new RelayServerMessage
            {
                Type = replyType,
                ClientId = peer.Id,
                SenderId = peer.Id,
                Sender = peer.Nickname,
                ClientType = peer.ClientType,
                Room = targetRoom.Id,
                RoomLabel = targetRoom.Label,
                HostId = targetRoom.HostId,
                IsHost = isHost,
                Rejoined = isRejoin ? true : null,
                Locked = targetRoom.Locked,
                Meta = targetRoom.Meta,
                Peers = roomPeers,
                Users = roomUsers,
                Rooms = roomSummaries,
                Servers = roomSummaries,
                ServerTimeMs = nowMs
            });
            outbound.Add((new List<RelayClientConnection> { conn }, replyBytes, false));

            var others = GetRoomConnectionsLocked(targetRoom.Id, excludeId: peer.Id);
            if (others.Count > 0)
            {
                var peerInfo = new RelayPeerInfo(peer.Id, peer.Nickname, peer.ClientType, isHost, peer.JoinedOrder, peer.SessionToken);
                var peerJoinedBytes = Serialize(new RelayServerMessage
                {
                    Type = "peer_joined",
                    ClientId = peer.Id,
                    SenderId = peer.Id,
                    Sender = peer.Nickname,
                    ClientType = peer.ClientType,
                    Room = targetRoom.Id,
                    HostId = targetRoom.HostId,
                    Rejoined = isRejoin ? true : null,
                    Peer = peerInfo,
                    Peers = roomPeers,
                    Users = roomUsers,
                    ServerTimeMs = nowMs,
                    Content = peer.ClientType == "chat"
                        ? $"💬 {peer.Nickname} 님이 채팅방에 입장했습니다."
                        : (isRejoin ? $"🔄 {peer.Nickname} 님이 재접속했습니다." : $"🎮 {peer.Nickname} 님이 입장했습니다.")
                });
                outbound.Add((others, peerJoinedBytes, false));

                var userListBytes = Serialize(new RelayServerMessage
                {
                    Type = "user_list",
                    Room = targetRoom.Id,
                    HostId = targetRoom.HostId,
                    Users = roomUsers,
                    Peers = roomPeers,
                    ServerTimeMs = nowMs
                });
                outbound.Add((others, userListBytes, false));
            }

            QueueRoomListBroadcastLocked(outbound, nowMs);
        }

    Dispatch:
        await DispatchOutboundAsync(outbound, ct);
    }

    public async Task RemoveConnectionAsync(string clientId)
    {
        _connections.TryRemove(clientId, out _);
        var nowMs = NowMs();
        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound = new();

        lock (_lock)
        {
            if (!_peers.Remove(clientId, out var peer))
            {
                return;
            }

            if (peer.IsJoined)
            {
                LeaveRoomLocked(peer, outbound, nowMs);
                QueueRoomListBroadcastLocked(outbound, nowMs);
            }
        }

        await DispatchOutboundAsync(outbound, CancellationToken.None);
    }

    /// <summary>
    /// 순수 릴레이: payload의 내부 스키마를 해석하지 않고 대상 클라이언트들에게 그대로 중계합니다.
    /// target: "others" (기본) | "all" | "host" | 특정 clientId
    /// </summary>
    public async Task HandleRelayAsync(string senderId, RelayClientEnvelope envelope, CancellationToken ct)
    {
        if (envelope.Payload is null)
        {
            return;
        }

        var nowMs = NowMs();
        List<RelayClientConnection> targets;
        byte[] messageBytes;
        var dropIfBusy = envelope.DropIfBusy;

        lock (_lock)
        {
            if (!_peers.TryGetValue(senderId, out var sender) || !sender.IsJoined)
            {
                return;
            }

            if (!_rooms.TryGetValue(sender.Room, out var room))
            {
                return;
            }

            var targetSpec = string.IsNullOrWhiteSpace(envelope.Target)
                ? "others"
                : envelope.Target.Trim();

            targets = ResolveRelayTargetsLocked(room, sender, targetSpec, envelope.IncludeChat);
            if (targets.Count == 0)
            {
                return;
            }

            messageBytes = Serialize(new RelayServerMessage
            {
                Type = "relay",
                SenderId = sender.Id,
                Sender = sender.Nickname,
                ClientType = sender.ClientType,
                Room = room.Id,
                HostId = room.HostId,
                Payload = envelope.Payload,
                ServerTimeMs = nowMs
            });
        }

        await Task.WhenAll(targets.Select(c => c.SendAsync(messageBytes, dropIfBusy, ct)));
    }

    /// <summary>
    /// 범용 Raw 에코 폴백: 사전에 정의되지 않은 커스텀 JSON 메시지도 방 내 다른 피어들에게 그대로 중계합니다.
    /// 새 게임 코어가 별도 래핑 없이 바로 테스트/연동할 수 있도록 지원합니다.
    /// </summary>
    public async Task HandleRawEchoAsync(string senderId, JsonElement rawElement, CancellationToken ct)
    {
        var nowMs = NowMs();
        List<RelayClientConnection> targets;
        byte[] messageBytes;

        lock (_lock)
        {
            if (!_peers.TryGetValue(senderId, out var sender) || !sender.IsJoined)
            {
                return;
            }

            if (!_rooms.TryGetValue(sender.Room, out var room))
            {
                return;
            }

            targets = GetRoomConnectionsLocked(room.Id, excludeId: sender.Id, gameOnly: true);
            if (targets.Count == 0)
            {
                return;
            }

            messageBytes = Serialize(new RelayServerMessage
            {
                Type = "relay",
                SenderId = sender.Id,
                Sender = sender.Nickname,
                ClientType = sender.ClientType,
                Room = room.Id,
                HostId = room.HostId,
                Payload = rawElement,
                ServerTimeMs = nowMs
            });
        }

        await Task.WhenAll(targets.Select(c => c.SendAsync(messageBytes, dropIfBusy: true, ct)));
    }

    /// <summary>
    /// 방장(Host) 전용: 방 잠금 여부(locked) 및 불투명 메타데이터(meta)를 갱신해 방 목록에 반영합니다.
    /// 서버는 meta 내부 내용을 전혀 해석하지 않습니다.
    /// </summary>
    public async Task HandleRoomMetaAsync(string senderId, RelayClientEnvelope envelope, CancellationToken ct)
    {
        var nowMs = NowMs();
        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound = new();

        lock (_lock)
        {
            if (!_peers.TryGetValue(senderId, out var sender) || !sender.IsJoined)
            {
                return;
            }

            if (!_rooms.TryGetValue(sender.Room, out var room))
            {
                return;
            }

            if (!string.Equals(room.HostId, sender.Id, StringComparison.Ordinal))
            {
                return;
            }

            var changed = false;
            if (envelope.Locked.HasValue && room.Locked != envelope.Locked.Value)
            {
                var wasLocked = room.Locked;
                room.Locked = envelope.Locked.Value;
                if (!wasLocked && room.Locked)
                {
                    // 방이 잠길 때 현재 게임 참가자들의 sessionToken을 기억해 재접속 허용
                    room.LockedMemberTokens.Clear();
                    foreach (var p in _peers.Values)
                    {
                        if (p.IsJoined && p.ClientType == "game" &&
                            string.Equals(p.Room, room.Id, StringComparison.OrdinalIgnoreCase) &&
                            !string.IsNullOrEmpty(p.SessionToken))
                        {
                            room.LockedMemberTokens.Add(p.SessionToken);
                        }
                    }
                }
                else if (wasLocked && !room.Locked)
                {
                    room.LockedMemberTokens.Clear();
                }
                changed = true;
            }

            if (envelope.Meta.HasValue)
            {
                room.Meta = envelope.Meta.Value.ValueKind == JsonValueKind.Null
                    ? null
                    : envelope.Meta.Value.Clone();
                changed = true;
            }

            if (changed)
            {
                QueueRoomListBroadcastLocked(outbound, nowMs);
            }
        }

        await DispatchOutboundAsync(outbound, ct);
    }

    /// <summary>
    /// 같은 방의 게임 + 채팅 클라이언트 전원에게 채팅 메시지를 중계합니다.
    /// </summary>
    public async Task HandleChatAsync(string senderId, string? content, CancellationToken ct)
    {
        var text = (content ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        if (text.Length > 300)
        {
            text = text[..300];
        }

        var nowMs = NowMs();
        List<RelayClientConnection> targets;
        byte[] bytes;

        lock (_lock)
        {
            if (!_peers.TryGetValue(senderId, out var sender) || !sender.IsJoined)
            {
                return;
            }

            targets = GetRoomConnectionsLocked(sender.Room);
            bytes = Serialize(new RelayServerMessage
            {
                Type = "chat",
                SenderId = sender.Id,
                Sender = sender.Nickname,
                ClientType = sender.ClientType,
                Room = sender.Room,
                Content = text,
                ServerTimeMs = nowMs
            });
        }

        await Task.WhenAll(targets.Select(c => c.SendAsync(bytes, dropIfBusy: false, ct)));
    }

    public Task SendPongAsync(RelayClientConnection conn, long? clientTimeMs, CancellationToken ct)
    {
        var bytes = Serialize(new RelayServerMessage
        {
            Type = "pong",
            ClientTimeMs = clientTimeMs,
            ServerTimeMs = NowMs()
        });
        return conn.SendAsync(bytes, dropIfBusy: false, ct);
    }

    public void HandleQaLog(string senderId, RelayClientEnvelope envelope)
    {
        string? roomId = null;
        string? nickname = null;

        lock (_lock)
        {
            if (_peers.TryGetValue(senderId, out var sender))
            {
                roomId = sender.IsJoined ? sender.Room : null;
                nickname = sender.Nickname;
            }
        }

        var eventName = !string.IsNullOrWhiteSpace(envelope.Event)
            ? envelope.Event!
            : (!string.IsNullOrWhiteSpace(envelope.Content) ? envelope.Content! : "client_event");
        var data = envelope.Data ?? envelope.Payload;
        _qaLog.Record("ws", eventName, roomId ?? envelope.Room, senderId, nickname, data);
    }

    private void LeaveRoomLocked(
        RelayPeerState peer,
        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound,
        long nowMs)
    {
        var oldRoomId = peer.Room;
        peer.IsJoined = false;
        peer.Room = string.Empty;

        if (string.IsNullOrEmpty(oldRoomId) || !_rooms.TryGetValue(oldRoomId, out var room))
        {
            return;
        }

        var wasHost = string.Equals(room.HostId, peer.Id, StringComparison.Ordinal);
        string? newHostId = room.HostId;

        if (wasHost)
        {
            var nextHost = _peers.Values
                .Where(p => p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, room.Id, StringComparison.OrdinalIgnoreCase))
                .OrderBy(p => p.JoinedOrder)
                .FirstOrDefault();

            room.HostId = nextHost?.Id;
            newHostId = room.HostId;
        }

        var remainingAll = GetRoomConnectionsLocked(room.Id);
        var remainingGameCount = _peers.Values.Count(p =>
            p.IsJoined && p.ClientType == "game" && string.Equals(p.Room, room.Id, StringComparison.OrdinalIgnoreCase));

        if (remainingGameCount == 0)
        {
            if (peer.ClientType == "game")
            {
                var summaryJson = JsonSerializer.SerializeToElement(new
                {
                    wasHost,
                    wasLocked = room.Locked,
                    roomMeta = room.Meta
                }, JsonOptions);
                _qaLog.Record("server", "last_peer_disconnected", room.Id, peer.Id, peer.Nickname, summaryJson);
            }
            room.HostId = null;
            room.Locked = false;
            room.LockedMemberTokens.Clear();
            room.Meta = null;
            newHostId = null;
        }

        if (remainingAll.Count == 0 && !room.IsDefault)
        {
            _rooms.Remove(room.Id);
            return;
        }

        if (remainingAll.Count > 0)
        {
            var roomPeers = BuildRoomPeersLocked(room);
            var roomUsers = BuildRoomUsersLocked(room);

            var leftBytes = Serialize(new RelayServerMessage
            {
                Type = "peer_left",
                ClientId = peer.Id,
                SenderId = peer.Id,
                Sender = peer.Nickname,
                ClientType = peer.ClientType,
                Room = room.Id,
                HostId = room.HostId,
                Peers = roomPeers,
                Users = roomUsers,
                ServerTimeMs = nowMs,
                Content = peer.ClientType == "chat"
                    ? $"💬 {peer.Nickname} 님이 채팅방을 나갔습니다."
                    : $"👋 {peer.Nickname} 님이 퇴장했습니다."
            });
            outbound.Add((remainingAll, leftBytes, false));

            if (wasHost && !string.IsNullOrEmpty(newHostId))
            {
                var hostChangedBytes = Serialize(new RelayServerMessage
                {
                    Type = "host_changed",
                    Room = room.Id,
                    HostId = newHostId,
                    PreviousHostId = peer.Id,
                    Peers = roomPeers,
                    Users = roomUsers,
                    ServerTimeMs = nowMs
                });
                outbound.Add((remainingAll, hostChangedBytes, false));
            }

            var userListBytes = Serialize(new RelayServerMessage
            {
                Type = "user_list",
                Room = room.Id,
                HostId = room.HostId,
                Users = roomUsers,
                Peers = roomPeers,
                ServerTimeMs = nowMs
            });
            outbound.Add((remainingAll, userListBytes, false));
        }
    }

    private List<RelayClientConnection> ResolveRelayTargetsLocked(
        RelayRoomState room,
        RelayPeerState sender,
        string targetSpec,
        bool includeChat)
    {
        if (string.Equals(targetSpec, "all", StringComparison.OrdinalIgnoreCase))
        {
            return GetRoomConnectionsLocked(room.Id, excludeId: null, gameOnly: !includeChat);
        }

        if (string.Equals(targetSpec, "others", StringComparison.OrdinalIgnoreCase))
        {
            return GetRoomConnectionsLocked(room.Id, excludeId: sender.Id, gameOnly: !includeChat);
        }

        if (string.Equals(targetSpec, "host", StringComparison.OrdinalIgnoreCase))
        {
            if (!string.IsNullOrEmpty(room.HostId) && _peers.TryGetValue(room.HostId, out var hostPeer) && hostPeer.IsJoined)
            {
                return new List<RelayClientConnection> { hostPeer.Connection };
            }
            return new List<RelayClientConnection>();
        }

        // 특정 clientId 유니캐스트 (같은 방 소속일 때만 허용)
        if (_peers.TryGetValue(targetSpec, out var directPeer) &&
            directPeer.IsJoined &&
            string.Equals(directPeer.Room, room.Id, StringComparison.OrdinalIgnoreCase))
        {
            return new List<RelayClientConnection> { directPeer.Connection };
        }

        return new List<RelayClientConnection>();
    }

    private RelayRoomState GetOrCreateRoomLocked(string roomId)
    {
        if (_rooms.TryGetValue(roomId, out var existing))
        {
            return existing;
        }

        var created = new RelayRoomState
        {
            Id = roomId,
            Label = $"#{roomId} 무대",
            IsDefault = false
        };
        _rooms[roomId] = created;
        return created;
    }

    private List<RelayClientConnection> GetRoomConnectionsLocked(
        string roomId,
        string? excludeId = null,
        bool gameOnly = false)
    {
        var list = new List<RelayClientConnection>();
        foreach (var p in _peers.Values)
        {
            if (!p.IsJoined) continue;
            if (!string.Equals(p.Room, roomId, StringComparison.OrdinalIgnoreCase)) continue;
            if (gameOnly && p.ClientType != "game") continue;
            if (excludeId is not null && string.Equals(p.Id, excludeId, StringComparison.Ordinal)) continue;
            list.Add(p.Connection);
        }
        return list;
    }

    private List<RelayPeerInfo> BuildRoomPeersLocked(RelayRoomState room)
    {
        return _peers.Values
            .Where(p => p.IsJoined && string.Equals(p.Room, room.Id, StringComparison.OrdinalIgnoreCase))
            .OrderBy(p => p.JoinedOrder)
            .Select(p => new RelayPeerInfo(
                p.Id,
                p.Nickname,
                p.ClientType,
                string.Equals(room.HostId, p.Id, StringComparison.Ordinal),
                p.JoinedOrder,
                p.SessionToken))
            .ToList();
    }

    private List<RelayUserInfo> BuildRoomUsersLocked(RelayRoomState room)
    {
        return _peers.Values
            .Where(p => p.IsJoined && string.Equals(p.Room, room.Id, StringComparison.OrdinalIgnoreCase))
            .OrderBy(p => p.JoinedOrder)
            .Select(p => new RelayUserInfo(
                p.Id,
                p.Nickname,
                p.ClientType,
                string.Equals(room.HostId, p.Id, StringComparison.Ordinal)))
            .ToList();
    }

    private RelayRoomSummary BuildRoomSummaryLocked(RelayRoomState room)
    {
        var gameCount = 0;
        var chatCount = 0;
        foreach (var p in _peers.Values)
        {
            if (!p.IsJoined || !string.Equals(p.Room, room.Id, StringComparison.OrdinalIgnoreCase)) continue;
            if (p.ClientType == "game") gameCount++;
            else chatCount++;
        }

        return new RelayRoomSummary(
            Id: room.Id,
            Name: room.Id,
            Label: room.Label,
            IsDefault: room.IsDefault,
            Locked: room.Locked,
            Joinable: !room.Locked,
            HostId: room.HostId,
            GamePlayers: gameCount,
            ChatUsers: chatCount,
            UserCount: gameCount + chatCount,
            Meta: room.Meta);
    }

    private List<RelayRoomSummary> BuildRoomSummariesLocked()
    {
        return _rooms.Values
            .OrderByDescending(r => r.IsDefault)
            .ThenBy(r => r.Id, StringComparer.OrdinalIgnoreCase)
            .Select(BuildRoomSummaryLocked)
            .ToList();
    }

    private void QueueRoomListBroadcastLocked(
        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound,
        long nowMs)
    {
        var allJoined = _peers.Values.Where(p => p.IsJoined).Select(p => p.Connection).ToList();
        if (allJoined.Count == 0)
        {
            return;
        }

        var summaries = BuildRoomSummariesLocked();
        var bytes = Serialize(new RelayServerMessage
        {
            Type = "room_list",
            Rooms = summaries,
            Servers = summaries,
            ServerTimeMs = nowMs
        });
        outbound.Add((allJoined, bytes, true));
    }

    private async Task DispatchOutboundAsync(
        List<(List<RelayClientConnection> Targets, byte[] Payload, bool DropIfBusy)> outbound,
        CancellationToken ct)
    {
        foreach (var (targets, payload, dropIfBusy) in outbound)
        {
            if (targets.Count == 0) continue;
            try
            {
                await Task.WhenAll(targets.Select(c => c.SendAsync(payload, dropIfBusy, ct)));
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Relay dispatch warning");
            }
        }
    }

    private static byte[] Serialize(RelayServerMessage msg) =>
        Encoding.UTF8.GetBytes(JsonSerializer.Serialize(msg, JsonOptions));

    private static string NormalizeClientType(string? raw) =>
        string.Equals(raw?.Trim(), "chat", StringComparison.OrdinalIgnoreCase) ? "chat" : "game";

    private static string SanitizeNickname(string? raw, string fallbackId)
    {
        var nick = (raw ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(nick)) return $"유저-{fallbackId[..4]}";
        return nick.Length > 20 ? nick[..20] : nick;
    }

    private static string SanitizeRoomId(string? raw)
    {
        var cleaned = Regex.Replace((raw ?? string.Empty).Trim().ToLowerInvariant(), @"[^a-z0-9가-힣_-]+", "-").Trim('-');
        if (string.IsNullOrEmpty(cleaned)) return "server-1";
        return cleaned.Length > 24 ? cleaned[..24] : cleaned;
    }

    private static string? SanitizeSessionToken(string? raw)
    {
        var cleaned = Regex.Replace((raw ?? string.Empty).Trim(), @"[^a-zA-Z0-9_-]+", string.Empty);
        if (string.IsNullOrEmpty(cleaned)) return null;
        return cleaned.Length > 64 ? cleaned[..64] : cleaned;
    }
}

public sealed class RelayClientConnection
{
    public string Id { get; }
    public WebSocket Socket { get; }
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    public RelayClientConnection(string id, WebSocket socket)
    {
        Id = id;
        Socket = socket;
    }

    public async Task SendAsync(byte[] utf8Bytes, bool dropIfBusy, CancellationToken ct)
    {
        if (Socket.State != WebSocketState.Open) return;

        var acquired = dropIfBusy
            ? _sendLock.Wait(0)
            : await _sendLock.WaitAsync(TimeSpan.FromSeconds(2), ct);

        if (!acquired) return;

        try
        {
            if (Socket.State == WebSocketState.Open)
            {
                await Socket.SendAsync(new ArraySegment<byte>(utf8Bytes), WebSocketMessageType.Text, true, ct);
            }
        }
        catch
        {
            // 연결 종료 중 오류 무시
        }
        finally
        {
            _sendLock.Release();
        }
    }
}

internal sealed class RelayPeerState
{
    public string Id { get; init; } = string.Empty;
    public RelayClientConnection Connection { get; init; } = null!;
    public string Nickname { get; set; } = string.Empty;
    public string Room { get; set; } = string.Empty;
    public string ClientType { get; set; } = "game";
    public string? SessionToken { get; set; }
    public bool IsJoined { get; set; }
    public long JoinedOrder { get; set; }
}

internal sealed class RelayRoomState
{
    public string Id { get; init; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public bool IsDefault { get; init; }
    public string? HostId { get; set; }
    public bool Locked { get; set; }
    public HashSet<string> LockedMemberTokens { get; } = new(StringComparer.Ordinal);
    public JsonElement? Meta { get; set; }
}
