#include "HeadlessMatch.h"

#include <algorithm>

namespace JellyCore::Headless {
namespace {
void Require(bool ok, const char* reason)
{
    if (!ok) {
        throw Failure(ExitCode::InvalidRequest, reason);
    }
}
}

Counter ReadCounter(const Json& value)
{
    Require(value.is_number_integer() && (value.is_number_unsigned() || value.get<std::int64_t>() >= 0) &&
        value.get<Counter>() <= 9007199254740991ULL, "Invalid counter");
    return value.get<Counter>();
}

void RequireVersion(const Json& message)
{
    if (!message.contains("version") || !message.at("version").is_number_integer() || message.at("version") != 1) {
        throw Failure(ExitCode::VersionMismatch, "Expected protocol version 1");
    }
}

HeadlessMatch::HeadlessMatch(const StageAsset::ContentSource& content, const Json& setup)
{
    const auto& settings = setup.at("config");
    RequireVersion(settings);
    config = ReadConfig(settings);
    if (config.mapVersion != "stage9" || config.rulesVersion != config.mode + "-1") {
        throw Failure(ExitCode::VersionMismatch, "Unsupported map or rules version");
    }
    Require(settings.at("limitSeconds").is_number() && settings.at("fixedSeconds").is_number(),
        "Expected numeric timing values");
    const auto& participants = setup.at("participants");
    Require(participants.is_array() && !participants.empty(), "Missing participants");
    std::set<std::string> ids;
    for (const auto& player : participants) {
        const auto id = player.at("id").get<std::string>();
        Require(!id.empty() && ids.insert(id).second && player.at("name").is_string(), "Invalid participant");
    }
    try {
        core.Initialize(content, config);
        // Preserve the app's registration order. A dedicated host has no local player.
        for (const auto& player : participants) {
            if (!core.AddPlayer(player.at("id"), player.at("name"))) {
                throw std::runtime_error("Player initialization failed");
            }
        }
    } catch (const std::exception& error) {
        throw Failure(ExitCode::MapError, error.what());
    }
}

void HeadlessMatch::Start(const Emit& emit)
{
    Require(core.StartMatch(), "Match cannot start");
    Publish(emit, true);
}

bool HeadlessMatch::Submit(const std::string& sender, const PlayerInput& input)
{
    return core.SubmitInput(sender, input);
}

void HeadlessMatch::Expire(const std::string& sender)
{
    core.ExpireMovement(sender);
}

bool HeadlessMatch::Step(const Emit& emit, bool publish)
{
    if (!core.FixedUpdate()) {
        throw std::logic_error("No active match");
    }
    Publish(emit, publish || core.IsEnded());
    return core.IsEnded();
}

void HeadlessMatch::Publish(const Emit& emit, bool snapshot)
{
    if (snapshot) {
        emit(Encode(core.GetSnapshot()));
    }
    for (const auto& event : core.ConsumeEvents()) {
        emit(Encode(event));
    }
    if (core.IsEnded()) {
        // FixedUpdate has already finalized the match. EndMatch returns the stored result.
        emit(Encode(core.EndMatch()));
    }
}

void Replay(const StageAsset::ContentSource& content, const Json& recording, const Emit& emit)
{
    HeadlessMatch match(content, recording);
    const auto& inputs = recording.at("inputs");
    const auto& steps = recording.at("steps");
    Require(inputs.is_array() && steps.is_array(), "Expected arrays of inputs and steps");
    const auto& players = recording.at("participants");
    const auto single = players.size() == 1 ? players.front().at("id").get<std::string>() : std::string{};
    std::vector<std::pair<std::string, PlayerInput>> samples;
    for (const auto& packet : inputs) {
        RequireVersion(packet);
        auto input = ReadInput(packet);
        const auto sender = packet.value("senderId", single);
        const bool known = std::any_of(players.begin(), players.end(), [&](const Json& participant) {
            return participant.at("id") == sender;
        });
        Require(input.matchId == match.Config().matchId && known, "Invalid input origin");
        samples.emplace_back(sender, std::move(input));
    }
    Counter previous = 0;
    for (const auto& step : steps) {
        const auto tick = ReadCounter(step.at("tick"));
        const auto& indices = step.at("inputIndices");
        Require(tick > previous && indices.is_array(), "Invalid replay step");
        for (const auto& number : indices) {
            Require(ReadCounter(number) < samples.size(), "Invalid input index");
        }
        previous = tick;
    }

    match.Start(emit);
    auto next = steps.begin();
    for (Counter tick = 1; ; ++tick) {
        if (next != steps.end() && next->at("tick") == tick) {
            for (const auto& number : next->at("inputIndices")) {
                const auto& [sender, input] = samples.at(number.get<std::size_t>());
                // The v1 sample includes duplicates. The core decides which commands to accept.
                match.Submit(sender, input);
            }
            ++next;
        }
        if (match.Step(emit, true)) {
            return;
        }
    }
}
}
