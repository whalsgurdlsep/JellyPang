
#pragma once

#include "GameCore.h"
#include "SessionInput.h"

#include <optional>

namespace JellyCore {

struct HostFrame {
    WorldSnapshot snapshot;
    std::vector<GameEvent> events;
};

class HostSession {
public:
    HostSession() = default;

    HostSession(const HostSession&) = delete;
    HostSession& operator=(const HostSession&) = delete;

    void Initialize(
        const StageAsset::ContentSource& content,
        const MatchConfig& config);

    bool AddPlayer(
        const std::string& playerId,
        const std::string& name);

    bool AddLocalPlayer(
        const std::string& playerId,
        const std::string& name);

    bool RemovePlayer(const std::string& playerId);

    bool StartMatch();

    bool SubmitInput(
        const std::string& playerId,
        const PlayerInput& input);

    bool SampleLocalInput(
        glm::vec2 axes,
        bool jumpHeld);

    bool SubmitLocalInput();
    void ExpireMovement(const std::string& playerId) { core.ExpireMovement(playerId); }

    HostFrame Advance(
        std::chrono::steady_clock::time_point now);

    HostFrame Step();

    WorldSnapshot GetSnapshot() const;

    MatchResult EndMatch();

    bool IsEnded() const;

private:
    HostFrame CollectFrame();

    GameCore core;

    std::string localPlayerId;
    std::optional<SessionInput> inputBuilder;
};

}
