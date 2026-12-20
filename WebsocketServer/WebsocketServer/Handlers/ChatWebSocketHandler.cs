using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using WebsocketServer.Models;
using WebsocketServer.Services;

namespace WebsocketServer.Handlers;

/// <summary>
/// WebSocket 채팅 프로토콜 처리 핸들러입니다.
/// 추후 다른 WebSocket 기능을 추가할 때 메시지 타입 분기 또는 별도 엔드포인트로 확장할 수 있습니다.
/// </summary>
public sealed class ChatWebSocketHandler
{
    private const int ReceiveBufferSize = 4096;
    private const int MaxNicknameLength = 20;
    private const int MaxRoomNameLength = 24;
    private const int MaxContentLength = 2000;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly ConnectionManager _connectionManager;
    private readonly ILogger<ChatWebSocketHandler> _logger;
    private readonly int _maxMessageSizeBytes;

    public ChatWebSocketHandler(
        ConnectionManager connectionManager,
        IConfiguration configuration,
        ILogger<ChatWebSocketHandler> logger)
    {
        _connectionManager = connectionManager;
        _logger = logger;
        _maxMessageSizeBytes = configuration.GetValue("WebSocketOptions:MaxMessageSizeBytes", 65536);
    }

    public async Task HandleAsync(HttpContext context, CancellationToken cancellationToken)
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            await context.Response.WriteAsync("WebSocket 연결 요청이 필요합니다.", cancellationToken);
            return;
        }

        using var webSocket = await context.WebSockets.AcceptWebSocketAsync();
        var client = _connectionManager.AddConnection(webSocket);

        try
        {
            await ReceiveLoopAsync(client, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            // 서버 종료 또는 연결 취소
        }
        catch (WebSocketException ex)
        {
            _logger.LogDebug(ex, "WebSocket error on client {ClientId}", client.Id);
        }
        finally
        {
            _connectionManager.RemoveConnection(client.Id, out _);

            if (client.IsJoined)
            {
                await _connectionManager.BroadcastToRoomAsync(client.Room, new ServerMessage
                {
                    Type = "system",
                    Room = client.Room,
                    Content = $"{client.Nickname} 님이 퇴장했습니다."
                });
                await _connectionManager.BroadcastRoomUserListAsync(client.Room);
                await _connectionManager.BroadcastRoomListAsync();
            }

            if (webSocket.State is WebSocketState.Open or WebSocketState.CloseReceived)
            {
                try
                {
                    using var closeCts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                    await webSocket.CloseAsync(
                        WebSocketCloseStatus.NormalClosure,
                        "Connection closed",
                        closeCts.Token);
                }
                catch
                {
                    // 이미 닫힌 연결은 무시
                }
            }
        }
    }

    private async Task ReceiveLoopAsync(ClientConnection client, CancellationToken cancellationToken)
    {
        var buffer = new byte[ReceiveBufferSize];

        while (client.Socket.State == WebSocketState.Open && !cancellationToken.IsCancellationRequested)
        {
            using var ms = new MemoryStream();
            WebSocketReceiveResult result;
            var exceededLimit = false;

            do
            {
                result = await client.Socket.ReceiveAsync(new ArraySegment<byte>(buffer), cancellationToken);

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    await client.Socket.CloseOutputAsync(
                        WebSocketCloseStatus.NormalClosure,
                        "Closing",
                        cancellationToken);
                    return;
                }

                if (ms.Length + result.Count > _maxMessageSizeBytes)
                {
                    exceededLimit = true;
                }
                else if (result.Count > 0)
                {
                    ms.Write(buffer, 0, result.Count);
                }
            }
            while (!result.EndOfMessage);

            if (exceededLimit)
            {
                await SendErrorAsync(client, $"메시지 크기가 제한({_maxMessageSizeBytes} bytes)을 초과했습니다.", cancellationToken);
                continue;
            }

            if (result.MessageType != WebSocketMessageType.Text)
            {
                await SendErrorAsync(client, "텍스트(JSON) 메시지만 지원합니다.", cancellationToken);
                continue;
            }

            var rawText = Encoding.UTF8.GetString(ms.ToArray());
            await ProcessMessageAsync(client, rawText, cancellationToken);
        }
    }

    private async Task ProcessMessageAsync(ClientConnection client, string rawText, CancellationToken cancellationToken)
    {
        ClientPayload? payload;
        try
        {
            payload = JsonSerializer.Deserialize<ClientPayload>(rawText, JsonOptions);
        }
        catch (JsonException)
        {
            await SendErrorAsync(client, "올바른 JSON 형식이 아닙니다.", cancellationToken);
            return;
        }

        if (payload is null || string.IsNullOrWhiteSpace(payload.Type))
        {
            await SendErrorAsync(client, "메시지 type 필드가 필요합니다.", cancellationToken);
            return;
        }

        switch (payload.Type.Trim().ToLowerInvariant())
        {
            case "join":
                await HandleJoinAsync(client, payload, cancellationToken);
                break;

            case "chat":
                await HandleChatAsync(client, payload, cancellationToken);
                break;

            case "change_room":
                await HandleChangeRoomAsync(client, payload, cancellationToken);
                break;

            case "ping":
                await _connectionManager.SendToClientAsync(client, new ServerMessage
                {
                    Type = "pong"
                }, cancellationToken);
                break;

            default:
                await SendErrorAsync(client, $"지원하지 않는 메시지 타입입니다: {payload.Type}", cancellationToken);
                break;
        }
    }

    private async Task HandleJoinAsync(ClientConnection client, ClientPayload payload, CancellationToken cancellationToken)
    {
        var nickname = SanitizeSingleLine(payload.Nickname, MaxNicknameLength);
        if (string.IsNullOrWhiteSpace(nickname))
        {
            nickname = $"Guest-{client.Id[..4]}";
        }

        var room = NormalizeRoomName(payload.Room);
        var previousRoom = client.Room;
        var wasJoined = client.IsJoined;

        client.Nickname = nickname;
        client.Room = room;
        client.IsJoined = true;

        await _connectionManager.SendToClientAsync(client, new ServerMessage
        {
            Type = "joined",
            SenderId = client.Id,
            Sender = client.Nickname,
            Room = client.Room,
            Users = _connectionManager.GetUsersInRoom(client.Room),
            Rooms = _connectionManager.GetRooms()
        }, cancellationToken);

        if (wasJoined && !string.Equals(previousRoom, room, StringComparison.OrdinalIgnoreCase))
        {
            await _connectionManager.BroadcastToRoomAsync(previousRoom, new ServerMessage
            {
                Type = "system",
                Room = previousRoom,
                Content = $"{client.Nickname} 님이 다른 방으로 이동했습니다."
            }, cancellationToken);
            await _connectionManager.BroadcastRoomUserListAsync(previousRoom, cancellationToken);
        }

        await _connectionManager.BroadcastToRoomAsync(client.Room, new ServerMessage
        {
            Type = "system",
            Room = client.Room,
            Content = $"{client.Nickname} 님이 입장했습니다."
        }, cancellationToken);

        await _connectionManager.BroadcastRoomUserListAsync(client.Room, cancellationToken);
        await _connectionManager.BroadcastRoomListAsync(cancellationToken);
    }

    private async Task HandleChatAsync(ClientConnection client, ClientPayload payload, CancellationToken cancellationToken)
    {
        if (!client.IsJoined)
        {
            await SendErrorAsync(client, "먼저 채팅방에 입장(join)해 주세요.", cancellationToken);
            return;
        }

        var content = payload.Content?.Trim();
        if (string.IsNullOrWhiteSpace(content))
        {
            return;
        }

        if (content.Length > MaxContentLength)
        {
            content = content[..MaxContentLength];
        }

        await _connectionManager.BroadcastToRoomAsync(client.Room, new ServerMessage
        {
            Type = "chat",
            SenderId = client.Id,
            Sender = client.Nickname,
            Room = client.Room,
            Content = content
        }, cancellationToken);
    }

    private async Task HandleChangeRoomAsync(ClientConnection client, ClientPayload payload, CancellationToken cancellationToken)
    {
        if (!client.IsJoined)
        {
            await SendErrorAsync(client, "먼저 채팅방에 입장(join)해 주세요.", cancellationToken);
            return;
        }

        var nextRoom = NormalizeRoomName(payload.Room);
        if (string.Equals(client.Room, nextRoom, StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        var previousRoom = client.Room;
        client.Room = nextRoom;

        await _connectionManager.BroadcastToRoomAsync(previousRoom, new ServerMessage
        {
            Type = "system",
            Room = previousRoom,
            Content = $"{client.Nickname} 님이 #{nextRoom} 방으로 이동했습니다."
        }, cancellationToken);
        await _connectionManager.BroadcastRoomUserListAsync(previousRoom, cancellationToken);

        await _connectionManager.SendToClientAsync(client, new ServerMessage
        {
            Type = "room_changed",
            SenderId = client.Id,
            Sender = client.Nickname,
            Room = nextRoom,
            Users = _connectionManager.GetUsersInRoom(nextRoom),
            Rooms = _connectionManager.GetRooms()
        }, cancellationToken);

        await _connectionManager.BroadcastToRoomAsync(nextRoom, new ServerMessage
        {
            Type = "system",
            Room = nextRoom,
            Content = $"{client.Nickname} 님이 입장했습니다."
        }, cancellationToken);

        await _connectionManager.BroadcastRoomUserListAsync(nextRoom, cancellationToken);
        await _connectionManager.BroadcastRoomListAsync(cancellationToken);
    }

    private Task SendErrorAsync(ClientConnection client, string message, CancellationToken cancellationToken)
    {
        return _connectionManager.SendToClientAsync(client, new ServerMessage
        {
            Type = "error",
            Content = message
        }, cancellationToken);
    }

    private static string SanitizeSingleLine(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        var cleaned = value.Replace("\r", "").Replace("\n", "").Trim();
        return cleaned.Length > maxLength ? cleaned[..maxLength] : cleaned;
    }

    private static string NormalizeRoomName(string? room)
    {
        var cleaned = SanitizeSingleLine(room, MaxRoomNameLength).ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return "general";
        }

        var sb = new StringBuilder(cleaned.Length);
        foreach (var ch in cleaned)
        {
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
        return string.IsNullOrWhiteSpace(normalized) ? "general" : normalized;
    }
}
