using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using WebsocketServer.Models;
using WebsocketServer.Services;

namespace WebsocketServer.Handlers;

/// <summary>
/// 게임 서버 + 채팅 서버 + 투표/룰렛/카운트다운 매치 프로토콜 통합 WebSocket 핸들러입니다.
/// </summary>
public sealed class JellyWebSocketHandler
{
    private const int ReceiveBufferSize = 4096;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly JellyMultiplayerService _jellyService;
    private readonly ILogger<JellyWebSocketHandler> _logger;
    private readonly int _maxMessageSizeBytes;

    public JellyWebSocketHandler(
        JellyMultiplayerService jellyService,
        IConfiguration configuration,
        ILogger<JellyWebSocketHandler> logger)
    {
        _jellyService = jellyService;
        _logger = logger;
        _maxMessageSizeBytes = configuration.GetValue("WebSocketOptions:MaxMessageSizeBytes", 65536);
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
        var client = _jellyService.AddConnection(webSocket, defaultClientType);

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
            _logger.LogDebug(ex, "Unified WebSocket error on client {ClientId}", client.Id);
        }
        finally
        {
            await _jellyService.RemoveConnectionAsync(client.Id);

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

    private async Task ReceiveLoopAsync(JellyClientConnection client, CancellationToken cancellationToken)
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
            await ProcessPayloadAsync(client, rawText, cancellationToken);
        }
    }

    private async Task ProcessPayloadAsync(JellyClientConnection client, string rawText, CancellationToken cancellationToken)
    {
        JellyClientPayload? payload;
        try
        {
            payload = JsonSerializer.Deserialize<JellyClientPayload>(rawText, JsonOptions);
        }
        catch (JsonException)
        {
            return;
        }

        if (payload is null || string.IsNullOrWhiteSpace(payload.Type))
        {
            return;
        }

        var targetRoom = !string.IsNullOrWhiteSpace(payload.Room) ? payload.Room : payload.Server;

        switch (payload.Type.Trim().ToLowerInvariant())
        {
            case "join":
                await _jellyService.HandleJoinAsync(client, payload.Nickname, targetRoom, payload.ClientType, cancellationToken);
                break;

            case "change_room":
            case "switch_server":
                await _jellyService.HandleChangeRoomAsync(client, targetRoom, cancellationToken);
                break;

            case "ready_vote":
                var readyRes = await _jellyService.HandleReadyVoteAsync(client.Id, payload.Ready ?? true, cancellationToken);
                if (!readyRes.Ok)
                {
                    await _jellyService.SendErrorAsync(client, readyRes.Message, cancellationToken);
                }
                break;

            case "vote_mode":
                var voteRes = await _jellyService.HandleVoteModeAsync(client.Id, payload.ModeId, cancellationToken);
                if (!voteRes.Ok)
                {
                    await _jellyService.SendErrorAsync(client, voteRes.Message, cancellationToken);
                }
                break;

            case "force_start":
                if (!string.IsNullOrWhiteSpace(targetRoom))
                {
                    await _jellyService.ForceStartRoomAsync(targetRoom, cancellationToken);
                }
                break;

            case "state":
                _jellyService.UpdatePlayerState(client.Id, payload);
                break;

            case "jelly_eat":
                _jellyService.HandleJellyEat(client.Id, payload.X, payload.Y, payload.Z, cancellationToken);
                break;

            case "survival_fall":
                await _jellyService.HandleSurvivalFallAsync(client.Id, cancellationToken);
                break;

            case "survival_eat_jelly":
                await _jellyService.HandleSurvivalEatJellyAsync(client.Id, payload.JellyId, cancellationToken);
                break;

            case "cleared":
                await _jellyService.HandlePlayerClearedAsync(client.Id, payload.Stars, payload.ClearTime, cancellationToken);
                break;

            case "restart":
                await _jellyService.HandleRestartAsync(client.Id, cancellationToken);
                break;

            case "chat":
                await _jellyService.HandleChatAsync(client.Id, payload.Content, cancellationToken);
                break;

            case "ping":
                await _jellyService.SendPongAsync(client, payload.ClientTimeMs, cancellationToken);
                break;
        }
    }
}
