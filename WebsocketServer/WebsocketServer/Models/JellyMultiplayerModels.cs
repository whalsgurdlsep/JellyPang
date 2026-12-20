using System.Text.Json.Serialization;

namespace WebsocketServer.Models;

/// <summary>
/// 지원되는 게임 모드 정의 (추후 모드 추가 시 레지스트리에만 추가하면 API/투표/룰렛 자동 반영)
/// </summary>
public sealed record GameModeDefinition(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("index")] int Index,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("shortName")] string ShortName,
    [property: JsonPropertyName("description")] string Description,
    [property: JsonPropertyName("icon")] string Icon,
    [property: JsonPropertyName("accentColor")] string AccentColor);

/// <summary>
/// 룰렛에 들어가는 개별 투표권 티켓
/// </summary>
public sealed record RouletteTicket(
    [property: JsonPropertyName("playerId")] string PlayerId,
    [property: JsonPropertyName("playerName")] string PlayerName,
    [property: JsonPropertyName("modeId")] string ModeId,
    [property: JsonPropertyName("modeName")] string ModeName,
    [property: JsonPropertyName("icon")] string Icon,
    [property: JsonPropertyName("accentColor")] string AccentColor);

/// <summary>
/// REST API: 새 방 생성 요청
/// </summary>
public sealed class CreateRoomRequest
{
    [JsonPropertyName("roomId")]
    public string? RoomId { get; set; }

    [JsonPropertyName("label")]
    public string? Label { get; set; }

    [JsonPropertyName("waitSeconds")]
    public int? WaitSeconds { get; set; }
}

/// <summary>
/// REST API: 모드 투표 요청
/// </summary>
public sealed class VoteModeRequest
{
    [JsonPropertyName("playerId")]
    public string PlayerId { get; set; } = string.Empty;

    [JsonPropertyName("modeId")]
    public string ModeId { get; set; } = string.Empty;
}

/// <summary>
/// REST API: 대기실 시작 준비(투표하자) 토글 요청
/// </summary>
public sealed class ReadyVoteRequest
{
    [JsonPropertyName("playerId")]
    public string PlayerId { get; set; } = string.Empty;

    [JsonPropertyName("ready")]
    public bool Ready { get; set; } = true;
}

/// <summary>
/// 통합 Jelly 게임 + 채팅 클라이언트 -> 서버 WebSocket 메시지
/// </summary>
public sealed class JellyClientPayload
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
    /// "game" (기본, 3D 무대 참가) 또는 "chat" (채팅 전용 참가)
    /// </summary>
    [JsonPropertyName("clientType")]
    public string? ClientType { get; set; }

    /// <summary>
    /// 모드 투표 시 선택한 모드 ID ("classic", "eat_battle" 등)
    /// </summary>
    [JsonPropertyName("modeId")]
    public string? ModeId { get; set; }

    /// <summary>
    /// 대기실 투표 시작 동의 여부 (ready_vote)
    /// </summary>
    [JsonPropertyName("ready")]
    public bool? Ready { get; set; }

    /// <summary>
    /// 클라이언트 시간 동기화용 타임스탬프 (ping/pong)
    /// </summary>
    [JsonPropertyName("clientTimeMs")]
    public long? ClientTimeMs { get; set; }

    // 플레이어 상태 동기화 필드
    [JsonPropertyName("x")]
    public float X { get; set; }

    [JsonPropertyName("y")]
    public float Y { get; set; }

    [JsonPropertyName("z")]
    public float Z { get; set; }

    [JsonPropertyName("yaw")]
    public float Yaw { get; set; }

    [JsonPropertyName("scale")]
    public float Scale { get; set; } = 2f;

    [JsonPropertyName("scaleLevel")]
    public int ScaleLevel { get; set; } = 1;

    [JsonPropertyName("r")]
    public int R { get; set; } = 255;

    [JsonPropertyName("g")]
    public int G { get; set; } = 255;

    [JsonPropertyName("b")]
    public int B { get; set; } = 255;

    [JsonPropertyName("anim")]
    public string? Anim { get; set; }

    [JsonPropertyName("score")]
    public int Score { get; set; }

    [JsonPropertyName("cleared")]
    public bool Cleared { get; set; }

    // 클리어/채팅/젤리 먹기용 필드
    [JsonPropertyName("stars")]
    public int Stars { get; set; }

    [JsonPropertyName("clearTime")]
    public float ClearTime { get; set; }

    [JsonPropertyName("content")]
    public string? Content { get; set; }
}

