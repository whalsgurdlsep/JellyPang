#pragma once

#include "HostSelection.h"
#include "MatchRunner.h"
#include "ParticipantMatch.h"

#include <future>
#include <memory>

namespace JellyServer {
// One message for a client. A large world state needs several frames that belong together.
struct OutgoingMessage {
    std::shared_ptr<const std::vector<std::string>> frames;
    // A newer world state makes this one worthless. Only such messages may be dropped.
    bool passing = false;
};

struct MatchOptions {
    double fixedSeconds = 0;
    // Replaces the time limit of the mode, for tests.
    std::optional<double> limitSeconds;
    HostPolicy hostPolicy = HostPolicy::Internal;
    RelayLimits relay;
};

std::int64_t WallMilliseconds();

// A room and its match in terms of client messages, without sockets. Either the server judges the match and
// every client is a guest, or one of the players judges it and the server passes the messages on.
// Calls must come from one thread.
class ServerRoom {
public:
    using Json = StageAsset::Json;

    struct Callbacks {
        std::function<void(const std::string& playerId, const OutgoingMessage&)> send;
        // Called from the match thread when Update() has something to collect.
        std::function<void()> wake;
        std::function<void(const std::string&)> log;
    };

    ServerRoom(RoomSettings settings, std::uint32_t seed, StageAsset::ContentSource content,
        MatchOptions options, Callbacks callbacks);

    JoinResult Join(const std::string& playerId, const std::string& name, TimePoint now, const std::string& session = {},
        const ClientInfo& client = {});
    void Leave(const std::string& playerId, TimePoint now);
    // The connection is gone. The player can come back to a running match, otherwise this is a departure.
    void Disconnected(const std::string& playerId, TimePoint now);
    // The player who may come back with this session, or an empty ID.
    std::string FindSession(const std::string& session) const;
    // Sends a member everything a new connection needs to continue. False if the member is gone.
    bool Rejoin(const std::string& playerId, TimePoint now, const ClientInfo& client = {});
    // Throws a JSON or argument exception if a known message is malformed. The room is unchanged then.
    void Receive(const std::string& playerId, const Json& message, TimePoint received, TimePoint now);
    void Update(TimePoint now);
    // Ends a running match for its clients before the server stops.
    void Close(const std::string& reason, TimePoint now);

    std::optional<TimePoint> Deadline() const;
    Json Summary() const;
    // Players see this name instead of the ID. An empty one shows the ID again.
    void Rename(const std::string& name) { label = name; }
    const std::string& Label() const { return label.empty() ? rules.Id() : label; }
    bool Empty() const { return rules.Members().empty(); }
    bool Loading() const { return rules.Phase() == RoomPhase::Loading; }
    // True once nothing of an earlier match is left, so destroying the room does not wait.
    bool Settled() const { return !match && stopping.empty(); }

private:
    struct Match {
        std::string id, mode;
        std::uint64_t generation = 0;
        // One of these judges the match. The runner is this server's own world.
        std::unique_ptr<MatchRunner> runner;
        std::unique_ptr<ParticipantMatch> relay;
        // The player who judges has loaded the world.
        bool judgeReady = false;
        Json assignment;
    };

    void ReceiveForMatch(const std::string& playerId, const Json& message, TimePoint received, TimePoint now);
    void PassInput(const std::string& playerId, const Json& message, TimePoint received, TimePoint now);
    void ReceiveFromJudge(const Json& message, TimePoint now);
    bool Judges(const std::string& playerId) const { return match && match->relay && match->relay->JudgeId() == playerId; }
    // Only the judge has the world, so the match ends with its connection.
    void CancelIfJudge(const std::string& playerId, TimePoint now);
    void Flush(TimePoint now);
    void Apply(const RoomEvent& event, TimePoint now);
    void PrepareMatch(TimePoint now);
    void ReleaseMatch();
    void Send(const std::string& playerId, const Json& message);
    void Broadcast(const Json& message);
    void BroadcastResult(Json result);
    OutgoingMessage PackWorld(Json message) const;
    // To everyone who does not run the world.
    void BroadcastWorld(const OutgoingMessage& packed);
    Json ForMatch(const std::string& type) const;
    Json WithReady(Json message) const;
    Json PhaseUpdate(RoomPhase phase) const;
    Json VoteUpdate(RoomPhase phase) const;
    Json RouteTo(const std::string& playerId) const;
    Json MatchStart() const;

    RoomRules rules;
    std::string label;
    const StageAsset::ContentSource content;
    const MatchOptions options;
    const Callbacks callbacks;
    std::optional<Match> match;
    std::map<std::string, ClientInfo> clients;
    // Repeated for a player who asks again after the end.
    Json lastResult;
    // A match cancelled while it reads the map needs time to stop. The room does not wait for it.
    std::vector<std::future<void>> stopping;
};
}
