using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using WebsocketServer.Models;
using WebsocketServer.Services;

namespace WebsocketServer.Handlers;

/// <summary>
/// 실시간 멀티플레이어 게임 WebSocket 엔드포인트(/ws/game) 핸들러입니다.
/// </summary>
public sealed class GameWebSocketHandler
{
    private const int ReceiveBufferSize = 4096;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly GameEngineService _gameEngine;
    private readonly ILogger<GameWebSocketHandler> _logger;
    private readonly int _maxMessageSizeBytes;

    public GameWebSocketHandler(
        GameEngineService gameEngine,
        IConfiguration configuration,
        ILogger<GameWebSocketHandler> logger)
    {
        _gameEngine = gameEngine;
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
        var client = _gameEngine.AddConnection(webSocket);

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
            _logger.LogDebug(ex, "Game WebSocket error on client {ClientId}", client.Id);
        }
        finally
        {
            await _gameEngine.RemoveConnectionAsync(client.Id);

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

    private async Task ReceiveLoopAsync(GameClientConnection client, CancellationToken cancellationToken)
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

    private async Task ProcessPayloadAsync(GameClientConnection client, string rawText, CancellationToken cancellationToken)
    {
        GameClientPayload? payload;
        try
        {
            payload = JsonSerializer.Deserialize<GameClientPayload>(rawText, JsonOptions);
        }
        catch (JsonException)
        {
            return;
        }

        if (payload is null || string.IsNullOrWhiteSpace(payload.Type))
        {
            return;
        }

        switch (payload.Type.Trim().ToLowerInvariant())
        {
            case "join":
            case "respawn":
                await _gameEngine.JoinOrRespawnAsync(client, payload.Nickname, payload.Color, cancellationToken);
                break;

            case "input":
                _gameEngine.UpdateInput(client.Id, payload.Dx, payload.Dy);
                break;

            case "chat":
                await _gameEngine.BroadcastChatAsync(client.Id, payload.Content, cancellationToken);
                break;

            case "ping":
                await _gameEngine.SendPongAsync(client, cancellationToken);
                break;
        }
    }
}
