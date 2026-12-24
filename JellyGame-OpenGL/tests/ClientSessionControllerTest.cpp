#include "ClientSessionController.h"

#include <chrono>
#include <cmath>
#include <iostream>
#include <stdexcept>

namespace {
using namespace StageFive;
using namespace JellyCore;
using namespace std::chrono_literals;
using StageAsset::ContentSource;

void Require(bool condition, const char* reason)
{
    if (!condition) {
        throw std::runtime_error(reason);
    }
}

void PlayOffline(ClientSessionController& sessions, const ContentSource& content)
{
    auto& offline = sessions.StartOffline(content, 47);
    Require(sessions.GetRole() == SessionRole::Offline && !sessions.Snapshot() &&
        !sessions.BuildInput() && sessions.ConsumeEvents().empty(), "Multiplayer state leaked into offline play");
    const auto initial = offline.game.GetSession().GetState().remaining;
    offline.client.Advance(Screen::Game, true, true, 0.04, {}, true);
    sessions.RefreshOfflineView();
    const auto& world = sessions.GetWorldView();
    Require(world.tick == 2 && world.player.status.remaining < initial && world.others.empty() &&
        !world.result && world.player.id.empty(), "Offline game did not advance independently");
    const auto remaining = world.player.status.remaining;
    offline.client.Advance(Screen::Help, false, true, 0.04, {});
    sessions.RefreshOfflineView();
    Require(world.tick == 4 && world.player.status.remaining == remaining, "Help should only suspend the timer");
    offline.client.Restart();
    sessions.RefreshOfflineView();
    Require(world.tick == 0 && world.player.status.remaining == initial && offline.client.Seed() == 48,
        "Offline restart left stale display data");
}

void CheckGuestPresentation(ClientSessionController& guest)
{
    const std::chrono::steady_clock::time_point start{};
    WorldSnapshot snapshot;
    snapshot.matchId = "presentation";
    snapshot.mode = "classic";
    snapshot.players.resize(3);
    snapshot.players[0].id = "local";
    snapshot.players[1].id = "a";
    snapshot.players[2].id = "b";
    snapshot.players[2].position.x = 20;
    guest.StartGuest(snapshot.matchId, "local");
    const auto& view = guest.GetWorldView();
    const auto receive = [&](std::chrono::milliseconds elapsed) {
        Require(guest.ReceiveSnapshot(snapshot), "Guest presentation fixture rejected");
        guest.UpdateGuestPresentation(start + elapsed);
    };
    const auto checkX = [&](std::size_t index, float expected) {
        Require(std::abs(view.others.at(index).displayPosition.x - expected) < 0.0001f,
            "Unexpected remote display coordinate");
    };
    receive(0ms);
    const auto camera = view.camera;
    snapshot.tick = 3;
    snapshot.players[0].position.x = 6;
    snapshot.players[1].position.x = 0.5f;
    snapshot.players[1].status.score = 100;
    std::swap(snapshot.players[1], snapshot.players[2]);
    receive(50ms);
    checkX(0, 20);
    checkX(1, 0.17f);
    Require(view.player.position.x == 6 && view.camera == camera + glm::vec3(6, 0, 0) &&
        view.others[1].position.x == 0.5f && view.others[1].status.score == 100 &&
        guest.Snapshot()->players[2].position.x == 0.5f, "Presentation delayed or mutated authoritative state");
    Require(!guest.ReceiveSnapshot(snapshot), "Duplicate snapshot accepted");
    guest.UpdateGuestPresentation(start + 66ms);
    checkX(1, 0.33f);
    guest.UpdateGuestPresentation(start + 90ms);
    checkX(1, 0.5f);

    auto& remote = snapshot.players[2];
    snapshot.tick = 5;
    remote.position.x = 0.9f;
    receive(100ms);
    checkX(1, 0.636f);
    guest.ResetGuestPresentation();
    checkX(1, 0.9f);
    snapshot.tick = 8;
    remote.position.x = 1.2f;
    receive(150ms);
    checkX(1, 1.2f);
    snapshot.tick = 10;
    remote.position.x = 40;
    receive(200ms);
    checkX(1, 40);
    snapshot.tick = 13;
    remote.alive = false;
    receive(250ms);
    snapshot.tick = 15;
    remote.alive = true;
    remote.position.x = 40.2f;
    receive(300ms);
    checkX(1, 40.2f);
    snapshot.tick = 23;
    remote.position.x = 40.4f;
    receive(451ms);
    checkX(1, 40.4f);
    snapshot.tick = 24;
    remote.position.x = 40.5f;
    Require(guest.ReceiveSnapshot(snapshot), "Batched snapshot rejected");
    snapshot.tick = 25;
    remote.position.x = 40.6f;
    receive(501ms);
    checkX(1, 40.468f);
    snapshot.tick = 26;
    remote.position.x = 40.7f;
    receive(517ms);
    checkX(1, 40.532f);
    snapshot.result.emplace();
    receive(520ms);
    checkX(1, 40.7f);
    Require(view.result.has_value(), "Final snapshot not displayed immediately");
    guest.StopSession();
}

void PlayMatch(ClientSessionController& host, ClientSessionController& guest, const ContentSource& content,
    MatchConfig config, bool manualEnd)
{
    using Clock = std::chrono::steady_clock;
    const Clock::time_point start{};
    config.limitSeconds = 0.12;
    host.StartHost(content, config, "a", "Host");
    guest.StartGuest(config.matchId, "b");
    Require(host.GetRole() == SessionRole::Host && guest.GetRole() == SessionRole::Guest &&
        !host.GetOffline() && !guest.GetOffline() && !host.Snapshot() && !guest.Snapshot(),
        "Wrong session ownership before match");
    Require(!guest.BuildInput() && !guest.StartMatch() && !guest.AddPlayer("c", "Late") &&
        !host.BuildInput() && !host.EndMatch(), "Role or lifecycle guard missing");
    Require(host.AddPlayer("b", "Guest") && host.StartMatch() && !host.StartMatch(), "Cannot start one match");

    const auto first = *host.Snapshot();
    auto invalid = first;
    invalid.players.pop_back();
    Require(!guest.ReceiveSnapshot(invalid) && !guest.Snapshot(), "Missing local player accepted");
    invalid = first;
    invalid.jellies.front().id = "missing-map-jelly";
    Require(!guest.ReceiveSnapshot(invalid) && guest.ReceiveSnapshot(first), "Bad scene reference used up the tick");
    const auto& local = host.GetWorldView();
    const auto& remote = guest.GetWorldView();
    Require(local.player.id == "a" && remote.player.id == "b" &&
        local.others.at(0).id == "b" && remote.others.at(0).id == "a", "Wrong camera player");
    guest.Advance(start + 10s);
    Require(remote.tick == 0, "Guest ran a local simulation");

    host.SampleInput({0, 1}, true);
    host.Advance(start);
    guest.SampleFrame({0, -1}, true);
    const auto input = guest.BuildInput();
    Require(input && input->sequence == 1 && input->jumpId == 1 && input->jumpPressed,
        "Old input leaked into new match");
    Require(!host.ReceiveInput("a", *input) && !guest.ReceiveInput("a", *input) &&
        host.ReceiveInput("b", *input), "Input reached the wrong actor");
    host.Advance(start + 20ms);
    Require(local.tick == 1 && local.player.lastJumpId == 1 && guest.ReceiveSnapshot(*host.Snapshot()) &&
        remote.player.lastSequence == 1 && remote.player.lastJumpId == 1, "First input not acknowledged");
    const auto events = host.ConsumeEvents();
    Require(!events.empty() && host.ConsumeEvents().empty(), "Event delivery did not drain exactly once");
    for (const auto& event : events) {
        Require(guest.ReceiveEvent(event), "Direct event rejected");
    }
    Require(guest.ConsumeEvents().size() == events.size(), "Event count mismatch");

    // Change only the delivery adapter. The transport has no ownership of either session.
    Require(!host.ReceiveInput("b", ReadInput(Encode(*input))) &&
        !guest.ReceiveEvent(ReadEvent(Encode(events.front()))) &&
        !guest.ReceiveSnapshot(ReadSnapshot(Encode(first))), "Duplicate history lost on route change");
    guest.SampleFrame({1, 0}, true);
    const auto next = guest.BuildInput();
    Require(next && next->sequence == 2 && next->jumpId == 2 && next->jumpPressed &&
        host.ReceiveInput("b", ReadInput(Encode(*next))), "Input counters reset on route change");
    host.Advance(start + 40ms);
    Require(guest.ReceiveSnapshot(ReadSnapshot(Encode(*host.Snapshot()))) && remote.tick == 2 &&
        remote.player.lastJumpId == 2 && remote.player.lastSequence == 2 && local.player.lastJumpId == 1,
        "Player state or input history changed with transport");
    if (manualEnd) {
        Require(host.EndMatch() && !host.EndMatch() && local.tick == 2, "Same-tick end failed");
    } else {
        host.Advance(start + 200ms);
    }
    Require(local.result && local.result->reason == (manualEnd ? "aborted" : "timeout") &&
        guest.ReceiveSnapshot(ReadSnapshot(Encode(*host.Snapshot()))) && remote.result &&
        Encode(*remote.result) == Encode(*local.result), "Final standing mismatch");
    Require(!guest.BuildInput() && !host.ReceiveInput("b", *next) && !guest.ReceiveSnapshot(first),
        "Closed match accepted gameplay");
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 3, "Expected content and fixture directories");
        const ContentSource content(std::filesystem::u8path(argv[1]));
        const ContentSource fixtures(std::filesystem::u8path(argv[2]));
        const auto scene = content.ReadJson("play.json");
        auto config = ReadConfig(fixtures.ReadJson("protocol.json").at("config"));
        ClientSessionController first(scene), second(scene);
        CheckGuestPresentation(first);
        PlayOffline(first, content);
        PlayMatch(first, second, content, config, true);
        const auto oldResult = *first.Snapshot();
        config.matchId = "second";
        PlayMatch(second, first, content, config, false);
        Require(!first.ReceiveSnapshot(oldResult), "Old result accepted in new match");
        second.StopSession();
        Require(!second.Snapshot() && !second.GetWorldView().result && second.ConsumeEvents().empty(),
            "Stopped session retained its world");
        PlayOffline(first, content);
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
