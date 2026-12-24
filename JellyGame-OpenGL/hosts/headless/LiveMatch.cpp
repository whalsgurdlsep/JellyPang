#include "ControlPipe.h"

#include <algorithm>
#include <deque>
#include <iostream>

namespace JellyCore::Headless {
namespace {
using namespace std::chrono_literals;
using Clock = ControlPipe::Clock;
using Time = Clock::time_point;
constexpr auto inputLifetime = 300ms;
constexpr auto setupTimeout = 30s;
constexpr auto snapshotInterval = 50ms;
constexpr std::size_t queueCapacity = 256;

struct Command {
    Time received;
    std::string sender;
    PlayerInput input;
};

struct Participant {
    Counter sequence = 0;
    std::optional<Time> movementUntil;
};

Time StartTime(const Json& message, Time received)
{
    if (!message.contains("startAtMs") && !message.contains("serverTimeMs")) {
        return received;
    }
    const auto server = ReadCounter(message.at("serverTimeMs"));
    const auto start = ReadCounter(message.at("startAtMs"));
    if (start > server + 60000) {
        throw Failure(ExitCode::InvalidRequest, "Start exceeds scheduling window");
    }
    // Only the difference belongs on the local steady clock. Never compare wall clocks.
    return received + std::chrono::milliseconds(start > server ? start - server : 0);
}

class LiveMatch {
public:
    explicit LiveMatch(ControlPipe& pipe) : pipe(pipe) {}

    void Run(const StageAsset::ContentSource& content)
    {
        const auto deadline = Clock::now() + setupTimeout;
        while (Clock::now() < deadline) {
            const auto init = pipe.Receive();
            if (!init) {
                pipe.Wait(deadline);
                continue;
            }
            generation = ReadCounter(init->at("hostGeneration"));
            matchId = init->at("matchId").get<std::string>();
            if (init->at("type") != "match_init" || !generation || matchId.empty()) {
                throw Failure(ExitCode::InvalidRequest, "Expected match_init with identity");
            }
            auto match = Prepare(content, *init);
            const Emit emit = [&](Json data) {
                data["hostGeneration"] = generation;
                pipe.Send(data);
            };
            pipe.Send(Status("host_ready"));
            Play(match, emit, *init);
            return;
        }
        throw Failure(ExitCode::Timeout, "Missing initialization");
    }

private:
    Json Status(const char* type) const
    {
        return {{"type", type}, {"version", 1}, {"matchId", matchId}, {"hostGeneration", generation}};
    }

    [[noreturn]] void Reject(ExitCode code, const char* detail)
    {
        const char* reason = "invalid_request";
        if (code == ExitCode::VersionMismatch) {
            reason = "version_mismatch";
        } else if (code == ExitCode::MapError) {
            reason = "map_error";
        }
        auto failure = Status("host_failed");
        failure.update({{"reason", reason}, {"exitCode", static_cast<int>(code)}});
        pipe.Send(failure);
        pipe.Finish();
        // Keep diagnostics (including asset paths) out of the wire response.
        throw Failure(code, detail);
    }

    HeadlessMatch Prepare(const StageAsset::ContentSource& content, const Json& init)
    {
        try {
            RequireVersion(init);
            const auto& players = init.at("participants");
            if (init.at("config").at("matchId") != matchId || !players.is_array() || players.size() < 2) {
                throw Failure(ExitCode::InvalidRequest, "Invalid live match identity or roster");
            }
            for (const auto& player : players) {
                participants.try_emplace(player.at("id").get<std::string>());
            }
            return HeadlessMatch(content, init);
        } catch (const Failure& error) {
            Reject(error.code, error.what());
        } catch (const Json::exception& error) {
            Reject(ExitCode::InvalidRequest, error.what());
        } catch (const std::invalid_argument& error) {
            Reject(ExitCode::InvalidRequest, error.what());
        }
    }

    void Receive(const Json& message, const Json& init, Time received)
    {
        if (message.at("type") == "player_input") {
            QueueInput(message, received);
            return;
        }
        if (message.at("matchId") != matchId || ReadCounter(message.at("hostGeneration")) != generation) {
            ++discarded;
            return;
        }
        RequireVersion(message);
        if (message.at("type") == "match_abort") {
            auto stopped = Status("host_stopped");
            stopped.update({{"reason", "aborted"}, {"tick", tick}});
            pipe.Send(stopped);
            pipe.Finish();
            throw Failure(ExitCode::Aborted, "Server aborted match");
        }
        if (message.at("type") == "match_start") {
            if (!start) {
                start = StartTime(message, received);
            }
        } else if (message == init) {
            pipe.Send(Status("host_ready"));
        } else {
            throw Failure(ExitCode::InvalidRequest, "Unknown or conflicting control command");
        }
    }

