#include "GameCore.h"
#include "UnitySpace.h"

#include <algorithm>
#include <fstream>
#include <iostream>
#include <stdexcept>

namespace {
using namespace JellyCore;
using namespace StageTwo;
using StageAsset::ContentSource;

void Require(bool ok, const char* reason)
{
    if (!ok) {
        throw std::runtime_error(reason);
    }
}

struct Replay {
    Counter steps = 0;
    std::size_t spawns = 0;
    Json frame;
};

Replay Run(const ContentSource& content, const MatchConfig& config, int fps, Json* recording = nullptr)
{
    GameCore core;
    core.Initialize(content, config);
    Require(core.AddPlayer("b", "Two") && core.AddPlayer("a", "One") &&
        !core.AddPlayer("a", "Again") && core.StartMatch(), "Shared registration");
    using Clock = std::chrono::steady_clock;
    const Clock::time_point start{};
    Require(!core.AdvanceTo(start) && !core.AdvanceTo(start - std::chrono::seconds(1)), "Clock rollback");
    Replay replay;
    glm::vec3 spawn{};
    for (int frame = 0; frame < fps * 6; ++frame) {
        if (frame == 2 * fps) {
            spawn = core.GetSnapshot().players.at(0).position;
            Require(core.SubmitInput("a", {config.matchId, 1, 0, {0, 1}}) &&
                core.SubmitInput("b", {config.matchId, 1, 0, {0, -1}}), "Independent sequences");
        }
        if (frame == fps * 11 / 5) {
            const auto view = core.GetSnapshot();
            Require(glm::dot(view.players.at(0).position - spawn, view.players.at(1).position - spawn) < 0,
                "Opposite movement");
            Require(core.SubmitInput("a", {config.matchId, 2, 1, {0, 1}, true}) &&
                core.SubmitInput("b", {config.matchId, 2, 0, {0, 0}}), "Jump input");
        }
        if (frame == fps * 5 / 2) {
            const auto view = core.GetSnapshot();
            Require(view.players.at(0).id == "b" && view.players.at(1).id == "a", "Snapshot lost registration order");
            Require(view.players.at(1).motion == MoveMode::Jump && view.players.at(1).lastJumpId == 1 &&
                view.players.at(0).motion != MoveMode::Jump && view.players.at(0).lastJumpId == 0,
                "Jump leaked to second player");
        }
        const auto now = start + std::chrono::nanoseconds(1000000000LL * (frame + 1) / fps);
        replay.steps += core.AdvanceTo(now);
        if (recording && frame + 1 >= fps * 11 / 5 && (frame + 1) % 3 == 0) {
            recording->push_back(Encode(core.GetSnapshot()));
        }
    }
    std::cout << "Completed " << fps << " FPS loop\n";
    const auto view = core.GetSnapshot();
    replay.frame = Encode(view);
    Require(ReadSnapshot(replay.frame).tick == 300 && replay.steps == 300, "Wrong fixed step count");
    for (const auto& event : core.ConsumeEvents()) {
        if (event.kind == "MachineSpawn") {
            ++replay.spawns;
            Require(ReadEvent(Encode(event)).playerId.empty(), "Spawn assigned to participant");
        }
    }
    Require(replay.spawns == 4, "Expected one spawn from each machine in six seconds");
    Require(core.RemovePlayer("a") && !core.SubmitInput("a", {config.matchId, 3, 2, {1, 0}, true}) &&
        !core.AddPlayer("a", "Late") && core.FixedUpdate(), "Late input from departed player");
    const auto remaining = core.GetSnapshot();
    Require(remaining.players.size() == 1 && remaining.players.front().id == "b" && remaining.tick == 301,
        "Remaining player lost");
    Require(core.RemovePlayer("b") && !core.FixedUpdate() && core.EndMatch().reason == "aborted",
        "Last player left");
    return replay;
}

void CompareMovement(const ContentSource& content, const Json& scene, const MatchConfig& config)
{
    Game local(content, scene, config.seed);
    GameCore core;
    core.Initialize(content, config);
    Require(core.AddPlayer("a", "One") && core.StartMatch(), "Movement setup");
    const auto delta = config.fixedSeconds;
    glm::vec3 localStart{}, onlineStart{};
    float localPeak = -1000, onlinePeak = -1000;
    float localWalk = 0, onlineWalk = 0;
    int localLanding = 0, onlineLanding = 0;
    for (int tick = 1; tick <= 200; ++tick) {
        Input input;
        input.axes.y = tick > 100 && tick <= 111 ? 1.0f : 0.0f;
        input.jump = tick == 111;
        local.Advance(delta, input);
        Require(core.SubmitInput("a", {config.matchId, Counter(tick), Counter(input.jump), input.axes, input.jump})
            && core.FixedUpdate(), "Movement step");
        const auto online = core.GetSnapshot().players.front();
        const auto position = local.GetPlayer().GetPosition();
        if (tick == 100) {
            localStart = position;
            onlineStart = online.position;
        } else if (tick == 110) {
            localWalk = glm::distance(position, localStart);
            onlineWalk = glm::distance(online.position, onlineStart);
        } else if (tick > 111) {
            localPeak = std::max(localPeak, position.y);
            onlinePeak = std::max(onlinePeak, online.position.y);
            if (!localLanding && local.GetPlayer().GetMode() != MoveMode::Jump) {
                localLanding = tick;
            }
            if (!onlineLanding && online.motion != MoveMode::Jump) {
                onlineLanding = tick;
            }
        }
    }
    std::cout << "walk / peak Y / landing tick, local " << localWalk << ' ' << localPeak << ' ' << localLanding
        << ", shared " << onlineWalk << ' ' << onlinePeak << ' ' << onlineLanding << '\n';
    Require(localWalk > 1 && onlineWalk > 1 && localPeak > localStart.y + 1 && onlinePeak > onlineStart.y + 1 &&
        localLanding > 112 && onlineLanding > 112, "Movement comparison");
}

void VerifyContacts(const ContentSource& content, const Json& scene)
{
    const auto rules = ReadRules(scene);
    PhysicsWorld world(content, scene, {}, 11);
    const auto seconds = scene.at("fixedSeconds").get<float>();
    Session a(rules, 11), b(rules, 11);
    int hidden = 0, wiggles = 0;
    const auto events = [&](std::string_view kind, std::size_t) {
        if (kind == "MilkHidden") {
            ++hidden;
        } else if (kind == "PuddingWiggle") {
            ++wiggles;
        }
    };
    Require(world.AddPlayer("b", events) && world.AddPlayer("a", events), "Physics registration");
    const glm::quat rotation(1, 0, 0, 0);
    const auto step = [&] {
        world.ResolveAbsorptions();
        world.AdvanceMap(seconds);
        world.PreparePhysics(seconds);
        world.Simulate(seconds);
        world.DispatchEnvironmentContacts();
        world.DispatchContacts("a", seconds, rotation, a);
        a.Update(seconds, {});
        world.DispatchContacts("b", seconds, rotation, b);
        b.Update(seconds, {});
        world.SetPlayerScale("b", b.GetState().modelScale);
    };
    for (int i = 0; i < 10; ++i) {
        step();
    }
    const auto& jellies = world.GetJellies();
    const auto approach = [&](const std::string& id, std::size_t index) {
        world.PlacePlayer(id, jellies.at(index).position - glm::vec3(2.8f, 0, 0));
        world.MovePlayer(id, {3, 0, 0}, seconds);
    };
    bool contested = false;
    int consumed = 0;
    const auto count = scene.at("jellies").size();
    for (std::size_t i = 0; i < count && consumed < rules.growthCount; ++i) {
        if (!jellies[i].aiEnabled || jellies[i].consumed) {
            continue;
        }
        approach("b", i);
        if (!contested) {
            approach("a", i);
            Require(!jellies[i].absorbing, "Absorbed before candidate resolution");
            world.ResolveAbsorptions();
            if (!jellies[i].absorbing) {
                continue;
            }
            Require(jellies[i].targetPlayerId == "a", "Tie depended on callback order");
            std::cout << "Contested jelly " << i << '\n';
            step();
            Require(world.RemovePlayer("a"), "Exit while absorbing");
            const auto& restored = jellies[i];
            Require(restored.targetPlayerId.empty() && !restored.absorbing && !restored.trigger &&
                restored.aiEnabled && restored.gravityEnabled && restored.timer == 0, "Reservation not restored");
            Require(world.AddPlayer("a", events), "Replacement character");
            contested = true;
            approach("b", i);
        }
        world.ResolveAbsorptions();
        if (!jellies[i].absorbing) {
            continue;
        }
        Require(jellies[i].targetPlayerId == "b", "Wrong recipient");
        // Both triggers overlap for the entire pickup. Only the reserved player can score.
        world.PlacePlayer("a", world.PlayerPosition("b"));
        for (int tick = 0; tick < 55; ++tick) {
            step();
        }
        ++consumed;
        Require(jellies[i].consumed && b.GetState().score == consumed * rules.scorePerJelly &&
            a.GetState().score == 0, "Duplicate or missing reward");
    }
    for (int tick = 0; tick < 90; ++tick) {
        step();
    }
    Require(contested && b.GetState().level == 2 && a.GetState().level == 1, "Growth isolation");
    const auto& milk = scene.at("map").at("milk").front();
    const auto milkPoint = UnitySpace::ConvertVector(StageAsset::Vec3(milk.at("collider").at("boundsCenter")));
    world.PlacePlayer("a", milkPoint);
    world.DispatchContacts("a", seconds, rotation, a);
    Require(world.IsSteppingMilk("a") && !world.IsSteppingMilk("b"), "Milk contact leaked");
    world.PlacePlayer("b", milkPoint);
    world.DispatchContacts("b", seconds, rotation, b);
    Require(hidden == 1 && a.GetState().level == 1 && b.GetState().level == 1, "Shared milk");
    for (const auto& renderer : milk.at("hiddenRenderers")) {
        Require(world.RendererHidden(renderer), "Visible milk after consumption");
    }
    Require(world.RemovePlayer("a") && !world.IsSteppingMilk("a"), "Stale milk contact");
    Require(world.AddPlayer("a", events), "Recreate character after leaving milk");
    const auto& pudding = scene.at("map").at("pudding").front();
    const auto point = UnitySpace::ConvertVector(StageAsset::Vec3(pudding.at("collider").at("boundsCenter")));
    world.PlacePlayer("a", point);
    world.PlacePlayer("b", point);
    for (int i = 0; i < 2; ++i) {
        world.DispatchContacts("a", seconds, rotation, a);
        world.DispatchContacts("b", seconds, rotation, b);
    }
    Require(wiggles == 2 && world.PuddingTime(pudding.at("rendererId")), "Pudding contacts were not independent");
    const auto scale = UnitySpace::ConvertVector(StageAsset::Vec3(scene.at("scaleTrigger").at("boundsCenter")));
    world.PlacePlayer("a", scale);
    world.DispatchContacts("a", seconds, rotation, a);
    world.DispatchContacts("b", seconds, rotation, b);
    a.Update(seconds, {});
    b.Update(seconds, {});
    Require(a.GetState().scaleDepth > 0 && b.GetState().scaleDepth == 0, "Scale contact leaked");
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 3 || argc == 4, "Expected content, fixtures and optional recording path");
        const ContentSource content(std::filesystem::u8path(argv[1]));
        const ContentSource fixtures(std::filesystem::u8path(argv[2]));
        const auto scene = content.ReadJson("play.json");
        const auto config = ReadConfig(fixtures.ReadJson("protocol.json").at("config"));
        std::cout << std::unitbuf;
        auto frames = Json::array();
        const auto slow = Run(content, config, 30, argc == 4 ? &frames : nullptr);
        const auto fast = Run(content, config, 60);
        Require(slow.steps == fast.steps && slow.spawns == fast.spawns && slow.frame == fast.frame, "Cadence mismatch");
        std::cout << "30/60 FPS: " << slow.steps << " steps, " << slow.spawns << " spawns\n";
        CompareMovement(content, scene, config);
        VerifyContacts(content, scene);
        if (argc == 4) {
            std::ofstream output(std::filesystem::u8path(argv[3]), std::ios::binary);
            output << Json{{"version", 1}, {"matchId", config.matchId}, {"localPlayerId", "a"},
                {"fixedSeconds", config.fixedSeconds}, {"snapshots", std::move(frames)}};
            output.close();
            Require(output.good(), "Recording write failed");
        }
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
