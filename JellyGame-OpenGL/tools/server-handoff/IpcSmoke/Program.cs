using System.Buffers.Binary;
using System.Diagnostics;
using System.Text;
using System.Text.Json;

// 압축을 푼 폴더를 인자로 받는다. 각 사례는 새 자식 프로세스를 사용한다.
var root = Path.GetFullPath(args.Length == 0 ? "." : args[0]);
var executable = Path.Combine(root, OperatingSystem.IsWindows()
    ? "windows-x64/JellyGameHeadless.exe" : "linux-x86_64/JellyGameHeadless");

await RunCaseAsync("live", 0);
await RunCaseAsync("abort", 7);
await RunCaseAsync("rejected", 5);

async Task RunCaseAsync(string name, int expectedExit)
{
    var lines = await File.ReadAllLinesAsync(Path.Combine(root, "examples", $"{name}-input.jsonl"));
    using var init = JsonDocument.Parse(lines[0]);
    var matchId = init.RootElement.GetProperty("matchId").GetString();
    var generation = init.RootElement.GetProperty("hostGeneration").GetInt64();
    var start = new ProcessStartInfo(executable)
    {
        UseShellExecute = false,
        RedirectStandardInput = true,
        StandardInputEncoding = new UTF8Encoding(false),
        RedirectStandardOutput = true,
        RedirectStandardError = true,
        ArgumentList = { "--live", Path.Combine(root, "content") }
    };
    using var host = Process.Start(start) ?? throw new InvalidOperationException(executable);
    // 짧은 시험의 진단만 메모리에 모은다. 서비스에서는 로그를 계속 읽고 보관량을 제한한다.
    var diagnostics = host.StandardError.ReadToEndAsync();
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
    var token = timeout.Token;
    // 파이프 읽기 자체가 취소되지 않는 환경에서도 자식 종료로 대기를 해제한다.
    using var registration = token.Register(StopHost);
    void StopHost()
    {
        try { if (!host.HasExited) host.Kill(); }
        catch (InvalidOperationException) { /* 이미 종료됨 */ }
    }

    try
    {
        var input = host.StandardInput.BaseStream;
        var output = host.StandardOutput.BaseStream;
        var ready = false;
        var lastTick = -1;
        string? terminal = null;
        await WriteFrameAsync(input, lines[0], token);
        // stdin은 경기가 끝날 때까지 열어 두고 stdout은 EOF까지 소비한다.
        while (await ReadFrameAsync(output, token) is JsonElement message)
        {
            var type = message.GetProperty("type").GetString();
            Check(terminal == null, "종료 메시지 이후 추가 출력");
            Check(message.GetProperty("version").GetInt32() == 1 &&
                  message.GetProperty("matchId").GetString() == matchId &&
                  message.GetProperty("hostGeneration").GetInt64() == generation, "경기 식별자 오류");
            switch (type)
            {
                case "host_ready":
                    Check(!ready && name != "rejected", "예상하지 않은 준비 응답");
                    ready = true;
                    await WriteFrameAsync(input, lines[1], token); // match_start
                    if (name == "abort")
                        await WriteFrameAsync(input, lines[2], token); // 예약 시각 전 중단
                    break;
                case "world_snapshot":
                    var tick = message.GetProperty("tick").GetInt32();
                    Check(ready && name == "live" && tick > lastTick, "상태 순서 오류");
                    if (lastTick == -1)
                    {
                        Check(tick == 0, "첫 상태 누락");
                        // 시작 전에 도착한 입력은 무시된다. 첫 상태를 받은 후 두 입력을 쓴다.
                        foreach (var line in lines.Skip(2))
                            await WriteFrameAsync(input, line, token);
                    }
                    lastTick = tick;
                    if (tick == 50)
                    {
                        var players = message.GetProperty("players").EnumerateArray()
                            .ToDictionary(player => player.GetProperty("id").GetString()!);
                        Check(players.Count == 2 && players["p1"].GetProperty("lastSequence").GetInt64() == 1 &&
                              players["p2"].GetProperty("lastSequence").GetInt64() == 1, "입력 반영 실패");
                    }
                    break;
                case "game_event":
                    Check(ready && name == "live", "예상하지 않은 이벤트");
                    break;
                case "match_result":
                    Check(name == "live" && lastTick == 50 && message.GetProperty("tick").GetInt32() == 50 &&
                          message.GetProperty("reason").GetString() == "timeout" &&
                          message.GetProperty("winnerId").GetString() == "p1", "시험 결과 불일치");
                    terminal = type;
                    break;
                case "host_stopped":
                    Check(ready && name == "abort" && message.GetProperty("reason").GetString() == "aborted" &&
                          message.GetProperty("tick").GetInt32() == 0, "중단 응답 불일치");
                    terminal = type;
                    break;
                case "host_failed":
                    Check(!ready && name == "rejected" && message.GetProperty("exitCode").GetInt32() == 5 &&
                          message.GetProperty("reason").GetString() == "version_mismatch", "거절 응답 불일치");
                    terminal = type;
                    break;
                default:
                    throw new InvalidDataException($"알 수 없는 메시지 {type}");
            }
        }
        await host.WaitForExitAsync(token);
        Check(terminal != null && host.ExitCode == expectedExit, $"{name} 종료 오류 (exit={host.ExitCode})");
        Console.WriteLine($"PASS {name} {terminal} exit={host.ExitCode}");
    }
    finally
    {
        StopHost();
        await host.WaitForExitAsync();
        var log = await diagnostics;
        if (log.Length > 0)
            Console.Error.Write(log);
    }
}

static async Task WriteFrameAsync(Stream stream, string json, CancellationToken token)
{
    var body = Encoding.UTF8.GetBytes(json);
    Check(body.Length is > 0 and <= 65_536, $"입력 바이트 수 오류 {body.Length}");
    var header = new byte[4];
    BinaryPrimitives.WriteUInt32BigEndian(header, (uint)body.Length);
    await stream.WriteAsync(header, token);
    await stream.WriteAsync(body, token);
    await stream.FlushAsync(token);
}

static async Task<JsonElement?> ReadFrameAsync(Stream stream, CancellationToken token)
{
    var header = new byte[4];
    if (await stream.ReadAsync(header.AsMemory(0, 1), token) == 0)
        return null; // 프레임 사이 EOF만 허용한다. 중간 EOF는 ReadExactlyAsync가 검출한다.
    await stream.ReadExactlyAsync(header.AsMemory(1), token);
    var length = BinaryPrimitives.ReadUInt32BigEndian(header);
    Check(length is > 0 and <= 1_048_576, $"출력 바이트 수 오류 {length}");
    var body = new byte[length];
    await stream.ReadExactlyAsync(body, token);
    using var document = JsonDocument.Parse(body);
    return document.RootElement.Clone();
}

static void Check(bool ok, string reason)
{
    if (!ok)
        throw new InvalidDataException(reason);
}
