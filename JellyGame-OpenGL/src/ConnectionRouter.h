#pragma once

#include "CoreProtocol.h"
#include "RoomTransport.h"

#include <chrono>

namespace StageFive {
using TimePoint = std::chrono::steady_clock::time_point;
using JellyCore::Counter;

enum class Route { Pending, Direct, Relay };

// Independent clocks let the host advance the shared relay copy without moving direct sends.
class SnapshotSchedule {
public:
    void Reset(TimePoint now);
    bool Take(TimePoint now, bool newJump = false);

private:
    TimePoint next{}, last{};
    TimePoint::duration lead{};
};

// One router per remote player on the host, one for the local player on a guest.
class ConnectionRouter {
public:
    explicit ConnectionRouter(TimePoint now);
    bool Offer(const std::string& ticket, TimePoint expiry);
    bool Authenticate(SocketId socket, const std::string& ticket, TimePoint now);
    bool Commit(Route next, Counter version, TimePoint now);
    bool RequestRelay(TimePoint now);
    bool ObserveLateDirect(Counter committedVersion);
    bool Accepts(SocketId source, SocketId server, Counter version) const;
    bool TimedOut(TimePoint now) const;
    void Received(TimePoint now) { lastReceived = now; }
    Route Path() const { return path; }
    Counter Version() const { return version; }
    SocketId DirectSocket() const { return direct; }
    bool Recovering() const { return recovering; }

private:
    Route path = Route::Pending;
    Counter version = 0;
    SocketId direct = 0;
    bool recovering = false;
    TimePoint lastReceived, expires{};
    std::string ticket;
};

// Relay fan-out adds a recipient's routeVersion at the server, preserving the common body.
std::vector<std::string> PackState(StageAsset::Json body, Counter generation, Counter version);

class SnapshotAssembler {
public:
    // The caller checks match, generation, route and socket before adding any fragment.
    std::optional<StageAsset::Json> Add(const StageAsset::Json& part);

private:
    Counter tick = 0;
    std::vector<std::string> parts;
    std::size_t received = 0;
};

class InputRecovery {
public:
    void Record(const JellyCore::PlayerInput& input, TimePoint now);
    void Resume(const JellyCore::PlayerState& player);
    bool Prepare(JellyCore::PlayerInput& input, TimePoint now);
    bool DirectInputStalled(Counter acknowledged, Counter snapshots, TimePoint now);

private:
    Counter lastSequence = 0, jumpId = 0;
    TimePoint validUntil{};
    bool retry = false;
    Counter observedSequence = 0, observedSnapshots = 0;
    TimePoint lastSend{}, lastSnapshot{}, lastProgress{};
};
}
