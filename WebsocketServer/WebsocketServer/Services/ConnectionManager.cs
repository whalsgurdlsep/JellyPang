using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Unicode;
using WebsocketServer.Models;

namespace WebsocketServer.Services;

/// <summary>
/// 개별 WebSocket 클라이언트 연결 상태 및 스레드 안전한 전송을 관리합니다.
/// </summary>
public sealed class ClientConnection
{
    private readonly SemaphoreSlim _sendLock = new(1, 1);

    public string Id { get; } = Guid.NewGuid().ToString("N")[..12];
    public WebSocket Socket { get; }
    public string Nickname { get; set; } = string.Empty;
    public string Room { get; set; } = "general";
    public bool IsJoined { get; set; }
    public DateTimeOffset ConnectedAt { get; } = DateTimeOffset.UtcNow;

    public ClientConnection(WebSocket socket)
    {
        Socket = socket;
    }

    public async Task<bool> SendAsync(ReadOnlyMemory<byte> payload, CancellationToken cancellationToken = default)
    {
        if (Socket.State != WebSocketState.Open)
        {
            return false;
        }

        await _sendLock.WaitAsync(cancellationToken);
        try
        {
            if (Socket.State != WebSocketState.Open)
            {
                return false;
            }

            await Socket.SendAsync(payload, WebSocketMessageType.Text, endOfMessage: true, cancellationToken);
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

/// <summary>
/// 전체 WebSocket 연결과 채팅방 브로드캐스팅을 관리하는 서비스입니다.
/// </summary>
public sealed class ConnectionManager
{
    private static readonly string[] DefaultRooms = { "general", "random", "dev" };

    private readonly ConcurrentDictionary<string, ClientConnection> _connections = new();
    private readonly ILogger<ConnectionManager> _logger;

    public ConnectionManager(ILogger<ConnectionManager> logger)
    {
        _logger = logger;
    }

    public ClientConnection AddConnection(WebSocket socket)
    {
        var client = new ClientConnection(socket);
        _connections[client.Id] = client;
        _logger.LogInformation("WebSocket connected: {ClientId} (Total: {Count})", client.Id, _connections.Count);
        return client;
    }

    public bool RemoveConnection(string clientId, out ClientConnection? removed)
    {
        var result = _connections.TryRemove(clientId, out removed);
        if (result)
        {
            _logger.LogInformation("WebSocket disconnected: {ClientId} (Total: {Count})", clientId, _connections.Count);
        }
        return result;
    }

    public int TotalConnections => _connections.Count;

    public IReadOnlyList<UserInfo> GetUsersInRoom(string room)
    {
        return _connections.Values
            .Where(c => c.IsJoined && string.Equals(c.Room, room, StringComparison.OrdinalIgnoreCase))
            .OrderBy(c => c.Nickname, StringComparer.OrdinalIgnoreCase)
            .Select(c => new UserInfo(c.Id, c.Nickname))
            .ToList();
    }

    public IReadOnlyList<RoomInfo> GetRooms()
    {
        var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var defaultRoom in DefaultRooms)
        {
            counts[defaultRoom] = 0;
        }

        foreach (var client in _connections.Values.Where(c => c.IsJoined))
        {
            counts[client.Room] = counts.TryGetValue(client.Room, out var count) ? count + 1 : 1;
        }

        return counts
            .OrderByDescending(kv => DefaultRooms.Contains(kv.Key, StringComparer.OrdinalIgnoreCase))
            .ThenBy(kv => kv.Key, StringComparer.OrdinalIgnoreCase)
            .Select(kv => new RoomInfo(kv.Key, kv.Value))
            .ToList();
    }

    public async Task SendToClientAsync(ClientConnection client, ServerMessage message, CancellationToken cancellationToken = default)
    {
        var bytes = SerializeMessage(message);
        await client.SendAsync(bytes, cancellationToken);
    }

    public async Task BroadcastToRoomAsync(string room, ServerMessage message, CancellationToken cancellationToken = default)
    {
        var bytes = SerializeMessage(message);
        var targets = _connections.Values
            .Where(c => c.IsJoined && string.Equals(c.Room, room, StringComparison.OrdinalIgnoreCase))
            .ToList();

        var tasks = targets.Select(c => c.SendAsync(bytes, cancellationToken));
        await Task.WhenAll(tasks);
    }

    public async Task BroadcastToAllJoinedAsync(ServerMessage message, CancellationToken cancellationToken = default)
    {
        var bytes = SerializeMessage(message);
        var targets = _connections.Values
            .Where(c => c.IsJoined)
            .ToList();

        var tasks = targets.Select(c => c.SendAsync(bytes, cancellationToken));
        await Task.WhenAll(tasks);
    }

    public async Task BroadcastRoomUserListAsync(string room, CancellationToken cancellationToken = default)
    {
        var message = new ServerMessage
        {
            Type = "user_list",
            Room = room,
            Users = GetUsersInRoom(room)
        };
        await BroadcastToRoomAsync(room, message, cancellationToken);
    }

    public async Task BroadcastRoomListAsync(CancellationToken cancellationToken = default)
    {
        var message = new ServerMessage
        {
            Type = "room_list",
            Rooms = GetRooms()
        };
        await BroadcastToAllJoinedAsync(message, cancellationToken);
    }

    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All)
    };

    private static byte[] SerializeMessage(ServerMessage message)
    {
        var json = JsonSerializer.Serialize(message, SerializerOptions);
        return Encoding.UTF8.GetBytes(json);
    }
}
