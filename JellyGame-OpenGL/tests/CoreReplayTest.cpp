#include "GameCore.h"

#include <iostream>
#include <stdexcept>

namespace {
using namespace JellyCore;

void Require(bool condition, const char* reason)
{
    if (!condition) {
        throw std::runtime_error(reason);
    }
}

void Replay(const StageAsset::ContentSource& content, const StageAsset::ContentSource& fixtures)
{
    const auto data = fixtures.ReadJson("protocol.json");
    auto config = ReadConfig(data.at("config"));
    const auto first = ReadInput(data.at("inputs").at(0));
    const auto& local = data.at("participants").at(0);
    const auto second = ReadInput(data.at("inputs").at(1));
    const auto& expected = data.at("expected");
    GameCore core;
    Require(!core.StartMatch() && !core.FixedUpdate(), "Uninitialized world ran");
    const auto mesh = content.ReadJson("play.json").at("playerMesh");
    const auto filename = mesh.at("meshFile").get<std::string>();
    const StageAsset::ContentSource incomplete([&](const auto& path) {
        if (path.generic_u8string() == filename) {
            return std::unique_ptr<std::istream>{};
        }
        return content.Open(path);
    });
    bool reported = false;
    try {
        core.Initialize(incomplete, config);
    } catch (const std::runtime_error& error) {
        const std::string message(error.what());
        reported = message.find(filename) != std::string::npos &&
            message.find(mesh.at("id").get<std::string>()) != std::string::npos;
    }
    Require(reported && !core.StartMatch(), "Missing mesh error must identify original ID and file");
    core.Initialize(content, config);
    Require(!core.StartMatch() && core.AddPlayer(local.at("id"), local.at("name")) && !core.AddPlayer("me", "Local"),
        "Player registration");
    Require(!core.SubmitInput("me", first) && !core.FixedUpdate(), "Input before start");
    Require(core.RemovePlayer("me") && core.AddPlayer("me", "Local") && core.StartMatch() &&
        !core.StartMatch(), "Start approval");
    const auto initial = core.GetSnapshot();
    Require(initial.tick == 0 && initial.players.size() == 1 && !initial.jellies.empty() &&
        !initial.bodies.empty(), "Missing initial world");
    Require(!core.SubmitInput("other", first), "Wrong player");
    for (const auto& step : data.at("steps")) {
        std::size_t index = 0;
        for (const auto& number : step.at("inputIndices")) {
            const auto input = ReadInput(data.at("inputs").at(number.get<std::size_t>()));
            Require(core.SubmitInput("me", input) == step.at("accepted").at(index++), "Input ordering");
        }
        Require(core.FixedUpdate() && core.GetSnapshot().tick == step.at("tick"), "Missing tick");
    }
    const auto serialized = Encode(core.GetSnapshot());
    const auto frame = ReadSnapshot(Json::parse(serialized.dump()));
    Require(frame.tick == expected.at("tick") && frame.players.front().lastSequence == expected.at("sequence") &&
        frame.players.front().lastJumpId == expected.at("jumpId"), "Lost jump edge or wrong input ack");
    const auto events = core.ConsumeEvents();
    Require(!events.empty() && events.front().kind == expected.at("events").at(0) &&
        core.ConsumeEvents().empty(), "Event delivery");
    for (int step = 0; step < 40; ++step) {
        Require(core.FixedUpdate(), "Early stop");
    }
    Require(core.GetSnapshot().players.front().position != initial.players.front().position, "Static player");
    Require(core.EndMatch().reason == expected.at("manualEnd") && core.EndMatch().standings.empty() &&
        !core.SubmitInput("me", second) && !core.FixedUpdate(), "End boundary");

    config.matchId = "retry";
    config.limitSeconds = config.fixedSeconds;
    core.Initialize(content, config);
    Require(core.AddPlayer("me", "Local") && core.StartMatch() && !core.SubmitInput("me", first), "Old input");
    for (int step = 0; step < 300 && core.FixedUpdate(); ++step) {
        // Let the existing unscaled failure callback finish.
    }
    Require(core.EndMatch().reason == expected.at("timeLimitEnd") && core.EndMatch().standings.at(0).rank == 1 && core.EndMatch().winnerId == "me", "Timeout");
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 3, "Expected map and fixture directories");
        const StageAsset::ContentSource disk(std::filesystem::u8path(argv[1]));
        std::set<std::string> paths;
        const StageAsset::ContentSource traced([&](const auto& path) {
            paths.insert(path.generic_u8string());
            return disk.Open(path);
        });
        Replay(traced, StageAsset::ContentSource(std::filesystem::u8path(argv[2])));
        const auto scene = disk.ReadJson("play.json");
        Require(paths.count("play.json") && paths.count(scene.at("playerMesh").at("meshFile").get<std::string>()),
            "Missing required player trigger geometry");
        for (const auto& path : paths) {
            std::cout << path << '\n';
        }
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