/// <summary>
/// 통합 서버 -> 클라이언트 WebSocket 메시지 (게임 + 채팅 + 매치 라이프사이클 공통)
/// </summary>
public sealed class JellyServerMessage
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("code")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Code { get; set; }

    [JsonPropertyName("playerId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PlayerId { get; set; }

    [JsonPropertyName("senderId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SenderId { get; set; }

    [JsonPropertyName("room")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Room { get; set; }

    [JsonPropertyName("serverLabel")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ServerLabel { get; set; }

    [JsonPropertyName("clientType")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? ClientType { get; set; }

    [JsonPropertyName("targetColor")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? TargetColor { get; set; }

    [JsonPropertyName("targetScaleLevel")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? TargetScaleLevel { get; set; }

    // 서버 시간 & 매치 단계 정보
    [JsonPropertyName("serverTimeMs")]
    public long ServerTimeMs { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    [JsonPropertyName("clientTimeMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? ClientTimeMs { get; set; }

    [JsonPropertyName("phase")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Phase { get; set; } // waiting | voting | roulette | countdown | playing | ended

    [JsonPropertyName("phaseEndsAtMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? PhaseEndsAtMs { get; set; }

    [JsonPropertyName("matchStartedAtMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? MatchStartedAtMs { get; set; }

    [JsonPropertyName("matchEndsAtMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? MatchEndsAtMs { get; set; }

    [JsonPropertyName("selectedModeId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? SelectedModeId { get; set; }

    [JsonPropertyName("selectedMode")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public GameModeDefinition? SelectedMode { get; set; }

    [JsonPropertyName("modes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<GameModeDefinition>? Modes { get; set; }

    [JsonPropertyName("votes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, int>? Votes { get; set; }

    [JsonPropertyName("playerVotes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, string>? PlayerVotes { get; set; }

    [JsonPropertyName("rouletteTickets")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RouletteTicket>? RouletteTickets { get; set; }

    [JsonPropertyName("winningTicketIndex")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? WinningTicketIndex { get; set; }

    // 대기실 과반수 시작 준비(투표하자) 정보
    [JsonPropertyName("minPlayers")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? MinPlayers { get; set; }

    [JsonPropertyName("readyCount")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? ReadyCount { get; set; }

    [JsonPropertyName("requiredMajority")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? RequiredMajority { get; set; }

    [JsonPropertyName("readyPlayerIds")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<string>? ReadyPlayerIds { get; set; }

    // 모드 2 (잡아먹기 배틀) 이벤트 필드
    [JsonPropertyName("killerId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? KillerId { get; set; }

    [JsonPropertyName("killerName")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? KillerName { get; set; }

    [JsonPropertyName("victimId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? VictimId { get; set; }

    [JsonPropertyName("victimName")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? VictimName { get; set; }

    [JsonPropertyName("killerKills")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? KillerKills { get; set; }

    [JsonPropertyName("respawnAtMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? RespawnAtMs { get; set; }

    [JsonPropertyName("shieldUntilMs")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public long? ShieldUntilMs { get; set; }

    [JsonPropertyName("players")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<JellyPlayerState>? Players { get; set; }

    [JsonPropertyName("users")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<UserInfo>? Users { get; set; }

    [JsonPropertyName("rooms")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<RoomInfo>? Rooms { get; set; }

    [JsonPropertyName("servers")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<JellyServerStageInfo>? Servers { get; set; }

    [JsonPropertyName("sender")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Sender { get; set; }

    [JsonPropertyName("content")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Content { get; set; }

    [JsonPropertyName("x")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public float? X { get; set; }

    [JsonPropertyName("y")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public float? Y { get; set; }

    [JsonPropertyName("z")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public float? Z { get; set; }

    [JsonPropertyName("rank")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Rank { get; set; }

    [JsonPropertyName("stars")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Stars { get; set; }

    [JsonPropertyName("timestamp")]
    public DateTimeOffset Timestamp { get; set; } = DateTimeOffset.UtcNow;
}

public sealed record JellyPlayerState(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("x")] float X,
    [property: JsonPropertyName("y")] float Y,
    [property: JsonPropertyName("z")] float Z,
    [property: JsonPropertyName("yaw")] float Yaw,
    [property: JsonPropertyName("scale")] float Scale,
    [property: JsonPropertyName("scaleLevel")] int ScaleLevel,
    [property: JsonPropertyName("r")] int R,
    [property: JsonPropertyName("g")] int G,
    [property: JsonPropertyName("b")] int B,
    [property: JsonPropertyName("anim")] string Anim,
    [property: JsonPropertyName("score")] int Score,
    [property: JsonPropertyName("cleared")] bool Cleared,
    [property: JsonPropertyName("clearRank")] int ClearRank,
    [property: JsonPropertyName("kills")] int Kills = 0,
    [property: JsonPropertyName("deaths")] int Deaths = 0,
    [property: JsonPropertyName("eatenUntilMs")] long EatenUntilMs = 0,
    [property: JsonPropertyName("shieldUntilMs")] long ShieldUntilMs = 0,
    [property: JsonPropertyName("votedModeId")] string? VotedModeId = null,
    [property: JsonPropertyName("isReady")] bool IsReady = false);

public sealed record JellyServerStageInfo(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("label")] string Label,
    [property: JsonPropertyName("gamePlayers")] int GamePlayers,
    [property: JsonPropertyName("chatUsers")] int ChatUsers,
    [property: JsonPropertyName("totalUsers")] int TotalUsers,
    [property: JsonPropertyName("targetColor")] string TargetColor,
    [property: JsonPropertyName("targetScaleLevel")] int TargetScaleLevel,
    [property: JsonPropertyName("clearedCount")] int ClearedCount,
    [property: JsonPropertyName("isDefault")] bool IsDefault,
    [property: JsonPropertyName("phase")] string Phase = "waiting",
    [property: JsonPropertyName("joinable")] bool Joinable = true,
    [property: JsonPropertyName("phaseEndsAtMs")] long? PhaseEndsAtMs = null,
    [property: JsonPropertyName("selectedModeId")] string? SelectedModeId = null,
    [property: JsonPropertyName("selectedModeName")] string? SelectedModeName = null,
    [property: JsonPropertyName("matchStartedAtMs")] long? MatchStartedAtMs = null,
    [property: JsonPropertyName("matchEndsAtMs")] long? MatchEndsAtMs = null,
    [property: JsonPropertyName("readyCount")] int ReadyCount = 0,
    [property: JsonPropertyName("requiredMajority")] int RequiredMajority = 2);
