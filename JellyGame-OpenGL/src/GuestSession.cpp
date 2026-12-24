
#include "GuestSession.h"

#include <stdexcept>
#include <utility>
#include <algorithm>

namespace JellyCore {

GuestSession::GuestSession(
    std::string matchId,
    std::string localPlayerId)
    : matchId(std::move(matchId)),
      localPlayerId(std::move(localPlayerId)),
      history(this->matchId),
      inputBuilder(this->matchId)
{
    if (this->matchId.empty() ||
        this->localPlayerId.empty()) {
        throw std::invalid_argument(
            "Invalid guest session identity");
    }
}

std::optional<PlayerInput> GuestSession::BuildInput()
{
    if (!CanSubmitInput()) {
        return std::nullopt;
    }

    return inputBuilder.Build();
}


bool GuestSession::ReceiveSnapshot(
    const WorldSnapshot& snapshot)
{
    const auto local = std::find_if(snapshot.players.begin(), snapshot.players.end(),
        [this](const auto& player) { return player.id == localPlayerId; });
    if (local == snapshot.players.end() || !history.Accept(snapshot)) {
        return false;
    }

    if (!latestSnapshot) {
        // A player who comes back to a running match has sent inputs before.
        inputBuilder.ContinueAfter(local->lastSequence, local->lastJumpId);
    }

    latestSnapshot = snapshot;

    return true;
}


bool GuestSession::CanSubmitInput() const
{
    if (!latestSnapshot || IsEnded()) {
        return false;
    }

    const auto& players = latestSnapshot->players;

    return std::any_of(
        players.begin(),
        players.end(),
        [this](const PlayerState& player) {
            return player.id == localPlayerId && player.alive && !player.clearRank &&
                player.status.outcome == StageTwo::Outcome::Playing;
        });
}


bool GuestSession::SampleInput(
    glm::vec2 axes,
    bool jumpHeld)
{
    if (!CanSubmitInput()) {
        return false;
    }

    inputBuilder.Sample(axes, jumpHeld);

    return true;
}

bool GuestSession::ReceiveEvent(
    const GameEvent& event)
{
    if (!history.Accept(event)) {
        return false;
    }

    pendingEvents.push_back(event);

    return true;
}

const std::optional<WorldSnapshot>&
GuestSession::GetSnapshot() const
{
    return latestSnapshot;
}

std::vector<GameEvent> GuestSession::ConsumeEvents()
{
    return std::exchange(pendingEvents, {});
}

const std::string& GuestSession::GetMatchId() const
{
    return matchId;
}

const std::string& GuestSession::GetLocalPlayerId() const
{
    return localPlayerId;
}

bool GuestSession::HasSnapshot() const
{
    return latestSnapshot.has_value();
}

bool GuestSession::IsEnded() const
{
    return latestSnapshot.has_value() &&
        latestSnapshot->result.has_value();
}

std::optional<MatchResult> GuestSession::GetResult() const
{
    if (!latestSnapshot) {
        return std::nullopt;
    }

    return latestSnapshot->result;
}

}
