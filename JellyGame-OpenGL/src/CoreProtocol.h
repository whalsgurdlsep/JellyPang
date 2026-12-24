#pragma once

#include "ContentSource.h"
#include "MatchRules.h"
#include "PlayerMotor.h"

#include <map>
#include <set>
#include <utility>

namespace JellyCore {
using StageAsset::Json;
using Counter = std::uint64_t;

struct MatchConfig {
    std::string matchId, mapVersion, rulesVersion, mode;
    std::uint32_t seed = 0;
    StageTwo::Goal goal{};
    double limitSeconds = 0, fixedSeconds = 0;
};

struct PlayerInput {
    std::string matchId;
    Counter sequence = 0, jumpId = 0;
    glm::vec2 axes{};
    bool jumpPressed = false;
};

struct PlayerState {
    std::string id, name;
    Counter lastSequence = 0, lastJumpId = 0;
    glm::vec3 position{};
    glm::quat rotation{1, 0, 0, 0};
    StageTwo::MoveMode motion = StageTwo::MoveMode::Idle;
    StageTwo::Status status;
    int clearRank = 0, kills = 0, deaths = 0, paintCount = 0;
    Counter respawnAtMs = 0, shieldUntilMs = 0;
    bool alive = true;
    bool scaleBlending = false, steppingMilk = false, goalReached = false;
    // Derived from the snapshot array, so a guest can break ties after separating its local player.
    std::size_t rosterIndex = 0;
};

struct JellyState {
    std::string id;
    int visualTemplate = -1;
    StageTwo::ColorType type = StageTwo::ColorType::None;
    glm::vec3 position{};
    glm::quat rotation{1, 0, 0, 0};
    float walkTime = 0;
    bool walking = false, absorbing = false;
    std::string targetPlayerId, ownerId;
    int tileId = -1;
    Counter fallenAtMs = 0;
    std::optional<glm::ivec3> tint;
};

struct TileState {
    int id = 0;
    glm::vec3 position{};
    std::string phase = "normal";
    Counter untilMs = 0;
};

struct MatchResult {
    std::string matchId, reason;
    Counter tick = 0;
    struct Entry {
        std::string playerId;
        int score = 0, rank = 0;
    };
    std::vector<Entry> standings;
    std::string winnerId;
};

struct WorldSnapshot {
    std::optional<MatchResult> result;
    std::string matchId, mode;
    Counter tick = 0;
    std::vector<PlayerState> players;
    std::vector<TileState> tiles;
    int cycle = 0;
    Counter elapsedMs = 0, nextWaveMs = 0;
    std::vector<JellyState> jellies;
    std::map<std::string, glm::mat4> bodies, rotors;
    std::map<std::string, float> pudding;
    std::set<std::string> hidden;
};

struct GameEvent {
    std::string matchId, playerId, kind;
    Counter tick = 0, eventId = 0, value = 0;
};

Json Encode(const MatchConfig& config);
Json Encode(const PlayerInput& input);
Json Encode(const WorldSnapshot& snapshot);
Json Encode(const GameEvent& event);
Json Encode(const MatchResult& result);
StageTwo::Goal ReadRoomGoal(const Json& json);
MatchConfig ReadConfig(const Json& json);
PlayerInput ReadInput(const Json& json);
WorldSnapshot ReadSnapshot(const Json& json);
GameEvent ReadEvent(const Json& json);
MatchResult ReadResult(const Json& json);
bool ValidInput(const PlayerInput& input);

// One instance per match. Route changes must not clear the accepted IDs.
class ReceiveHistory {
public:
    explicit ReceiveHistory(std::string matchId) : matchId(std::move(matchId)) {}
    bool Accept(const WorldSnapshot& snapshot);
    bool Accept(const GameEvent& event);

private:
    std::string matchId;
    std::optional<Counter> latestTick;
    std::set<Counter> eventIds;
    
    bool receivedResult = false;
};
}
