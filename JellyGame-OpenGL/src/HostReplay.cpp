#include "HostReplay.h"

#include <stdexcept>

namespace JellyCore {
HostReplay::HostReplay(const StageAsset::ContentSource& content, const Json& recording)
    : config(ReadConfig(recording.at("config"))), clock(config.fixedSeconds, content.ReadJson("play.json").at("maximumSeconds"))
{
    Counter last = 0, sequence = 0;
    for (const auto& sample : recording.at("recorded")) {
        const auto& number = sample.at("tick");
        const auto input = ReadInput(sample.at("input"));
        if (!number.is_number_integer() || number <= 0 || number.get<Counter>() <= last ||
            input.sequence <= sequence || input.matchId != config.matchId) {
            throw std::invalid_argument("Invalid recorded player input");
        }
        last = number.get<Counter>();
        sequence = input.sequence;
        recorded.emplace(last, input);
    }
    core.Initialize(content, config);
    if (recorded.empty() || !core.AddPlayer("keyboard", "Keyboard") ||
        !core.AddPlayer("recorded", "Recorded") || !core.StartMatch()) {
        throw std::runtime_error("Two-player replay requires a Jolt host");
    }
}

void HostReplay::Advance(double seconds, const StageTwo::Input& keyboard)
{
    if (result) {
        return;
    }
    jumpHeld |= keyboard.jump;
    clock.Advance(seconds, 1, [&](const FrameEvent& frame) {
        if (result || frame.phase != FramePhase::FixedUpdate) {
            return;
        }
        ++tick;
        const bool jump = std::exchange(jumpHeld, false);
        core.SubmitInput("keyboard", {config.matchId, tick, jump ? ++jumpId : 0, keyboard.axes, jump});
        if (const auto it = recorded.find(tick); it != recorded.end()) {
            core.SubmitInput("recorded", it->second);
        }
        if (!core.FixedUpdate() || core.IsEnded()) {
            result = core.EndMatch();
        }
    });
}
}
