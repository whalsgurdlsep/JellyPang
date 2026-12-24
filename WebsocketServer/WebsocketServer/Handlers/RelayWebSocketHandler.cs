using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using WebsocketServer.Models;
using WebsocketServer.Services;

namespace WebsocketServer.Handlers;

/// <summary>
/// 범용 방(Room) 기반 WebSocket 에코/릴레이 핸들러입니다.
/// - /ws/relay, /ws/jelly (기본 clientType = "game")
/// - /ws (기본 clientType = "chat")
/// </summary>
public sealed class RelayWebSocketHandler
{
    private const int ReceiveBufferSize = 4096;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly RelayServerService _relayService;
    private readonly ILogger<RelayWebSocketHandler> _logger;
    private readonly int _maxMessageSizeBytes;

    public RelayWebSocketHandler(
        RelayServerService relayService,
        IConfiguration configuration,
        ILogger<RelayWebSocketHandler> logger)
    {
        _relayService = relayService;
        _logger = logger;
        _maxMessageSizeBytes = configuration.GetValue("WebSocketOptions:MaxMessageSizeBytes", 131072);
    }

    public async Task HandleAsync(HttpContext context, CancellationToken cancellationToken, string defaultClientType = "game")
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            await context.Response.WriteAsync("WebSocket 연결 요청이 필요합니다.", cancellationToken);
            return;
        }

        using var webSocket = await context.WebSockets.AcceptWebSocketAsync();
        var client = _relayService.AddConnection(webSocket, defaultClientType);

        try
        {
            await ReceiveLoopAsync(client, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            // 연결 종료
        }
        catch (WebSocketException ex)
        {
            _logger.LogDebug(ex, "Relay WebSocket error on client {ClientId}", client.Id);
        }
        finally
        {
            await _relayService.RemoveConnectionAsync(client.Id);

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
                    // 무시
                }
            }
        }
    }

    private async Task ReceiveLoopAsync(RelayClientConnection client, CancellationToken cancellationToken)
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

            if (exceededLimit || result.MessageType != WebSocketMessageType.Text)
            {
                continue;
            }

            var rawText = Encoding.UTF8.GetString(ms.ToArray());
            await ProcessMessageAsync(client, rawText, cancellationToken);
        }
    }

    private async Task ProcessMessageAsync(RelayClientConnection client, string rawText, CancellationToken cancellationToken)
    {
        using var doc = ParseOrNull(rawText);
        if (doc is null || doc.RootElement.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        RelayClientEnvelope? envelope;
        try
        {
            envelope = doc.RootElement.Deserialize<RelayClientEnvelope>(JsonOptions);
        }
        catch (JsonException)
        {
            return;
        }

        if (envelope is null || string.IsNullOrWhiteSpace(envelope.Type))
        {
            return;
        }

        var targetRoom = !string.IsNullOrWhiteSpace(envelope.Room) ? envelope.Room : envelope.Server;

        switch (envelope.Type.Trim().ToLowerInvariant())
        {
            case "join":
                await _relayService.HandleJoinAsync(client, envelope.Nickname, targetRoom, envelope.ClientType, envelope.SessionToken, cancellationToken);
                break;

            case "change_room":
            case "switch_server":
                await _relayService.HandleChangeRoomAsync(client, targetRoom, cancellationToken);
                break;

            case "relay":
                await _relayService.HandleRelayAsync(client.Id, envelope, cancellationToken);
                break;

            case "room_meta":
                await _relayService.HandleRoomMetaAsync(client.Id, envelope, cancellationToken);
                break;

            case "chat":
                // [CHAT DISABLED] await _relayService.HandleChatAsync(client.Id, envelope.Content, cancellationToken);
                break;

            case "ping":
                await _relayService.SendPongAsync(client, envelope.ClientTimeMs, cancellationToken);
                break;

            case "qa_log":
                _relayService.HandleQaLog(client.Id, envelope);
                break;

            default:
                // 알 수 없는 커스텀 메시지는 같은 방의 다른 게임 피어들에게 순수 에코 중계
                await _relayService.HandleRawEchoAsync(client.Id, doc.RootElement.Clone(), cancellationToken);
                break;
        }
    }

    private static JsonDocument? ParseOrNull(string rawText)
    {
        try
        {
            return JsonDocument.Parse(rawText);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
