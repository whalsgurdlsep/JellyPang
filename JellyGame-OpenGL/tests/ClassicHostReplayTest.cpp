#include "HostReplay.h"

#include <iostream>
#include <sstream>
#include <stdexcept>

namespace {
using namespace JellyCore;
using StageAsset::ContentSource;

void Require(bool ok, const char* message)
{
    if (!ok) {
        throw std::runtime_error(message);
    }
}

// Put the authored trigger at spawn for a short, repeatable two-player finish.
// No debug commands or direct success reports are sent to the host.
Json FinishFixture(const ContentSource& disk)
{
    auto scene = disk.ReadJson("play.json");
    scene["starSeconds"] = 0.5;
    scene["initialJudged"] = {{"r", 255}, {"g", 0}, {"b", 0}, {"a", 255}};
    auto& trigger = scene["scaleTrigger"];
    trigger["type"] = "BoxCollider";
    trigger["localToWorld"][3] = scene.at("spawn");
    trigger["localToWorld"][3]["w"] = 1;
    trigger["size"] = {{"x", 3}, {"y", 100}, {"z", 3}};
    trigger["worldScale"] = {{"x", 1}, {"y", 1}, {"z", 1}};
    return scene;
}

void Play(const ContentSource& disk, const ContentSource& fixtures)
{
    const auto test = fixtures.ReadJson("mode-cases.json").at("classic");
    const auto serialized = FinishFixture(disk).dump();
    const ContentSource content([&](const auto& path) -> std::unique_ptr<std::istream> {
        if (path == "play.json") {
            return std::make_unique<std::istringstream>(serialized);
        }
        return disk.Open(path);
    });
    auto sample = fixtures.ReadJson("host-replay.json");
    const auto goal = ReadRoomGoal(test);
    sample["config"]["targetType"] = static_cast<int>(goal.color);
    sample["config"]["targetLevel"] = goal.level;
    sample["config"]["limitSeconds"] = 4;
    const auto step = sample.at("config").at("fixedSeconds").get<double>();
    HostReplay host(content, sample);
    StageTwo::Input keyboard;
    for (int i = 0; i < 220 && !host.Result(); ++i) {
        keyboard.axes.x = i < 3 ? 1.0f : 0.0f;
        host.Advance(step, keyboard);
    }
    Require(host.Result() && host.Result()->reason == "timeout" && host.Result()->tick == 200,
        "Cleared players must retain their ranks until the room deadline");
    const auto result = ReadResult(Encode(*host.Result()));
    Require(result.winnerId == "keyboard" && result.standings.size() == 2, "Winner");
    const auto state = ReadSnapshot(Encode(host.Snapshot()));
    for (int i = 0; i < 2; ++i) {
        Require(result.standings[i].playerId == test.at("expected").at(i) &&
            result.standings[i].rank == i + 1 && state.players.at(i).clearRank == i + 1 &&
            state.players.at(i).status.stars == 2, "Tie break or suspended classic timer");
    }
    ReceiveHistory history(state.matchId);
    int clears = 0;
    for (const auto& event : host.ConsumeEvents()) {
        Require(history.Accept(event) && !history.Accept(event), "Repeated event");
        if (event.kind == "PlayerCleared") {
            ++clears;
        }
    }
    host.Advance(step, keyboard);
    Require(clears == 2 && host.ConsumeEvents().empty(), "Repeated finish");

    // Move one participant out before the scale settles. The other keeps the first rank.
    HostReplay delayed(content, sample);
    keyboard.axes.x = 1;
    for (int i = 0; i < 60; ++i) {
        delayed.Advance(step, keyboard);
    }
    const auto partial = delayed.Snapshot();
    Require(!delayed.Result() && partial.players.at(1).clearRank == 1 &&
        partial.players.at(0).clearRank == 0, "First clear ended the room");
    for (int i = 0; i < 160 && !delayed.Result(); ++i) {
        delayed.Advance(step, keyboard);
    }
    Require(delayed.Result() && delayed.Result()->reason == "timeout" &&
        delayed.Result()->winnerId == "recorded", "Timeout winner");

    GameCore core;
    auto config = ReadConfig(sample.at("config"));
    for (int game = 0; game < 2; ++game) {
        config.matchId = "round-" + std::to_string(game);
        config.goal = {game ? StageTwo::ColorType::Blue : StageTwo::ColorType::Red, 1};
        core.Initialize(content, config);
        Require(core.AddPlayer("one", "One") && core.StartMatch(), "New round");
        const auto first = core.GetSnapshot().players.at(0);
        Require(!first.clearRank && !first.status.score && first.status.targetType == config.goal.color,
            "Goal or rank carried over");
        for (int tick = 0; tick < 220 && core.FixedUpdate(); ++tick) {
        }
        Require(core.IsEnded() && core.EndMatch().reason == (game ? "timeout" : "cleared"), "Goal comparison");
    }
    std::cout << Encode(result).dump() << '\n';
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 3, "Expected content and fixtures");
        Play(ContentSource(std::filesystem::u8path(argv[1])), ContentSource(std::filesystem::u8path(argv[2])));
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