    void Play(HeadlessMatch& match, const Emit& emit, const Json& init)
    {
        const auto period = std::chrono::duration_cast<Clock::duration>(
            std::chrono::duration<double>(match.Config().fixedSeconds));
        if (period <= Clock::duration::zero()) {
            throw Failure(ExitCode::MapError, "Unsupported fixed step");
        }
        const auto deadline = Clock::now() + setupTimeout;
        auto nextTick = deadline;
        auto nextSnapshot = deadline;
        bool playing = false;
        for (;;) {
            // Bound decoding work so even a continuously readable pipe yields to physics.
            int packets = 0;
            for (; packets < 64; ++packets) {
                const auto message = pipe.Receive();
                if (!message) {
                    break;
                }
                Receive(*message, init, Clock::now());
            }
            const auto now = Clock::now();
            if (!start && now >= deadline) {
                throw Failure(ExitCode::Timeout, "Missing start approval");
            }
            if (!playing && start && now >= *start) {
                match.Start(emit);
                playing = true;
                nextTick = *start + period;
                nextSnapshot = *start + snapshotInterval;
            }
            if (playing && now >= nextTick) {
                const auto late = now - nextTick;
                consecutiveLate = late >= period ? consecutiveLate + 1 : 0;
                maxConsecutiveLate = std::max(maxConsecutiveLate, consecutiveLate);
                worstDelay = std::max(worstDelay, late);
                ApplyInputs(match, now);
                const bool publish = nextTick >= nextSnapshot;
                if (publish) {
                    nextSnapshot += snapshotInterval;
                }
                nextTick += period;
                ++tick;
                if (match.Step(emit, publish)) {
                    pipe.Finish();
                    std::cerr << "peakQueue=" << peakQueue << " discarded=" << discarded << " expired=" << expired
                              << " maxConsecutiveLate=" << maxConsecutiveLate << " maxDelayUs="
                              << std::chrono::duration_cast<std::chrono::microseconds>(worstDelay).count() << '\n';
                    return;
                }
            }
            const auto wake = playing ? nextTick : start.value_or(deadline);
            pipe.Wait(packets == 64 ? now : wake);
        }
    }

    void QueueInput(const Json& message, Time received)
    {
        if (!start || received < *start || pending.size() >= queueCapacity ||
            !message.contains("hostGeneration") || !message.at("hostGeneration").is_number_integer() ||
            message.at("hostGeneration") != generation || !message.contains("matchId") ||
            message.at("matchId") != matchId) {
            ++discarded;
            return;
        }
        try {
            const auto sender = message.at("senderId").get<std::string>();
            const auto found = participants.find(sender);
            const auto input = ReadInput(message);
            if (found == participants.end() || input.sequence <= found->second.sequence) {
                ++discarded;
                return;
            }
            // GameCore retains the jump ID across newer movement packets and input expiration.
            found->second.sequence = input.sequence;
            pending.push_back({received, sender, input});
            peakQueue = std::max(peakQueue, pending.size());
        } catch (const Json::exception&) {
            ++discarded;
        } catch (const std::invalid_argument&) {
            ++discarded;
        }
    }

    void ApplyInputs(HeadlessMatch& match, Time now)
    {
        for (const auto& command : pending) {
            if (now - command.received >= inputLifetime || !match.Submit(command.sender, command.input)) {
                ++discarded;
                continue;
            }
            participants.at(command.sender).movementUntil = command.received + inputLifetime;
        }
        pending.clear();
        for (auto& [id, player] : participants) {
            if (player.movementUntil && now >= *player.movementUntil) {
                match.Expire(id);
                ++expired;
                player.movementUntil.reset();
            }
        }
    }

    ControlPipe& pipe;
    std::string matchId;
    std::optional<Time> start;
    Counter generation = 0, tick = 0, discarded = 0, expired = 0, consecutiveLate = 0, maxConsecutiveLate = 0;
    Clock::duration worstDelay{};
    std::size_t peakQueue = 0;
    std::deque<Command> pending;
    std::map<std::string, Participant> participants;
};
}

void RunLive(const StageAsset::ContentSource& content)
{
    ControlPipe pipe;
    LiveMatch(pipe).Run(content);
}
}
