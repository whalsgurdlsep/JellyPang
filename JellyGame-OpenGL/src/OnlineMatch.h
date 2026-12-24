#pragma once

#include "ConnectionRouter.h"
#include "ClientSessionController.h"

#include <stdexcept>

namespace StageFive {
class OnlineError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

// The server is out of reach. It may still keep this player's place in the match.
class ConnectionError : public OnlineError {
public:
    using OnlineError::OnlineError;
};

// Counts complete snapshots accepted by the guest, not individual WebSocket fragments.
struct SnapshotReceipt {
    Counter count = 0;
    Route route = Route::Pending;
    TimePoint received{};
    std::chrono::steady_clock::duration queued{};
};

class OnlineMatch {
public:
    OnlineMatch(RoomTransport& transport, SocketId server, ClientSessionController& sessions,
        const StageAsset::ContentSource& content, const StageAsset::Json& assignment,
        const std::string& localId, TimePoint now, std::chrono::milliseconds transit);
    ~OnlineMatch();
    void Handle(const NetworkEvent& event, TimePoint now);
    void Update(TimePoint now, const StageTwo::Input& input, bool assetsReady, const StageTwo::EventSink& report);
    void Notify(const std::string& type);
    void SetTransit(std::chrono::milliseconds value) { transit = value; }
    std::optional<TimePoint> StartAt() const { return start; }
    bool IsHost() const { return localId == hostId; }
    bool ServerJudges() const { return hostId == "server"; }
    // The server lets this player continue the match after a lost connection.
    bool KeepsPlace() const { return ServerJudges() || (serverRelays && !IsHost()); }
    bool RoutesReady() const;
    bool Playing() const { return started && sessions.Snapshot() && !Finished() && !finalDeadline; }
    const JellyCore::MatchResult* Result() const;
    bool Finished() const { return Result() != nullptr; }
    bool AwaitResult(TimePoint now);
    bool ResultExpired(TimePoint now) const { return finalDeadline && now >= *finalDeadline && !Finished(); }
    const auto& Config() const { return config; }
    Counter Generation() const { return generation; }
    SnapshotReceipt LastReceipt() const { return lastReceipt; }
    std::string Status() const;

private:
    using Json = StageAsset::Json;
    Json Control(const std::string& type) const;
    void SendServer(const Json& data);
    void FallBack(const std::string& id, TimePoint now, const std::string& reason);
    void RequestRelay(const std::string& id, const std::string& reason);
    void Handshake(const NetworkEvent& event, TimePoint now);
    void Command(const Json& data, TimePoint now, TimePoint received);
    void Receive(const NetworkEvent& event, TimePoint now);
    void ApplySnapshot(const JellyCore::WorldSnapshot& snapshot, SnapshotReceipt receipt, TimePoint now);
    struct Destinations {
        bool direct, relay;
    };
    void Broadcast(Json body, TimePoint now, Destinations targets);
    void ResetSnapshots(TimePoint now);
    void SendSnapshot(TimePoint now);
    void SendInput(TimePoint now, const StageTwo::Input& input);

    RoomTransport& transport;
    const SocketId server;
    ClientSessionController& sessions;
    const JellyCore::MatchConfig config;
    const Counter generation;
    const std::string localId, hostId;
    // The server passes everything on and checks the judge, so it needs every state itself.
    const bool serverRelays;
    std::map<std::string, ConnectionRouter> routes;
    std::map<std::string, TimePoint> movementUntil;
    std::map<SocketId, TimePoint> unauthenticated;
    SocketId offered = 0;
    std::string token;
    SnapshotAssembler assembler;
    struct PendingSnapshot {
        JellyCore::WorldSnapshot state;
        SnapshotReceipt receipt;
    };
    std::optional<PendingSnapshot> pendingStart;
    SnapshotReceipt lastReceipt;
    InputRecovery recovery;
    std::optional<TimePoint> start;
    std::optional<TimePoint> finalDeadline;
    std::optional<JellyCore::MatchResult> serverResult;
    SnapshotSchedule directStates, relayStates;
    std::map<std::string, Counter> publishedRelayJumps;
    TimePoint nextInput{}, nextSync{}, jumpUntil{}, assigned, lastState{};
    std::chrono::milliseconds transit;
    bool ready = false, started = false, awaitingState = true, submitted = false;
};
}
