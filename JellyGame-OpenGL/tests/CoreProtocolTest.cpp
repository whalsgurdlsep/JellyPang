#include "CoreProtocol.h"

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

template<class Parser>
void Reject(const Json& data, Parser parse)
{
    try {
        parse(data);
    } catch (const Json::exception&) {
        return;
    } catch (const std::invalid_argument&) {
        return;
    }
    throw std::runtime_error("Invalid message accepted");
}


void VerifyReceiveHistory(const std::string& matchId)
{
    ReceiveHistory history(matchId);

    WorldSnapshot playing;
    playing.matchId = matchId;
    playing.tick = 100;

    // Accept the initial snapshot.
    Require(
        history.Accept(playing),
        "Initial snapshot rejected");

    // Reject a duplicate snapshot.
    Require(
        !history.Accept(playing),
        "Duplicate snapshot accepted");

    // Reject an older snapshot.
    auto stale = playing;
    stale.tick = 99;

    Require(
        !history.Accept(stale),
        "Stale snapshot accepted");

    // Reject a snapshot from another match.
    auto wrong = playing;
    wrong.matchId = "another-match";
    wrong.tick = 101;

    Require(
        !history.Accept(wrong),
        "Wrong match snapshot accepted");

    // Accept a newer snapshot.
    ++playing.tick;

    Require(
        history.Accept(playing),
        "Newer snapshot rejected");

    // Accept a result at the same tick.
    auto ended = playing;

    MatchResult result;
    result.matchId = matchId;
    result.tick = playing.tick;

    ended.result = result;

    Require(
        history.Accept(ended),
        "Same-tick result rejected");

    // Reject a duplicate result.
    Require(
        !history.Accept(ended),
        "Duplicate result accepted");

    // Reject a playing snapshot after termination.
    auto later = playing;
    ++later.tick;

    Require(
        !history.Accept(later),
        "Snapshot accepted after match ended");
}

void Verify(const StageAsset::ContentSource& fixtures)
{
    const auto data = fixtures.ReadJson("protocol.json");
    const auto config = ReadConfig(data.at("config"));

    VerifyReceiveHistory(config.matchId);
    
    Reject(Json{{"targetColor", "Red"}}, ReadRoomGoal);
    Reject(Json{{"targetColor", "Black"}, {"targetScaleLevel", 4}}, ReadRoomGoal);
    Reject(Json{{"targetColor", "Blue"}, {"targetScaleLevel", 0}}, ReadRoomGoal);
    auto unsupported = data.at("config");
    unsupported["mode"] = "invalid";
    Reject(unsupported, ReadConfig);
    Require(Encode(config) == data.at("config"), "Config round trip");
    for (const auto& input : data.at("inputs")) {
        Require(Encode(ReadInput(input)) == input, "Input round trip");
    }
    for (const auto& invalid : data.at("invalid")) {
        Reject(invalid, ReadInput);
    }
    const auto event = ReadEvent(data.at("event"));
    Require(Encode(event) == data.at("event"), "Event round trip");
    Require(Encode(ReadResult(data.at("result"))) == data.at("result"), "Result round trip");

    const auto recording = fixtures.ReadJson("playback.json");
    ReceiveHistory history(config.matchId);
    for (const auto& entry : recording.at("snapshots")) {
        const auto frame = ReadSnapshot(entry);
        Require(Encode(frame) == entry, "Snapshot round trip");
        Require(history.Accept(frame) && !history.Accept(frame), "Duplicate frame");
    }
    auto first = recording.at("snapshots").at(0);
    Require(!history.Accept(ReadSnapshot(first)), "Stale frame");
    Require(history.Accept(event) && !history.Accept(event), "Event replay");
    auto wrong = event;
    wrong.matchId = "old";
    ++wrong.eventId;
    Require(!history.Accept(wrong), "Wrong match");
    auto reserved = first;
    auto& jelly = reserved.at("jellies").front();
    jelly["absorbing"] = true;
    jelly["targetPlayerId"] = "other";
    Require(Encode(ReadSnapshot(reserved)) == reserved, "Lost target player");
    jelly["targetPlayerId"] = "departed";
    Reject(reserved, ReadSnapshot);
    jelly["targetPlayerId"] = "me";
    jelly["absorbing"] = false;
    Reject(reserved, ReadSnapshot);
    auto broken = first;
    broken.at("players").at(0)["id"] = "me";
    Reject(broken, ReadSnapshot);
    broken = first;
    broken.at("players").at(0).erase("rotation");
    Reject(broken, ReadSnapshot);
    first.at("players").at(0)["rotation"] = {0, 0, 0, 0};
    Reject(first, ReadSnapshot);
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 2, "Expected fixture directory");
        Verify(StageAsset::ContentSource(std::filesystem::u8path(argv[1])));
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
