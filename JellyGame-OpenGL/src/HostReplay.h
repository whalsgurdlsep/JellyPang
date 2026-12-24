#pragma once

#include "GameCore.h"

namespace JellyCore {
// One live keyboard and one recorded input stream, without sockets.
class HostReplay {
public:
    HostReplay(const StageAsset::ContentSource& content, const Json& recording);
    void Advance(double seconds, const StageTwo::Input& keyboard);
    WorldSnapshot Snapshot() const { return core.GetSnapshot(); }
    const std::optional<MatchResult>& Result() const { return result; }
    std::vector<GameEvent> ConsumeEvents() { return core.ConsumeEvents(); }

private:
    GameCore core;
    MatchConfig config;
    FrameClock clock;
    std::map<Counter, PlayerInput> recorded;
    Counter tick = 0, jumpId = 0;
    bool jumpHeld = false;
    std::optional<MatchResult> result;
};
}
