using System.Text.Json.Serialization;

namespace WebsocketServer.Models;

/// <summary>
/// 클라이언트 -> 게임 서버 입력/제어 메시지
/// </summary>
public sealed class GameClientPayload
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("nickname")]
    public string? Nickname { get; set; }

    [JsonPropertyName("color")]
    public string? Color { get; set; }

    /// <summary>이동 방향 X (-1.0 ~ 1.0)</summary>
    [JsonPropertyName("dx")]
    public float Dx { get; set; }

    /// <summary>이동 방향 Y (-1.0 ~ 1.0)</summary>
    [JsonPropertyName("dy")]
    public float Dy { get; set; }

    [JsonPropertyName("content")]
    public string? Content { get; set; }
}

/// <summary>
/// 서버 -> 클라이언트 게임 메시지 (상태 스냅샷, 이벤트, 채팅)
/// </summary>
public sealed class GameServerMessage
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("playerId")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PlayerId { get; set; }

    [JsonPropertyName("worldWidth")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public float? WorldWidth { get; set; }

    [JsonPropertyName("worldHeight")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public float? WorldHeight { get; set; }

    [JsonPropertyName("players")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<PlayerSnapshot>? Players { get; set; }

    [JsonPropertyName("squares")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<SquareSnapshot>? Squares { get; set; }

    [JsonPropertyName("leaderboard")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyList<LeaderboardEntry>? Leaderboard { get; set; }

    [JsonPropertyName("sender")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Sender { get; set; }

    [JsonPropertyName("color")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Color { get; set; }

    [JsonPropertyName("content")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Content { get; set; }

    [JsonPropertyName("killer")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Killer { get; set; }

    [JsonPropertyName("finalMass")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? FinalMass { get; set; }

    [JsonPropertyName("kills")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Kills { get; set; }

    [JsonPropertyName("timestamp")]
    public DateTimeOffset Timestamp { get; set; } = DateTimeOffset.UtcNow;
}

public sealed record PlayerSnapshot(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("x")] float X,
    [property: JsonPropertyName("y")] float Y,
    [property: JsonPropertyName("r")] float Radius,
    [property: JsonPropertyName("mass")] int Mass,
    [property: JsonPropertyName("color")] string Color,
    [property: JsonPropertyName("kills")] int Kills,
    [property: JsonPropertyName("shield")] bool Shield);

public sealed record SquareSnapshot(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("x")] float X,
    [property: JsonPropertyName("y")] float Y,
    [property: JsonPropertyName("s")] float Size,
    [property: JsonPropertyName("a")] float Angle,
    [property: JsonPropertyName("color")] string Color);

public sealed record LeaderboardEntry(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("mass")] int Mass,
    [property: JsonPropertyName("kills")] int Kills,
    [property: JsonPropertyName("color")] string Color);
