#include "GameClientSession.h"
#include "UnitySpace.h"

#include <cmath>
#include <iostream>
#include <stdexcept>
#include <utility>

namespace {
using namespace StageFive;
using namespace StageTwo;

void Require(bool condition, const char* message)
{
    if (!condition) {
        throw std::runtime_error(message);
    }
}

struct Sample {
    Status status;
    glm::vec3 position;
    std::size_t fixedSteps;
};

constexpr double frameSeconds = 1.0 / 60;
constexpr double pairSeconds = 2 * frameSeconds;

void AdvancePair(GameClientSession& session, bool fallback, Screen screen, Input input = {})
{
    const bool acceptsInput = screen == Screen::Game;
    if (fallback) {
        session.Advance(screen, acceptsInput, true, pairSeconds, input, true);
    } else {
        session.Advance(screen, acceptsInput, true, frameSeconds, input);
        input.jump = false;
        input.commands = {};
        session.Advance(screen, acceptsInput, true, frameSeconds, input);
    }
}

std::vector<Sample> Replay(Game& game, const StageAsset::Json& scene, std::uint32_t seed, bool fallback)
{
    GameClientSession session(game, seed);
    auto& match = game.GetSession();
    const auto& rules = match.GetRules();
    const auto& state = match.GetState();
    auto& physics = game.GetPhysics();
    const auto away = UnitySpace::ConvertVector(StageAsset::Vec3(scene.at("spawn"))) - glm::vec3(3000, 0, 0);
    std::vector<Sample> samples;
    const auto sample = [&] {
        samples.push_back({state, game.GetPlayer().GetPosition(), game.GetFixedSteps()});
    };
    const auto advance = [&](int pairs, Screen screen = Screen::Game) {
        for (int pair = 0; pair < pairs; ++pair) {
            AdvancePair(session, fallback, screen);
        }
        sample();
    };
    for (int pair = 0; pair < 240; ++pair) {
        Input input;
        if (pair >= 60) {
            input.axes = pair < 90 ? glm::vec2(0, 1) : glm::vec2(0, -1);
        }
        input.jump = pair == 69;
        input.commands.setTarget = pair == 60;
        const Screen screen = pair >= 100 && pair < 130 ? Screen::Help : Screen::Game;
        AdvancePair(session, fallback, screen, input);
        if (input.jump) {
            Require(game.GetPlayer().GetMode() == MoveMode::Jump, "The scheduled jump must lift the player.");
        }
        sample();
    }

    game.Restart(11);
    advance(5);
    const auto& jellies = physics.GetJellies();
    const auto authoredCount = scene.at("jellies").size();
    int consumed = 0;
    for (std::size_t index = 0; index < authoredCount && consumed < rules.growthCount; ++index) {
        if (!jellies.at(index).aiEnabled) {
            continue;
        }
        game.PlacePlayer(jellies.at(index).position - glm::vec3(2.8f, 0, 0));
        physics.MovePlayer({3, 0, 0}, static_cast<float>(frameSeconds));
        if (!jellies.at(index).absorbing) {
            continue;
        }
        advance(30);
        ++consumed;
        Require(jellies.at(index).IsConsumed() && state.score == consumed * rules.scorePerJelly,
            "Physical absorption must consume a jelly and score exactly once.");
    }
    game.PlacePlayer(away);
    const auto growthPairs = static_cast<int>(std::ceil(rules.growthSeconds / pairSeconds)) + 2;
    advance(growthPairs);
    Require(consumed == rules.growthCount && state.level == 2 && state.modelScale == rules.scales.at(1) &&
        state.systemColor != rules.initialView && state.judgedColor == state.renderedColor,
        "Real absorption must finish the color change and level-two growth.");

    for (const int stars : {3, 2}) {
        constexpr int scaleLevel = 4;
        game.Restart(seed);
        match.Restart(seed, Goal{ColorType::Cyan, scaleLevel});
        game.PlacePlayer(away);
        Input grow;
        grow.commands.directLevel = scaleLevel;
        AdvancePair(session, fallback, Screen::Game, grow);
        advance(growthPairs, Screen::Help);
        Require(state.level == scaleLevel, "Scale checkpoint must use the requested level.");

        // Set the timer checkpoint, then keep it fixed while the character lands and presses the live scale.
        const auto elapsed = rules.starSeconds + (stars == 3 ? 0 : frameSeconds);
        match.Update(state.remaining - (rules.limitSeconds - elapsed), {});
        const auto center = UnitySpace::ConvertVector(StageAsset::Vec3(scene.at("scaleTrigger").at("boundsCenter")));
        game.PlacePlayer(center + glm::vec3(0, 30, 0));
        advance(90, Screen::Help);
        Require(state.scaleDepth > rules.scaleDepth - 0.01f && state.outcome == Outcome::Playing,
            "The physical scale must stay pressed without clearing on the wrong color.");
        Input target;
        target.commands.setTarget = true;
        AdvancePair(session, fallback, Screen::Game, target);
        sample();
        Require(state.outcome == Outcome::Success && session.ReadFrame(Screen::Game).resultStars == stars,
            "The pressed scale must clear with the correct stars at the time boundary.");
    }

    game.Restart(seed);
    game.PlacePlayer(away);
    const auto limitPairs = static_cast<int>(std::ceil(rules.limitSeconds / pairSeconds));
    advance(limitPairs - 1);
    Require(state.remaining > 0 && state.outcome == Outcome::Playing, "The match ended before the time limit.");
    advance(2);
    Require(state.remaining == 0 && state.outcome == Outcome::Failing && !session.ReadFrame(Screen::Game).resultStars,
        "Zero time must enter the failure animation before showing the result.");
    advance(static_cast<int>(std::ceil(rules.failEventSeconds / pairSeconds)) + 1);
    Require(state.outcome == Outcome::Failure && session.ReadFrame(Screen::Game).resultStars == 0,
        "The failure animation must emit a zero-star result.");
    session.Restart();
    sample();
    Require(state.outcome == Outcome::Playing && state.remaining == rules.limitSeconds && state.score == 0 &&
        state.level == 1 && game.GetFixedSteps() == 0, "Restart must reset the timer, score, level and physics steps.");
    return samples;
}
}

