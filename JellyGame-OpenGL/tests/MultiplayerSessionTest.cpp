
#include "HostSession.h"
#include "GuestSession.h"

#include <algorithm>
#include <iostream>
#include <stdexcept>

namespace {
using namespace JellyCore;
using StageAsset::ContentSource;

void Require(bool condition, const char* reason)
{
    if (!condition) {
        throw std::runtime_error(reason);
    }
}

const PlayerState& FindPlayer(
    const WorldSnapshot& snapshot,
    const std::string& id)
{
    const auto found = std::find_if(
        snapshot.players.begin(),
        snapshot.players.end(),
        [&](const PlayerState& player) {
            return player.id == id;
        });

    Require(
        found != snapshot.players.end(),
        "Player not found");

    return *found;
}

void Verify(
    const ContentSource& content,
    const MatchConfig& config)
{
    HostSession host;
    host.Initialize(content, config);

    Require(
        host.AddLocalPlayer("host", "Host"),
        "Host registration failed");

    Require(
        host.AddPlayer("guest", "Guest"),
        "Guest registration failed");

    GuestSession guest(config.matchId, "guest");

    // Verify input rejection before match start.
    Require(
        !host.SampleLocalInput(glm::vec2(0, 0), true),
        "Host sampled before match start");

    Require(
        !host.SubmitLocalInput(),
        "Host submitted before match start");

    Require(
        !guest.CanSubmitInput(),
        "Guest enabled before match start");

    Require(
        !guest.SampleInput(glm::vec2(0, 0), true),
        "Guest sampled before match start");

    Require(
        !guest.BuildInput().has_value(),
        "Guest built input before match start");

    // Start the match.
    Require(host.StartMatch(), "Match start failed");

    const auto initial = host.GetSnapshot();

    Require(
        initial.players.size() == 2,
        "Wrong participant count");

    Require(
        guest.ReceiveSnapshot(initial),
        "Initial snapshot rejected");

    Require(
        guest.CanSubmitInput(),
        "Guest input was not enabled");

    // Host local input.
    Require(
        host.SampleLocalInput(glm::vec2(0, 1), false),
        "Host sampling failed");

    Require(
        host.SubmitLocalInput(),
        "Host submission failed");

    // Guest remote input.
    Require(
        guest.SampleInput(glm::vec2(0, -1), true),
        "Guest sampling failed");

    Require(
        guest.SampleInput(glm::vec2(0, -1), false),
        "Guest release sampling failed");

    const auto input = guest.BuildInput();

    Require(input.has_value(), "Guest input missing");

    Require(
        input->sequence == 1 &&
        input->jumpId == 1 &&
        input->jumpPressed,
        "Guest input state incorrect");

    Require(
        host.SubmitInput(
            guest.GetLocalPlayerId(), *input),
        "Guest input rejected");

    Require(
        !host.SubmitInput(
            guest.GetLocalPlayerId(), *input),
        "Duplicate guest input accepted");

    // Advance the authoritative world.
    const auto frame = host.Step();

    Require(
        frame.snapshot.tick == initial.tick + 1,
        "Wrong simulation tick");

    const auto& hostPlayer =
        FindPlayer(frame.snapshot, "host");

    const auto& guestPlayer =
        FindPlayer(frame.snapshot, "guest");

    Require(
        hostPlayer.lastSequence == 1 &&
        hostPlayer.lastJumpId == 0,
        "Host input state incorrect");

    Require(
        guestPlayer.lastSequence == 1 &&
        guestPlayer.lastJumpId == 1,
        "Guest input was not processed");

    // Deliver the authoritative snapshot.
    Require(
        guest.ReceiveSnapshot(frame.snapshot),
        "Updated snapshot rejected");

    Require(
        !guest.ReceiveSnapshot(frame.snapshot),
        "Duplicate snapshot accepted");

    Require(
        !guest.ReceiveSnapshot(initial),
        "Stale snapshot accepted");

    Require(
        guest.HasSnapshot() &&
        Encode(*guest.GetSnapshot()) ==
        Encode(frame.snapshot),
        "Host and guest snapshots differ");

    // Deliver game events.
    for (const auto& event : frame.events) {
        Require(
            guest.ReceiveEvent(event),
            "Event rejected");

        Require(
            !guest.ReceiveEvent(event),
            "Duplicate event accepted");
    }

    Require(
        guest.ConsumeEvents().size() == frame.events.size(),
        "Event delivery mismatch");

    Require(
        guest.ConsumeEvents().empty(),
        "Events were not cleared");

    // End the match without advancing the tick.
    const auto result = host.EndMatch();
    const auto ended = host.GetSnapshot();

    Require(
        ended.tick == frame.snapshot.tick,
        "Unexpected terminal tick");

    Require(
        guest.ReceiveSnapshot(ended),
        "Terminal snapshot rejected");

    Require(
        host.IsEnded() && guest.IsEnded(),
        "Match termination mismatch");

    Require(
        guest.GetResult().has_value() &&
        Encode(*guest.GetResult()) == Encode(result),
        "Match result mismatch");

    // Verify input rejection after match termination.
    Require(
        !guest.CanSubmitInput(),
        "Guest enabled after match end");

    Require(
        !guest.SampleInput(glm::vec2(0, 0), true),
        "Guest sampled after match end");

    Require(
        !guest.BuildInput().has_value(),
        "Guest built input after match end");

    Require(
        !host.SampleLocalInput(glm::vec2(0, 0), true),
        "Host sampled after match end");

    Require(
        !host.SubmitLocalInput(),
        "Host submitted after match end");
}
}

int main(int argc, char** argv)
{
    try {
        Require(
            argc == 3,
            "Expected content and fixture directories");

        const ContentSource content(
            std::filesystem::u8path(argv[1]));

        const ContentSource fixtures(
            std::filesystem::u8path(argv[2]));

        const auto config = ReadConfig(
            fixtures.ReadJson("protocol.json").at("config"));

        Verify(content, config);
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }

    return 0;
}
