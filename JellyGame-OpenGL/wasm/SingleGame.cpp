#include "SingleGame.h"

#include <cmath>
#include <utility>

namespace JellyCore {
SingleGame::SingleGame(const StageAsset::ContentSource& content, std::uint32_t seed)
    : scene(content.ReadJson("play.json")), fixedSeconds(scene.at("fixedSeconds")),
      game(content, scene, seed, [this](std::string_view kind, std::size_t value) {
          events.push_back({"single", "me", std::string(kind), tick, ++nextEvent, value});
      })
{
}

bool SingleGame::Step(const StageTwo::Input& input, bool suspendTimer)
{
    if (Ended()) {
        return false;
    }
    ++tick;
    game.Advance(fixedSeconds, input, suspendTimer);
    return true;
}

bool SingleGame::Ended() const
{
    const auto outcome = game.GetSession().GetState().outcome;
    return outcome == StageTwo::Outcome::Success || outcome == StageTwo::Outcome::Failure;
}

WorldSnapshot SingleGame::Snapshot() const
{
    WorldSnapshot state;
    state.matchId = "single";
    state.mode = "classic";
    state.tick = tick;
    auto& player = state.players.emplace_back(ReadPlayer(game));
    player.id = "me";
    player.name = "Local";
    state.elapsedMs = std::llround((game.GetSession().GetRules().limitSeconds - player.status.remaining) * 1000);
    AppendWorldObjects(state, game.GetPhysics(), scene);
    return state;
}

std::vector<GameEvent> SingleGame::ConsumeEvents()
{
    return std::exchange(events, {});
}
}
