#pragma once

#include "CoreProtocol.h"
#include "GameSimulation.h"

#include <chrono>

namespace JellyCore {
class ModeRules;
class MultiplayerWorld;
class ColorPaintArena;
class LocalWorld;

class GameCore {
public:
    GameCore();
    ~GameCore();
    GameCore(const GameCore&) = delete;
    GameCore& operator=(const GameCore&) = delete;

    void Initialize(const StageAsset::ContentSource& content, const MatchConfig& config);
    bool AddPlayer(const std::string& id, const std::string& name);
    bool RemovePlayer(const std::string& id);
    bool StartMatch();
    bool SubmitInput(const std::string& playerId, const PlayerInput& input);
    void ExpireMovement(const std::string& playerId);
    bool FixedUpdate();
    bool IsPlaying() const {return phase == Phase::Playing;}
    // Use AdvanceTo for a host loop, or FixedUpdate for scripted ticks.
    Counter AdvanceTo(std::chrono::steady_clock::time_point now);
    WorldSnapshot GetSnapshot() const;
    std::vector<GameEvent> ConsumeEvents();
    MatchResult EndMatch();
    bool IsEnded() const { return phase == Phase::Ended; }

private:
    enum class Phase { Empty, Ready, Playing, Ended };
    Phase phase = Phase::Empty;
    MatchConfig config;
    struct Participant {
        std::string name;
        PlayerInput pending;
        Counter lastSequence = 0, lastJumpId = 0;
    };
    StageTwo::EventSink Reporter(const std::string& id);
    std::map<std::string, Participant> players;
    std::vector<std::string> playerOrder;
    std::optional<FrameClock> clock;
    std::optional<std::chrono::steady_clock::time_point> lastTime;
    Counter tick = 0, nextEvent = 0;
    std::vector<GameEvent> events;
    MatchResult result;
    Json scene;
#ifdef JELLYGAME_MULTIPLAYER
    using World = MultiplayerWorld;
    std::unique_ptr<ColorPaintArena> paint;
#else
    using World = LocalWorld;
#endif
    std::unique_ptr<World> world;
    std::unique_ptr<ModeRules> modes;
};

PlayerState ReadPlayer(const StageTwo::Game& game);
void AppendWorldObjects(WorldSnapshot& snapshot, const StageTwo::PhysicsWorld& physics, const Json& scene);
}
