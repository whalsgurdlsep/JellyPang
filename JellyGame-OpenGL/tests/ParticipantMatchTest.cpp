#include "ParticipantMatch.h"

#include <functional>
#include <iostream>
#include <stdexcept>

namespace {
using namespace JellyServer;
using namespace std::chrono_literals;
using JellyCore::Counter;
using Json = StageAsset::Json;

void Check(bool condition, const std::string& reason)
{
    if (!condition) {
        throw std::runtime_error(reason);
    }
}

bool Throws(const std::function<void()>& action)
{
    try {
        action();
    } catch (const Json::exception&) {
        return true;
    } catch (const std::invalid_argument&) {
        return true;
    }
    return false;
}

// Three players. The second one judges.
struct Fixture {
    Fixture() : match(Config(), "p2", {{"p1", "A"}, {"p2", "B"}, {"p3", "C"}}, {8s, 3s}) {}

    static JellyCore::MatchConfig Config()
    {
        JellyCore::MatchConfig config;
        config.matchId = "server-1-1";
        config.mapVersion = "stage9";
        config.rulesVersion = "classic-1";
        config.mode = "classic";
        config.fixedSeconds = 0.02;
        config.limitSeconds = 150;
        return config;
    }

    static JellyCore::WorldSnapshot State(Counter tick, const std::vector<std::string>& ids = {"p1", "p2", "p3"})
    {
        JellyCore::WorldSnapshot state;
        state.matchId = "server-1-1";
        state.mode = "classic";
        state.tick = tick;
        for (const auto& id : ids) {
            JellyCore::PlayerState player;
            player.id = player.name = id;
            player.status.targetType = StageTwo::ColorType::Red;
            player.status.level = player.status.targetLevel = 1;
            player.status.modelScale = player.status.cameraSize = 1;
            state.players.push_back(player);
        }
        return state;
    }

    static JellyCore::WorldSnapshot LastState(Counter tick, const std::vector<std::string>& ids = {"p1", "p2", "p3"})
    {
        auto state = State(tick, ids);
        state.result = JellyCore::MatchResult{"server-1-1", "time_limit", tick};
        for (const auto& id : ids) {
            state.result->standings.push_back({id, 5, int(state.result->standings.size()) + 1});
        }
        state.result->winnerId = ids.front();
        return state;
    }

    static Json Input(Counter sequence, Counter jump = 0)
    {
        auto input = Encode(JellyCore::PlayerInput{"server-1-1", sequence, jump, {1, 0}, jump != 0});
        input["senderId"] = "p2";
        return input;
    }

    static Json Event(Counter id, const std::string& player = "p1")
    {
        return Encode(JellyCore::GameEvent{"server-1-1", player, "JellyAbsorbed", 3, id, 0});
    }

    bool Pass(const JellyCore::WorldSnapshot& state) { return match.PassOutput(Encode(state), now).has_value(); }

