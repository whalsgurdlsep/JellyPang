
#pragma once

#include "CoreProtocol.h"
#include "SessionInput.h"

#include <optional>
#include <string>
#include <vector>

namespace JellyCore {

class GuestSession {
public:
    GuestSession(
        std::string matchId,
        std::string localPlayerId);

    GuestSession(const GuestSession&) = delete;
    GuestSession& operator=(const GuestSession&) = delete;

    bool CanSubmitInput() const;

    bool SampleInput(
        glm::vec2 axes,
        bool jumpHeld);

    std::optional<PlayerInput> BuildInput();

    bool ReceiveSnapshot(
        const WorldSnapshot& snapshot);

    bool ReceiveEvent(
        const GameEvent& event);

    const std::optional<WorldSnapshot>&
        GetSnapshot() const;

    std::vector<GameEvent> ConsumeEvents();

    const std::string& GetMatchId() const;

    const std::string& GetLocalPlayerId() const;

    bool HasSnapshot() const;

    bool IsEnded() const;

    std::optional<MatchResult> GetResult() const;

private:
    std::string matchId;
    std::string localPlayerId;

    ReceiveHistory history;
    SessionInput inputBuilder;

    std::optional<WorldSnapshot> latestSnapshot;
    std::vector<GameEvent> pendingEvents;
};

}
