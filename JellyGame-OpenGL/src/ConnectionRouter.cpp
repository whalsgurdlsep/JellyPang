#include "ConnectionRouter.h"

#include <algorithm>
#include <stdexcept>

namespace StageFive {
using namespace std::chrono_literals;
using StageAsset::Json;

void SnapshotSchedule::Reset(TimePoint now)
{
    next = last = now;
    lead = {};
}

bool SnapshotSchedule::Take(TimePoint now, bool newJump)
{
    constexpr auto period = 50ms;
    constexpr auto minimumGap = 15ms;
    constexpr auto recoveryPerPeriod = 5ms;
    if (now < next - lead) {
        if (!newJump || lead != TimePoint::duration::zero() || now - last < minimumGap) {
            return false;
        }
        // Spend the upcoming slot once, only after the host has applied the jump.
        lead = next - now;
    }
    // Keep the original 20 Hz clock. Spread the recovery across subsequent intervals
    // so the frame following a jump doesn't have to wait almost two full periods.
    const auto periods = 1 + (now - (next - lead)) / period;
    next += periods * period;
    lead -= std::min(lead, TimePoint::duration(periods * recoveryPerPeriod));
    last = now;
    return true;
}

ConnectionRouter::ConnectionRouter(TimePoint now) : lastReceived(now)
{
}

bool ConnectionRouter::Offer(const std::string& token, TimePoint expiry)
{
    if (recovering || direct || version || !ticket.empty() || token.empty() || token.size() > 512) {
        return false;
    }
    ticket = token;
    expires = expiry;
    return true;
}

bool ConnectionRouter::Authenticate(SocketId socket, const std::string& token, TimePoint now)
{
    if (!socket || ticket.empty() || ticket != token || now >= expires || recovering || version || direct) {
        return false;
    }
    ticket.clear();
    direct = socket;
    lastReceived = now;
    return true;
}

bool ConnectionRouter::Commit(Route next, Counter nextVersion, TimePoint now)
{
    if (path == Route::Relay || next == Route::Pending || nextVersion <= version ||
        (next == Route::Direct && (!direct || recovering || path != Route::Pending))) {
        return false;
    }
    ticket.clear();
    version = nextVersion;
    path = next;
    recovering = false;
    if (path == Route::Relay) {
        direct = 0;
    }
    lastReceived = now;
    return true;
}

bool ConnectionRouter::RequestRelay(TimePoint now)
{
    if (recovering || path == Route::Relay) {
        return false;
    }
    path = Route::Pending;
    recovering = true;
    ticket.clear();
    direct = 0;
    lastReceived = now;
    return true;
}

bool ConnectionRouter::ObserveLateDirect(Counter committedVersion)
{
    // Retry once per new version if the socket failed during its commit.
    if (!recovering || committedVersion <= version) {
        return false;
    }
    version = committedVersion;
    return true;
}

bool ConnectionRouter::Accepts(SocketId source, SocketId server, Counter incoming) const
{
    if (!source || incoming != version || !version) {
        return false;
    }
    return path == Route::Relay ? source == server : path == Route::Direct && source == direct;
}

bool ConnectionRouter::TimedOut(TimePoint now) const
{
    return path != Route::Relay && now - lastReceived >= (path == Route::Pending ? 4s : 3s);
}

namespace {
constexpr std::size_t chunkBytes = 28000, maxChunks = 96;
}

std::vector<std::string> PackState(Json body, Counter generation, Counter version)
{
    body["hostGeneration"] = generation;
    if (version) {
        body["routeVersion"] = version;
    } else {
        body.erase("routeVersion");
    }
    auto packet = body.dump();
    // Reserve space for the server to stamp the destination's route version.
    if (packet.size() <= maxMessageBytes - 128) {
        std::vector<std::string> frames;
        frames.push_back(std::move(packet));
        return frames;
    }
    // The assembler reconstructs the core message without transport metadata.
    body.erase("hostGeneration");
    body.erase("routeVersion");
    const auto raw = body.dump();
    std::vector<std::string> result;
    for (std::size_t start = 0; start < raw.size();) {
        auto end = std::min(start + chunkBytes, raw.size());
        while (end < raw.size() && (static_cast<unsigned char>(raw[end]) & 0xc0) == 0x80) {
            --end;
        }
        result.push_back(raw.substr(start, end - start));
        if (result.size() > maxChunks) {
            throw std::length_error("Snapshot too large");
        }
        start = end;
    }
    for (std::size_t index = 0; index < result.size(); ++index) {
        Json part{{"type", "snapshot_chunk"}, {"matchId", body.at("matchId")}, {"hostGeneration", generation},
            {"tick", body.at("tick")}, {"index", index}, {"count", result.size()}, {"data", std::move(result[index])}};
        if (version) {
            part["routeVersion"] = version;
        }
        result[index] = part.dump();
        if (result[index].size() > maxMessageBytes - 128) {
            throw std::length_error("Snapshot header too large");
        }
    }
    return result;
}

std::optional<Json> SnapshotAssembler::Add(const Json& part)
{
    const auto number = [](const Json& field) {
        if (!field.is_number_unsigned()) {
            throw std::invalid_argument("Invalid chunk number");
        }
        return field.get<Counter>();
    };
    const auto incoming = number(part.at("tick"));
    const auto count = number(part.at("count"));
    const auto index = number(part.at("index"));
    const auto& data = part.at("data").get_ref<const std::string&>();
    if (!count || count > maxChunks || index >= count || incoming < tick ||
        data.empty() || data.size() > chunkBytes) {
        return {};
    }
    if (parts.empty() || incoming > tick) {
        parts.assign(count, {});
        received = 0;
        tick = incoming;
    }
    if (parts.size() != count || !parts[index].empty()) {
        return {};
    }
    parts[index] = data;
    if (++received != count) {
        return {};
    }
    std::string raw;
    for (const auto& text : parts) {
        raw += text;
    }
    parts.clear();
    auto body = ParseNetworkObject(raw);
    if (!body.is_object() || body.at("tick") != tick || body.at("matchId") != part.at("matchId") ||
        body.at("type") != "world_snapshot") {
        return {};
    }
    return std::optional<Json>(std::move(body));
}

void InputRecovery::Record(const JellyCore::PlayerInput& input, TimePoint now)
{
    if (input.jumpPressed && input.jumpId > jumpId) {
        jumpId = input.jumpId;
        validUntil = now + 300ms;
    }
}

void InputRecovery::Resume(const JellyCore::PlayerState& player)
{
    lastSequence = player.lastSequence;
    retry = player.lastJumpId < jumpId;
    observedSnapshots = 0;
}

bool InputRecovery::DirectInputStalled(Counter acknowledged, Counter snapshots, TimePoint now)
{
    // Check only continuous sends and fresh snapshots. A silent socket has its own timeout.
    const bool fresh = snapshots != observedSnapshots;
    if (!observedSnapshots || acknowledged != observedSequence || now - lastSend >= 300ms ||
        now - lastSnapshot >= 300ms) {
        lastProgress = now;
    }
    lastSend = now;
    if (fresh) {
        lastSnapshot = now;
        observedSnapshots = snapshots;
        observedSequence = acknowledged;
    }
    return fresh && now - lastProgress >= 1s;
}

bool InputRecovery::Prepare(JellyCore::PlayerInput& input, TimePoint now)
{
    if (input.sequence <= lastSequence) {
        return false;
    }
    if (retry && !input.jumpPressed && now < validUntil) {
        input.jumpPressed = true;
        input.jumpId = jumpId;
    }
    retry = false;
    Record(input, now);
    return true;
}
}
