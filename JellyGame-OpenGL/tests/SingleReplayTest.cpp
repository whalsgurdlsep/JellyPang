#include "SingleGame.h"

#include <algorithm>
#include <fstream>
#include <iostream>
#include <stdexcept>

namespace {
using namespace JellyCore;

void Check(bool ok, const char* reason)
{
    if (!ok) {
        throw std::runtime_error(reason);
    }
}

void Replay(const StageAsset::ContentSource& content, const StageAsset::ContentSource& fixtures,
    std::ostream* trace)
{
    const auto script = fixtures.ReadJson("single.json");
    const auto sample = fixtures.ReadJson("protocol.json");
    const auto authored = content.ReadJson("play.json").at("jellies");
    std::set<std::string> tracked;
    for (const auto index : script.at("tracked").get<std::vector<std::size_t>>()) {
        tracked.insert(index < authored.size() ? authored.at(index).at("id").get<std::string>() :
            "spawn-" + std::to_string(index));
    }
    const auto record = [&](WorldSnapshot state, const std::vector<GameEvent>& events) {
        if (!trace) {
            return;
        }
        state.jellies.erase(std::remove_if(state.jellies.begin(), state.jellies.end(),
            [&](const auto& jelly) { return !tracked.count(jelly.id); }), state.jellies.end());
        auto frame = Encode(state);
        auto& eventList = frame["events"] = Json::array();
        for (const auto& event : events) {
            eventList.push_back(Encode(event));
        }
        *trace << frame.dump() << '\n';
    };

    // Retain the Stage 9 host replay as a separate control for contact timing.
    {
        GameCore host;
        host.Initialize(content, ReadConfig(sample.at("config")));
        const auto& player = sample.at("participants").at(0);
        Check(host.AddPlayer(player.at("id"), player.at("name")) && host.StartMatch(), "Start control");
        record(host.GetSnapshot(), host.ConsumeEvents());
        const auto& step = sample.at("steps").at(0);
        std::size_t index = 0;
        for (const auto& number : step.at("inputIndices")) {
            const auto input = ReadInput(sample.at("inputs").at(number.get<std::size_t>()));
            Check(host.SubmitInput(player.at("id"), input) == step.at("accepted").at(index++), "Input order");
        }
        for (int i = 0; i < 7500; ++i) {
            Check(host.FixedUpdate(), "Early end");
            record(host.GetSnapshot(), host.ConsumeEvents());
        }
        Check(host.IsEnded(), "Control timeout");
    }
    SingleGame game(content, script.at("seed"));
    record(game.Snapshot(), game.ConsumeEvents());
    int jumps = 0, animations = 0, results = 0;
    auto absorptions = Json::array();
    const int end = script.at("failureEnd");
    for (int tick = 1; tick <= end; ++tick) {
        StageTwo::Input input;
        input.axes = {tick >= script.at("moveStart") && tick <= script.at("moveEnd") ? 1.0f : 0.0f, 0};
        input.jump = tick == script.at("jumpTick");
        Check(game.Step(input, false), "Offline game ended early");
        const auto events = game.ConsumeEvents();
        for (const auto& event : events) {
            if (event.kind == "Jump") {
                Check(tick == script.at("jumpTick"), "Jump timing");
                ++jumps;
            } else if (event.kind == "JellyAbsorbed") {
                absorptions.push_back({tick, event.value});
            } else if (event.kind == "FailureAnimationStarted") {
                ++animations;
                Check(tick == script.at("failureStart"), "Failure timing");
            } else if (event.kind == "FailureResult") {
                ++results;
            }
        }
        record(game.Snapshot(), events);
    }
    Check(animations == 1 && game.Ended() && !game.Step({}, false) && jumps == 1 && results == 1,
        "Jump or failure count");
    Check(absorptions == script.at("absorptions") && game.Snapshot().players.front().status.score == script.at("score"),
        "Absorption or score");
}
}

int main(int argc, char** argv)
{
    try {
        Check(argc == 3 || argc == 4, "Usage: SingleReplayTest <content> <fixtures> [trace.jsonl]");
        std::ofstream trace;
        if (argc == 4) {
            trace.exceptions(std::ios::failbit | std::ios::badbit);
            trace.open(argv[3]);
        }
        Replay(StageAsset::ContentSource(std::filesystem::u8path(argv[1])),
            StageAsset::ContentSource(std::filesystem::u8path(argv[2])), argc == 4 ? &trace : nullptr);
        if (argc == 4) {
            trace.close();
        }
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
