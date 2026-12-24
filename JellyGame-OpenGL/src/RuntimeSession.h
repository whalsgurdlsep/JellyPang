#pragma once

#include "FrameClock.h"
#include "ContentSource.h"
#include "MatchRules.h"

namespace StageTwo {
Rules ReadRules(const StageAsset::Json& source);

struct Input {
    glm::vec2 axes{};
    Commands commands{};
    bool jump = false, togglePause = false;
};

class RuntimeSession {
public:
    using FrameHook = std::function<void(const FrameEvent&, bool playing)>;
    using StatusHook = std::function<void(const Status&)>;

    RuntimeSession(const StageAsset::Json& scene, std::uint32_t seed, EventSink report = {});
    RuntimeSession(Rules rules, double fixedSeconds, double maximumSeconds, std::uint32_t seed, EventSink report = {});
    void Restart(std::uint32_t seed);
    void Advance(double seconds, const Input& input, bool suspendTimer = false,
        const FrameHook& advanceWorld = {}, const StatusHook& applyStatus = {});
    void SetPaused(bool value);

    Session& RulesSession() { return session; }
    const Session& RulesSession() const { return session; }
    bool IsPaused() const { return paused; }

private:
    EventSink report;
    FrameClock clock;
    Session session;
    bool paused = false;
};
}
