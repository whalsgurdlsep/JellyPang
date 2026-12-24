#include "ParticipantMatch.h"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace JellyServer {
using namespace JellyCore;
using namespace std::chrono_literals;

namespace {
// The judge ignores older input too. Passing it on would make it look new there.
constexpr auto inputLifetime = 300ms;
// Several guests can miss the state at the same time. One full state serves all of them.
constexpr auto requestInterval = 250ms;

void Require(bool condition, const char* problem)
{
    if (!condition) {
        throw std::invalid_argument(problem);
    }
}
}

ParticipantMatch::ParticipantMatch(MatchConfig config, std::string judgeId,
    const std::vector<MatchPlan::Player>& players, RelayLimits limits)
    : config(std::move(config)), judgeId(std::move(judgeId)), limits(limits), history(this->config.matchId)
{
    for (const auto& player : players) {
        roster.insert(player.id);
    }
    present = roster;
    Require(roster.count(this->judgeId) != 0, "The judge does not take part");
}

bool ParticipantMatch::ConfirmsWorld(const Json& message) const
{
    return message.at("mapVersion") == config.mapVersion && message.at("rulesVersion") == config.rulesVersion &&
        message.at("routesReady") == true && message.at("assetsReady") == true;
}

void ParticipantMatch::Start(TimePoint startAt)
{
    started = true;
    deadline = startAt + limits.state;
}

void ParticipantMatch::RemovePlayer(const std::string& playerId)
{
    present.erase(playerId);
    sequences.erase(playerId);
}

std::optional<Json> ParticipantMatch::PassInput(const std::string& playerId, const Json& message, TimePoint received,
    TimePoint now)
{
    const auto input = ReadInput(message);
    if (!started || now - received >= inputLifetime) {
        Refuse("late input");
        return {};
    }
    auto& last = sequences[playerId];
    if (input.sequence <= last) {
        Refuse("repeated input");
        return {};
    }
    last = input.sequence;
    ++inputs;
    // Whatever the client wrote about the sender, the connection decides.
    auto passed = Encode(input);
    passed["senderId"] = playerId;
    return passed;
}

std::optional<Json> ParticipantMatch::PassOutput(const Json& message, TimePoint now)
{
    if (!started) {
        Refuse("output before the start");
        return {};
    }
    if (message.at("type") == "game_event") {
        const auto event = ReadEvent(message);
        Require(event.playerId.empty() || roster.count(event.playerId), "Event of an unknown player");
        if (!history.Accept(event)) {
            Refuse("repeated event");
            return {};
        }
        return Encode(event);
    }
    std::optional<Json> assembled;
    if (message.at("type") == "snapshot_chunk") {
        assembled = assembler.Add(message);
        if (!assembled) {
            return {};
        }
    }
    auto body = assembled ? std::move(*assembled) : message;
    auto snapshot = ReadSnapshot(body);
    Require(snapshot.matchId == config.matchId && snapshot.mode == config.mode, "State of another match");
    std::set<std::string> players;
    for (const auto& player : snapshot.players) {
        players.insert(player.id);
    }
    // A player who has just left can still be in the world. One who is here must never be missing.
    Require(std::includes(roster.begin(), roster.end(), players.begin(), players.end()) &&
        std::includes(players.begin(), players.end(), present.begin(), present.end()), "State with the wrong players");
    if (!history.Accept(snapshot)) {
        Refuse("old state");
        return {};
    }
    if (!firstTick) {
        firstTick = snapshot.tick;
    }
    lastTick = snapshot.tick;
    ++states;
    if (snapshot.result) {
        // Players read the standings from the last state. They must not see any before the end is certain.
        deadline = now + limits.result;
        lastState = LastState{std::move(body), std::move(snapshot)};
        return {};
    }
    // Other traffic does not count as progress. A judge whose game hangs can still answer pings.
    deadline = now + limits.state;
    return body;
}

std::optional<ParticipantMatch::Final> ParticipantMatch::ReceiveResult(const Json& message)
{
    if (!lastState) {
        Refuse("result without the last state");
        return {};
    }
    const auto result = ReadResult(message);
    std::set<std::string> players, ranked;
    for (const auto& player : lastState->snapshot.players) {
        players.insert(player.id);
    }
    bool inOrder = true;
    for (const auto& entry : result.standings) {
        ranked.insert(entry.playerId);
        inOrder &= entry.rank == static_cast<int>(ranked.size());
    }
    const auto encoded = Encode(result);
    if (encoded != Encode(*lastState->snapshot.result) || result.reason == "aborted" || !inOrder || ranked != players) {
        mismatch = true;
        return {};
    }
    return Final{std::move(lastState->message), encoded};
}

bool ParticipantMatch::PassStateRequest(TimePoint now)
{
    if (!started || (nextRequest && now < *nextRequest)) {
        return false;
    }
    nextRequest = now + requestInterval;
    return true;
}

std::string ParticipantMatch::Failure(TimePoint now) const
{
    if (mismatch) {
        return "invalid_result";
    }
    return deadline && now >= *deadline ? "host_stalled" : "";
}

std::string ParticipantMatch::Summary() const
{
    auto text = config.matchId + " judged by " + judgeId + ": " + std::to_string(states) + " states";
    if (firstTick) {
        text += " (ticks " + std::to_string(*firstTick) + " to " + std::to_string(lastTick) + ")";
    }
    text += " and " + std::to_string(inputs) + " inputs passed on";
    for (const auto& [reason, count] : refused) {
        text += ", " + std::to_string(count) + " x " + reason;
    }
    return text;
}
}
