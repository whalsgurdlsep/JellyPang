
#include "HostSession.h"

namespace JellyCore {

void HostSession::Initialize(
    const StageAsset::ContentSource& content,
    const MatchConfig& config)
{
    core.Initialize(content, config);

    localPlayerId.clear();
    inputBuilder.emplace(config.matchId);
}

bool HostSession::AddPlayer(
    const std::string& playerId,
    const std::string& name)
{
    return core.AddPlayer(playerId, name);
}

bool HostSession::AddLocalPlayer(
    const std::string& playerId,
    const std::string& name)
{
    if (!inputBuilder || !localPlayerId.empty()) {
        return false;
    }

    if (!core.AddPlayer(playerId, name)) {
        return false;
    }

    localPlayerId = playerId;

    return true;
}

bool HostSession::RemovePlayer(
    const std::string& playerId)
{
    if (!core.RemovePlayer(playerId)) {
        return false;
    }

    if (playerId == localPlayerId) {
        localPlayerId.clear();
    }

    return true;
}

bool HostSession::StartMatch()
{
    return core.StartMatch();
}

bool HostSession::SubmitInput(
    const std::string& playerId,
    const PlayerInput& input)
{
    return core.SubmitInput(playerId, input);
}

bool HostSession::SampleLocalInput(
    glm::vec2 axes,
    bool jumpHeld)
{
    if (!inputBuilder ||
        localPlayerId.empty() ||
        !core.IsPlaying()) {
        return false;
    }

    inputBuilder->Sample(axes, jumpHeld);

    return true;
}

bool HostSession::SubmitLocalInput()
{
    if (!inputBuilder ||
        localPlayerId.empty() ||
        !core.IsPlaying()) {
        return false;
    }

    const auto input = inputBuilder->Build();

    return core.SubmitInput(localPlayerId, input);
}

HostFrame HostSession::Advance(
    std::chrono::steady_clock::time_point now)
{
    core.AdvanceTo(now);

    return CollectFrame();
}

HostFrame HostSession::Step()
{
    core.FixedUpdate();

    return CollectFrame();
}

WorldSnapshot HostSession::GetSnapshot() const
{
    return core.GetSnapshot();
}

MatchResult HostSession::EndMatch()
{
    return core.EndMatch();
}

bool HostSession::IsEnded() const
{
    return core.IsEnded();
}

HostFrame HostSession::CollectFrame()
{
    return {
        core.GetSnapshot(),
        core.ConsumeEvents()
    };
}

}