    ParticipantMatch match;
    TimePoint now{1h};
};

void Inputs()
{
    Fixture f;
    Check(!f.match.PassInput("p1", f.Input(1), f.now, f.now), "Input before the start");
    f.match.Start(f.now);
    const auto passed = f.match.PassInput("p1", f.Input(5, 2), f.now, f.now);
    Check(passed && passed->at("senderId") == "p1" && passed->at("sequence") == 5 && passed->at("jumpId") == 2 &&
        passed->at("jumpPressed") == true && passed->at("moveX") == 1, "Wrong input for the judge");
    Check(!f.match.PassInput("p1", f.Input(5, 2), f.now, f.now) && !f.match.PassInput("p1", f.Input(4), f.now, f.now),
        "Input passed on twice");
    Check(f.match.PassInput("p3", f.Input(1), f.now, f.now).has_value(), "Players share a sequence");
    Check(!f.match.PassInput("p1", f.Input(6), f.now - 300ms, f.now) &&
        f.match.PassInput("p1", f.Input(6), f.now - 299ms, f.now), "Wrong lifetime");
    auto broken = f.Input(9);
    broken["moveX"] = 2;
    Check(Throws([&] { f.match.PassInput("p1", broken, f.now, f.now); }) &&
        Throws([&] { f.match.PassInput("p1", {{"type", "player_input"}}, f.now, f.now); }), "Broken input accepted");
    // The world may not have used the last inputs of a lost connection. The new one continues after the world.
    f.match.PlayerReturned("p1");
    Check(f.match.PassInput("p1", f.Input(4), f.now, f.now).has_value(), "Input after a return refused");
}

void States()
{
    Fixture f;
    Check(!f.Pass(f.State(0)), "State before the start");
    f.match.Start(f.now);
    Check(f.Pass(f.State(0)) && f.Pass(f.State(3)) && !f.Pass(f.State(3)) && !f.Pass(f.State(2)), "Wrong order of states");
    auto other = f.State(4);
    other.matchId = "server-1-2";
    auto mode = f.State(4);
    mode.mode = "eat_battle";
    Check(Throws([&] { f.Pass(other); }) && Throws([&] { f.Pass(mode); }), "State of another match");
    Check(Throws([&] { f.Pass(f.State(4, {"p1", "p2"})); }) && Throws([&] { f.Pass(f.State(4, {"p1", "p2", "p3", "p4"})); }),
        "Wrong players accepted");
    // The judge hears of a departure later than the server.
    f.match.RemovePlayer("p3");
    Check(f.Pass(f.State(4)) && f.Pass(f.State(5, {"p1", "p2"})), "State around a departure refused");

    // A large state comes in pieces and leaves as a whole.
    auto large = f.State(6, {"p1", "p2"});
    for (int i = 0; i < 1500; ++i) {
        large.hidden.insert("renderer-with-a-rather-long-name-" + std::to_string(i));
    }
    large.players[0].name.assign(30000, 'x');
    const auto frames = StageFive::PackState(Encode(large), 1, 0);
    Check(frames.size() > 2, "State too small for this test");
    for (std::size_t i = 0; i < frames.size(); ++i) {
        const auto output = f.match.PassOutput(Json::parse(frames[i]), f.now);
        Check(output.has_value() == (i + 1 == frames.size()), "Incomplete state passed on");
        Check(!output || *output == Encode(large), "Large state changed");
    }
    // A piece is missing. The next state does not wait for it.
    auto next = large;
    next.tick = 7;
    Check(!f.match.PassOutput(Json::parse(StageFive::PackState(Encode(next), 1, 0)[0]), f.now), "Piece passed on");
    Check(f.Pass(f.State(8, {"p1", "p2"})), "State after a missing piece refused");

    Check(f.match.PassOutput(f.Event(1), f.now) && !f.match.PassOutput(f.Event(1), f.now) &&
        f.match.PassOutput(f.Event(2, ""), f.now), "Wrong events");
    Check(Throws([&] { f.match.PassOutput(f.Event(3, "p9"), f.now); }), "Event of a stranger");
}

void Results()
{
    {
        Fixture f;
        f.match.Start(f.now);
        const auto last = f.LastState(9);
        const auto result = Encode(*last.result);
        Check(f.Pass(f.State(9)) && !f.match.ReceiveResult(result), "Result without the last state");
        // The last departure can end a match without another step, so the tick may repeat.
        Check(!f.Pass(last), "Standings shown before the end is certain");
        Check(f.match.PassOutput(f.Event(4), f.now).has_value(), "Event of the last step lost");
        const auto final = f.match.ReceiveResult(result);
        Check(final && final->state == Encode(last) && final->result == result && f.match.Failure(f.now).empty(),
            "Wrong end of the match");
    }
    const auto refused = [](const std::string& description, const auto& change, bool both) {
        Fixture f;
        f.match.Start(f.now);
        auto last = f.LastState(9);
        auto other = last;
        change(*other.result);
        f.Pass(both ? other : last);
        Check(!f.match.ReceiveResult(Encode(*other.result)) && f.match.Failure(f.now) == "invalid_result", description);
    };
    using Result = JellyCore::MatchResult;
    refused("Another score", [](Result& r) { r.standings[1].score = 6; }, false);
    refused("Another reason", [](Result& r) { r.reason = "eliminated"; }, false);
    refused("Two equal ranks", [](Result& r) { r.standings[1].rank = 1; }, true);
    refused("Missing player", [](Result& r) { r.standings.pop_back(); }, true);
    refused("Unknown player", [](Result& r) { r.standings[2].playerId = "p9"; }, true);
    refused("No players", [](Result& r) { r = {"server-1-1", "aborted", 9}; }, true);

    // The separate result never comes.
    Fixture f;
    f.match.Start(f.now);
    f.Pass(f.LastState(9));
    Check(f.match.Failure(f.now + 2999ms).empty() && f.match.Failure(f.now + 3s) == "host_stalled", "Endless wait");
}

void Stalls()
{
    Fixture f;
    Check(!f.match.Deadline() && f.match.Failure(f.now + 1h).empty(), "Limit before the start");
    f.match.Start(f.now + 1s);
    Check(f.match.Deadline() == f.now + 9s && f.match.Failure(f.now + 9s) == "host_stalled", "No first state");
    f.now += 5s;
    f.Pass(f.State(1));
    f.now += 5s;
    // Neither the same state again nor an event proves that the world goes on.
    f.Pass(f.State(1));
    f.match.PassOutput(f.Event(1), f.now);
    Check(f.match.Failure(f.now).empty() && f.match.Failure(f.now + 3s) == "host_stalled", "Stall not noticed");
    f.Pass(f.State(2));
    Check(f.match.Failure(f.now + 3s).empty(), "Running match stopped");

    Check(f.match.PassStateRequest(f.now) && !f.match.PassStateRequest(f.now + 249ms) &&
        f.match.PassStateRequest(f.now + 250ms), "Requests not combined");
    f.match.Refuse("test");
    Check(f.match.Summary() ==
        "server-1-1 judged by p2: 2 states (ticks 1 to 2) and 0 inputs passed on, 1 x old state, 1 x test",
        "Wrong summary: " + f.match.Summary());

    const Json ready{{"mapVersion", "stage9"}, {"rulesVersion", "classic-1"}, {"routesReady", true}, {"assetsReady", true}};
    auto old = ready;
    old["rulesVersion"] = "classic-0";
    Check(f.match.ConfirmsWorld(ready) && !f.match.ConfirmsWorld(old) &&
        Throws([&] { f.match.ConfirmsWorld(Json::object()); }), "Wrong world confirmed");
    Check(Throws([] { ParticipantMatch(Fixture::Config(), "p9", {{"p1", "A"}}, {}); }), "A stranger judges");
}
}

int main()
{
    try {
        Inputs();
        States();
        Results();
        Stalls();
        std::cout << "Participant match passed\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
