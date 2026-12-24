#include "HeadlessMatch.h"
#include "HostSession.h"

#include <fstream>
#include <iostream>

namespace {
using namespace JellyCore;

void Require(bool ok, const std::string& message)
{
    if (!ok) {
        throw std::runtime_error(message);
    }
}

void Compare(const StageAsset::ContentSource& content, const Json& recording)
{
    const auto config = ReadConfig(recording.at("config"));
    HostSession app;
    app.Initialize(content, config);
    Require(app.AddLocalPlayer("p1", "Blue") && app.AddPlayer("p2", "Red") && app.StartMatch(), "App setup");
    Counter tick = 0;
    std::size_t results = 0;
    std::vector<Json> appEvents, hostEvents;
    auto next = recording.at("steps").begin();
    Headless::Replay(content, recording, [&](const Json& message) {
        Require(!results, "Data after match result");
        if (message.at("type") == "game_event") {
            hostEvents.push_back(message);
        } else if (message.at("type") == "world_snapshot") {
            Require(message.at("tick") == tick && message.at("players").size() == 2, "Unexpected tick or roster");
            if (tick) {
                if (next != recording.at("steps").end() && next->at("tick") == tick) {
                    for (const auto& index : next->at("inputIndices")) {
                        const auto& packet = recording.at("inputs").at(index.get<std::size_t>());
                        app.SubmitInput(packet.at("senderId"), ReadInput(packet));
                    }
                    ++next;
                }
                for (const auto& event : app.Step().events) {
                    appEvents.push_back(Encode(event));
                }
            }
            Require(Encode(app.GetSnapshot()) == message,
                config.mode + " snapshot differs at tick " + std::to_string(tick));
            ++tick;
        } else {
            Require(message.at("type") == "match_result" && app.IsEnded() &&
                message == Encode(app.EndMatch()), "Result mismatch");
            ++results;
        }
    });
    Require(tick == 51 && results == 1 && !appEvents.empty() && appEvents == hostEvents, "Event or end mismatch");
    std::cout << config.mode << " snapshots=" << tick << " events=" << hostEvents.size() << " results=" << results << '\n';
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 3, "Expected content and fixtures");
        const StageAsset::ContentSource disk(std::filesystem::u8path(argv[1]));
        const StageAsset::ContentSource fixtures(std::filesystem::u8path(argv[2]));
        std::set<std::string> opened;
        const StageAsset::ContentSource traced([&](const auto& path) {
            opened.insert(path.generic_u8string());
            return disk.Open(path);
        });
        auto recording = fixtures.ReadJson("headless-replay.json");
        for (const std::string mode : {"classic", "eat_battle", "survival", "color_paint", "classic"}) {
            recording["config"].update({{"mode", mode}, {"rulesVersion", mode + "-1"}});
            Compare(traced, recording);
        }
        auto manifest = fixtures.Open("content-manifest.txt");
        std::set<std::string> expected;
        std::string line;
        while (std::getline(*manifest, line)) {
            expected.insert(line.substr(0, line.find('\r')));
        }
        for (const auto& file : opened) {
            std::cout << file << '\n';
        }
        Require(expected == opened, "Refresh the host content manifest");
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
