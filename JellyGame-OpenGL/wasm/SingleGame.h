#pragma once

#include "GameCore.h"

namespace JellyCore {
// The offline game owns its timer, goal, scale judgement and failure animation.
// Its web clock continues through the failure callback after physics stops.
class SingleGame {
public:
    SingleGame(const StageAsset::ContentSource& content, std::uint32_t seed);
    SingleGame(const SingleGame&) = delete;
    SingleGame& operator=(const SingleGame&) = delete;
    bool Step(const StageTwo::Input& input, bool suspendTimer);
    bool Ended() const;
    WorldSnapshot Snapshot() const;
    std::vector<GameEvent> ConsumeEvents();
    double FixedSeconds() const { return fixedSeconds; }

private:
    Json scene;
    double fixedSeconds;
    Counter tick = 0, nextEvent = 0;
    std::vector<GameEvent> events;
    StageTwo::Game game;
};
}