#ifdef _WIN32
int wmain(int argc, wchar_t** argv)
#else
int main(int argc, char** argv)
#endif
{
    if (argc != 2) {
        std::cerr << "Pass the content directory containing play.json.\n";
        return 2;
    }
    try {
        const StageAsset::ContentSource content{std::filesystem::path(argv[1])};
        const auto scene = content.ReadJson("play.json");
        constexpr std::uint32_t seed = 47;
        using Event = std::pair<std::string, std::size_t>;
        std::vector<Event> events;
        Game game(content, scene, seed, [&](std::string_view event, std::size_t value) {
            events.emplace_back(std::string(event), value);
        });
        game.Restart(seed);
        events.clear();
        const auto reference = Replay(game, scene, seed, false);
        const auto referenceEvents = std::exchange(events, {});
        game.Restart(seed);
        events.clear();
        const auto fallback = Replay(game, scene, seed, true);
        Require(referenceEvents == events, "The fallback and a retry must preserve the game event sequence.");
        Require(reference.size() == fallback.size(), "The replays sampled different numbers of checkpoints.");
        for (std::size_t index = 0; index < reference.size(); ++index) {
            const auto& left = reference[index];
            const auto& right = fallback[index];
            Require(left.fixedSteps == right.fixedSteps && glm::distance(left.position, right.position) < 1e-5f,
                "The fallback changed fixed steps or player motion.");
            Require(left.status.score == right.status.score && left.status.level == right.status.level &&
                left.status.outcome == right.status.outcome && left.status.stars == right.status.stars &&
                left.status.targetType == right.status.targetType && left.status.targetLevel == right.status.targetLevel &&
                left.status.systemColor == right.status.systemColor && left.status.renderedColor == right.status.renderedColor &&
                left.status.judgedColor == right.status.judgedColor && left.status.scaleDepth == right.status.scaleDepth &&
                std::abs(left.status.remaining - right.status.remaining) < 1e-7,
                "The fallback changed time, scoring, color, growth, the scale or the outcome.");
        }
        std::cout << "30/60 FPS parity: movement, absorption, growth, scale stars, timeout and retry.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
