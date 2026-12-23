using System.Text.Json;
using System.Text.Json.Serialization;

namespace WebsocketServer.Models;

/// <summary>
/// REST API: 새 방 생성 요청
/// </summary>
public sealed class CreateRoomRequest
{
    [JsonPropertyName("roomId")]
    public string? RoomId { get; set; }

    [JsonPropertyName("label")]
    public string? Label { get; set; }
}

/// <summary>
/// 클라이언트 -> 에코/릴레이 서버 WebSocket 메시지
/// </summary>
public sealed class RelayClientEnvelope
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("nickname")]
    public string? Nickname { get; set; }

    [JsonPropertyName("room")]
    public string? Room { get; set; }

    [JsonPropertyName("server")]
    public string? Server { get; set; }

    /// <summary>
    /// "game" (기본, 방장 선출 대상) 또는 "chat" (채팅 전용 참가)
    /// </summary>
    [JsonPropertyName("clientType")]
    public string? ClientType { get; set; }

    /// <summary>
    /// 재접속 식별용 세션 토큰 (브라우저 탭 단위)
    /// </summary>
    [JsonPropertyName("sessionToken")]
    public string? SessionToken { get; set; }

    /// <summary>
    /// relay 대상: "others" (기본) | "all" | "host" | 특정 clientId
    /// </summary>
    [JsonPropertyName("target")]
    public string? Target { get; set; }

    /// <summary>
    /// relay 시 채팅 전용 클라이언트에도 전달할지 여부
    /// </summary>
    [JsonPropertyName("includeChat")]
    public bool IncludeChat { get; set; }

    /// <summary>
    /// 느린 클라이언트의 전송 버퍼가 바쁠 때 드롭할지 여부 (고빈도 state/snapshot용)
    /// </summary>
    [JsonPropertyName("dropIfBusy")]
    public bool DropIfBusy { get; set; }

    /// <summary>
    /// 서버가 해석하지 않고 그대로 전달하는 임의 JSON 페이로드
    /// </summary>
    [JsonPropertyName("payload")]
    public JsonElement? Payload { get; set; }

    /// <summary>
    /// room_meta 전용: 방 입장 잠금 여부 (호스트만 변경 가능)
    /// </summary>
    [JsonPropertyName("locked")]
    public bool? Locked { get; set; }

    /// <summary>
    /// room_meta 전용: 서버가 해석하지 않는 방 메타데이터 (호스트만 변경 가능)
    /// </summary>
    [JsonPropertyName("meta")]
    public JsonElement? Meta { get; set; }

    /// <summary>
    /// chat 메시지 본문
    /// </summary>
    [JsonPropertyName("content")]
    public string? Content { get; set; }

    /// <summary>
    /// ping/pong 시계 동기화용 타임스탬프
    /// </summary>
    [JsonPropertyName("clientTimeMs")]
    public long? ClientTimeMs { get; set; }

    /// <summary>
    /// qa_log 전용: 이벤트 이름 (예: player_disconnected, player_rejoined)
    /// </summary>
    [JsonPropertyName("event")]
    public string? Event { get; set; }

    /// <summary>
    /// qa_log 전용: 서버가 해석하지 않는 임의 이벤트 데이터
    /// </summary>
    [JsonPropertyName("data")]
    public JsonElement? Data { get; set; }
}

/// <summary>
/// 에코/릴레이 서버 -> 클라이언트 WebSocket 메시지
/// </summary>
public sealed class RelayServerMessage
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("code")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Code { get; set; }

    [JsonPropertyName("clientId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ClientId { get; set; }

    [JsonPropertyName("senderId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SenderId { get; set; }

    [JsonPropertyName("sender")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Sender { get; set; }

    [JsonPropertyName("clientType")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ClientType { get; set; }

    [JsonPropertyName("room")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Room { get; set; }

    [JsonPropertyName("roomLabel")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? RoomLabel { get; set; }

    [JsonPropertyName("hostId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? HostId { get; set; }

    [JsonPropertyName("previousHostId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PreviousHostId { get; set; }

    [JsonPropertyName("isHost")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? IsHost { get; set; }

    [JsonPropertyName("rejoined")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Rejoined { get; set; }

    [JsonPropertyName("locked")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Locked { get; set; }

    [JsonPropertyName("meta")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public JsonElement? Meta { get; set; }

    [JsonPropertyName("payload")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public JsonElement? Payload { get; set; }

    [JsonPropertyName("peer")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public RelayPeerInfo? Peer { get; set; }

    [JsonPropertyName("peers")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RelayPeerInfo>? Peers { get; set; }

    [JsonPropertyName("users")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RelayUserInfo>? Users { get; set; }

    [JsonPropertyName("rooms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RelayRoomSummary>? Rooms { get; set; }

    [JsonPropertyName("servers")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RelayRoomSummary>? Servers { get; set; }

    [JsonPropertyName("content")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Content { get; set; }

    [JsonPropertyName("serverTimeMs")]
    public long ServerTimeMs { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    [JsonPropertyName("clientTimeMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? ClientTimeMs { get; set; }

    [JsonPropertyName("timestamp")]
    public DateTimeOffset Timestamp { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>
/// 방 내 접속 피어 정보
/// </summary>
public sealed record RelayPeerInfo(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("nickname")] string Nickname,
    [property: JsonPropertyName("clientType")] string ClientType,
    [property: JsonPropertyName("isHost")] bool IsHost,
    [property: JsonPropertyName("joinedOrder")] long JoinedOrder,
    [property: JsonPropertyName("sessionToken")] [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SessionToken = null);

/// <summary>
/// chat.html 호환용 사용자 표시 정보
/// </summary>
public sealed record RelayUserInfo(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("nickname")] string Nickname,
    [property: JsonPropertyName("clientType")] string ClientType,
    [property: JsonPropertyName("isHost")] bool IsHost);

/// <summary>
/// 방 목록 요약 정보 (게임 로직 없이 방 상태와 불투명 meta만 노출)
/// </summary>
public sealed record RelayRoomSummary(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("label")] string Label,
    [property: JsonPropertyName("isDefault")] bool IsDefault,
    [property: JsonPropertyName("locked")] bool Locked,
    [property: JsonPropertyName("joinable")] bool Joinable,
    [property: JsonPropertyName("hostId")] string? HostId,
    [property: JsonPropertyName("gamePlayers")] int GamePlayers,
    [property: JsonPropertyName("chatUsers")] int ChatUsers,
    [property: JsonPropertyName("userCount")] int UserCount,
    [property: JsonPropertyName("meta")] JsonElement? Meta);
