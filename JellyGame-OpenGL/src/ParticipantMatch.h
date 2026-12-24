#pragma once

#include "ConnectionRouter.h"
#include "HostSelection.h"

#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace JellyServer {
// A match that one of its players judges. The server starts no world for it. It passes the inputs of the
// others to the judge and the judge's states and events to the others, and makes sure that nobody speaks
// for someone else and that the result fits the last state. It has no sockets, threads or clock.
class ParticipantMatch {
public:
    using Json = StageAsset::Json;

    struct Final {
        Json state, result;
    };

    ParticipantMatch(JellyCore::MatchConfig config, std::string judgeId,
        const std::vector<MatchPlan::Player>& players, RelayLimits limits);

    const std::string& JudgeId() const { return judgeId; }
    // The judge's report that its world is ready also stands for the world of the match.
    bool ConfirmsWorld(const Json& worldReady) const;
    void Start(TimePoint startAt);
    void RemovePlayer(const std::string& playerId);
    // A new connection continues after the last state, which can be behind the inputs already passed on.
    void PlayerReturned(const std::string& playerId) { sequences.erase(playerId); }

    // These throw a JSON or argument exception if the message is malformed.
    // The input for the judge, or nothing if it comes too late or was already passed on.
    std::optional<Json> PassInput(const std::string& playerId, const Json& message, TimePoint received, TimePoint now);
    // A state or event of the judge for the others, or nothing.
    std::optional<Json> PassOutput(const Json& message, TimePoint now);
    // The end of the match, once the judge has sent the same result with the last state and by itself.
    std::optional<Final> ReceiveResult(const Json& message);
    // False if the judge has just been asked for a full state.
    bool PassStateRequest(TimePoint now);
    // Counts a message that only the judge, or only the others, may send.
    void Refuse(const std::string& reason) { ++refused[reason]; }

    // When the judge must have sent something new.
    std::optional<TimePoint> Deadline() const { return deadline; }
    // Why the match cannot go on. Empty while everything is fine.
    std::string Failure(TimePoint now) const;
    std::string Summary() const;

private:
    const JellyCore::MatchConfig config;
    const std::string judgeId;
    const RelayLimits limits;
    std::set<std::string> roster, present;
    std::map<std::string, JellyCore::Counter> sequences;
    StageFive::SnapshotAssembler assembler;
    JellyCore::ReceiveHistory history;
    struct LastState {
        Json message;
        JellyCore::WorldSnapshot snapshot;
    };
    std::optional<LastState> lastState;
    std::optional<TimePoint> deadline, nextRequest;
    bool started = false, mismatch = false;

    // For the server log.
    std::optional<JellyCore::Counter> firstTick;
    JellyCore::Counter lastTick = 0;
    int states = 0, inputs = 0;
    std::map<std::string, int> refused;
};
}
