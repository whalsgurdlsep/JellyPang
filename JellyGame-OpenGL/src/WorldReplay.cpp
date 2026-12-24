#include "WorldReplay.h"

#include "NavMesh.h"
#include "GameSimulation.h"
#include "UnitySpace.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <iomanip>
#include <locale>
#include <optional>
#include <ostream>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace StageNine {
namespace {
using namespace StageAsset;
using namespace StageTwo;

constexpr double frameSeconds = 1.0 / 60.0;
constexpr double timerFrameSeconds = 0.25;
constexpr double fixedSeconds = 0.02;

glm::vec3 World(const Json& position)
{
    return UnitySpace::ConvertVector(Vec3(position));
}

glm::vec3 AwayFromActors(const Json& scene)
{
    // This checkpoint separates a timer or growth assertion from unrelated contacts in the live map.
    return World(scene.at("spawn")) - glm::vec3(3000, 0, 0);
}

class Replay {
public:
    Replay(const ContentSource& content, const Json& scene, std::ostream& trace)
        : scene(scene), trace(trace), game(content, scene, 10,
            [this](std::string_view event, std::size_t value) { RecordEvent(event, value); })
    {
    }

    void VerifyController(const ContentSource& content);
    void VerifyAuthoredMap();
    void VerifyMovement();
    void VerifyMapContacts();
    void VerifyAbsorption();
    void VerifyScale(int level, int extraTimerFrames, int stars);
    void VerifyTimeout();

private:
    struct Event {
        std::string name;
        std::size_t value;
    };

    void Require(bool condition, std::string_view message) const;
    void Row(std::string_view kind, std::string_view key);
    void Value(std::string_view kind, std::string_view key, long long value);
    void Sample(std::string_view key, glm::vec3 vector);
    void Snapshot(std::string_view name);
    void RecordEvent(std::string_view name, std::size_t value);
    std::size_t Count(std::string_view name, std::optional<std::size_t> value = {}) const;
    bool InOrder(const std::vector<std::string_view>& names) const;
    void Restart(std::string_view name, std::uint32_t seed, std::optional<Goal> goal = {});
    void Place(std::string_view name, glm::vec3 point);
    void Tick(int frames, const Input& input = {}, double seconds = frameSeconds, bool suspendTimer = false);
    void CheckReset();

    const Status& State() const { return game.GetSession().GetState(); }
    const Rules& GameRules() const { return game.GetSession().GetRules(); }

    const Json& scene;
    std::ostream& trace;
    std::string_view scenario = "authored";
    std::vector<Event> events;
    std::optional<std::size_t> tracedChocolateJelly;
    std::size_t frame = 0;
    double elapsed = 0;
    Game game;
};

void Replay::Require(bool condition, std::string_view message) const
{
    if (!condition) {
        throw std::runtime_error(std::string(scenario) + " at frame " + std::to_string(frame) + ": " +
            std::string(message));
    }
}

void Replay::Row(std::string_view kind, std::string_view key)
{
    trace << kind << ',' << scenario << ',' << frame << ',' << std::llround(elapsed * 1000000.0) << ',' << key << ',';
}

void Replay::Value(std::string_view kind, std::string_view key, long long value)
{
    Row(kind, key);
    trace << value << ",,,\n";
}

void Replay::Sample(std::string_view key, glm::vec3 vector)
{
    Require(std::isfinite(vector.x) && std::isfinite(vector.y) && std::isfinite(vector.z), "Nonfinite physics sample.");
    Row("sample", key);
    trace << ',' << vector.x << ',' << vector.y << ',' << vector.z << '\n';
}

void Replay::Snapshot(std::string_view name)
{
    const auto prefix = std::string(name) + '.';
    const auto& state = State();
    Value("state", prefix + "score", state.score);
    Value("state", prefix + "level", state.level);
    Value("state", prefix + "scale_mm", std::llround(state.modelScale * 1000));
    Value("state", prefix + "scale_depth_mm", std::llround(state.scaleDepth * 1000));
    Value("state", prefix + "goal_color", static_cast<int>(state.targetType));
    Value("state", prefix + "goal_level", state.targetLevel);
    Value("state", prefix + "stars", state.stars);
    Value("state", prefix + "outcome", static_cast<int>(state.outcome));
    Value("state", prefix + "remaining_ms", std::llround(state.remaining * 1000));
    const std::array colors{std::pair{"system", state.systemColor}, std::pair{"rendered", state.renderedColor},
        std::pair{"judged", state.judgedColor}};
    for (const auto& [label, color] : colors) {
        Value("state", prefix + label + "_r", color.r);
        Value("state", prefix + label + "_g", color.g);
        Value("state", prefix + label + "_b", color.b);
    }
}

void Replay::RecordEvent(std::string_view name, std::size_t value)
{
    events.push_back({std::string(name), value});
    constexpr std::array replayEvents{
        std::string_view("SessionStarted"), std::string_view("SpherePushed"), std::string_view("AbsorptionStarted"),
        std::string_view("JellyAbsorbed"), std::string_view("ColorCommitted"), std::string_view("GrowthStarted"),
        std::string_view("GrowthFinished"), std::string_view("ShrinkStarted"), std::string_view("ShrinkFinished"),
        std::string_view("LevelChanged"), std::string_view("ScaleEnter"), std::string_view("ScaleExit"),
        std::string_view("ScalePressed"), std::string_view("ClearJudgementMs"), std::string_view("SuccessResult"),
        std::string_view("FailureAnimationStarted"), std::string_view("OnFailAnimationFinished"),
        std::string_view("FailureResult")};
    const bool mapEvent = scenario == "map" && (name == "MachineSpawn" || name == "MachineSpawnMs" ||
        name == "MilkStepEnter" || name == "MilkStepExit" || name == "MilkHidden" ||
        name == "MilkRespawned" || name == "PuddingWiggle" ||
        (tracedChocolateJelly == value && (name == "ChocolateEnter" || name == "ChocolateExit")));
    if (mapEvent || std::find(replayEvents.begin(), replayEvents.end(), name) != replayEvents.end()) {
        Value("event", name, static_cast<long long>(value));
    }
}

std::size_t Replay::Count(std::string_view name, std::optional<std::size_t> value) const
{
    return std::count_if(events.begin(), events.end(), [=](const Event& event) {
        return event.name == name && (!value || event.value == *value);
    });
}

bool Replay::InOrder(const std::vector<std::string_view>& names) const
{
    auto next = names.begin();
    for (const auto& event : events) {
        if (next != names.end() && event.name == *next) {
            ++next;
        }
    }
    return next == names.end();
}

void Replay::Restart(std::string_view name, std::uint32_t seed, std::optional<Goal> goal)
{
    scenario = name;
    events.clear();
    tracedChocolateJelly.reset();
    frame = 0;
    elapsed = 0;
    Value("input", "restart_seed", seed);
    game.Restart(seed);
    if (goal) {
        Value("input", "goal_color", static_cast<int>(goal->color));
        Value("input", "goal_level", goal->level);
        game.GetSession().Restart(seed, goal);
    }
    CheckReset();
    Snapshot("restart");
}

void Replay::CheckReset()
{
    const auto& jellies = game.GetPhysics().GetJellies();
    const auto& state = State();
    Require(jellies.size() == scene.at("jellies").size() &&
        std::none_of(jellies.begin(), jellies.end(), [](const Jelly& jelly) { return jelly.IsConsumed() || jelly.absorbing; }) &&
        !game.GetPhysics().IsSteppingMilk() && state.score == 0 && state.level == 1 && state.stars == 0 &&
        state.outcome == Outcome::Playing && state.remaining == GameRules().limitSeconds && state.scaleDepth == 0 &&
        state.systemColor == GameRules().initialView && state.judgedColor == GameRules().initialJudged &&
        glm::distance(game.GetPhysics().PlayerPosition(), World(scene.at("spawn"))) < 0.002f,
        "Restart did not restore authored actors, player, timer, color and contacts.");
    Value("check", "restart_jellies", static_cast<long long>(jellies.size()));
}

void Replay::Place(std::string_view name, glm::vec3 point)
{
    Sample(std::string("checkpoint.") + std::string(name), point);
    game.PlacePlayer(point);
}

void Replay::Tick(int frames, const Input& input, double seconds, bool suspendTimer)
{
    Row("input", "advance_frames");
    trace << frames << ',' << std::lround(input.axes.x) << ',' << std::lround(input.axes.y) << ',' << input.jump << '\n';
    Value("input", "frame_us", std::llround(seconds * 1000000.0));
    if (input.commands.directLevel != 0) {
        Value("input", "debug_level", input.commands.directLevel);
    }
    if (suspendTimer) {
        Value("input", "suspend_timer", 1);
    }
    for (int index = 0; index < frames; ++index) {
        ++frame;
        elapsed += seconds;
        game.Advance(seconds, input, suspendTimer);
    }
    Value("timing", "fixed_steps", static_cast<long long>(game.GetFixedSteps()));
}

void Replay::VerifyController(const ContentSource& content)
{
    scenario = "controller";
    auto fixture = scene;
    fixture["wholeMap"] = false;
    fixture["colliders"] = Json::array();
    fixture["jellies"] = Json::array();
    const glm::quat identity(1, 0, 0, 0);
    const auto vector = [](glm::vec3 point) { return Json{{"x", point.x}, {"y", point.y}, {"z", point.z}}; };
    const auto box = [&](const char* id, glm::vec3 position, glm::vec3 size, glm::quat rotation) -> Json& {
        const auto matrix = UnitySpace::MakeTransform(position, rotation, glm::vec3(1));
        auto columns = Json::array();
        for (int i = 0; i < 4; ++i) {
            const auto& column = matrix[i];
            columns.push_back({{"x", column.x}, {"y", column.y}, {"z", column.z}, {"w", column.w}});
        }
        auto& colliders = fixture.at("colliders");
        colliders.push_back({{"id", id}, {"type", "BoxCollider"}, {"bodyId", ""}, {"localToWorld", columns},
            {"worldScale", vector(glm::vec3(1))}, {"center", vector(glm::vec3(0))}, {"size", vector(size)},
            {"rotation", {{"x", rotation.x}, {"y", rotation.y}, {"z", rotation.z}, {"w", rotation.w}}}, {"scale", false}});
        return colliders.back();
    };
    // Match the existing Windows controller fixture dimensions and movement schedule.
    box("floor", {0, -0.5f, 0}, {50, 1, 20}, identity);
    box("step", {3.5f, 0.15f, 0}, {2, 0.3f, 10}, identity);
    box("ramp", {9.5f, 0.7f, 0}, {6, 0.5f, 10}, glm::angleAxis(glm::radians(15.0f), glm::vec3(0, 0, 1)));
    auto& sphere = box("sphere", {17, 0.8f, 0}, {1, 1, 1}, identity);
    sphere.update({{"type", "SphereCollider"}, {"bodyId", "sphere"}, {"mass", 1}, {"radius", 0.8}});

    bool pushed = false;
    PhysicsWorld world(content, fixture, [&](std::string_view event, std::size_t) { pushed |= event == "SpherePushed"; });
    constexpr float seconds = 0.02f;
    const auto moveFor = [&](int frames, glm::vec3 displacement, bool simulate = false) {
        MoveResult result{};
        for (int i = 0; i < frames; ++i) {
            ++frame;
            elapsed += seconds;
            result = world.MovePlayer(displacement, seconds);
            if (simulate) {
                world.Simulate(seconds);
            }
        }
        return result;
    };
    world.PlacePlayer({0, 2.5f, 0});
    const auto grounded = moveFor(30, {0, -0.06f, 0});
    const auto base = grounded.position;
    Sample("fixture_ground", base);
    Require(grounded.grounded && base.y > 1.4f && base.y < 1.9f, "Capsule did not settle on the comparison floor.");
    float peak = base.y;
    MoveResult move{};
    for (int i = 0; i < 100; ++i) {
        move = moveFor(1, {0.1f, -0.04f, 0});
        peak = std::max(peak, move.position.y);
    }
    Sample("fixture_ramp", move.position);
    Require(move.position.x > 9.3f && peak > base.y + 0.5f, "Capsule did not climb the 0.30 m step and 15 degree ramp.");
    world.PlacePlayer({14, base.y, 0});
    moveFor(45, {0.1f, -0.02f, 0}, true);
    const auto displacement = world.BodyOffset("sphere");
    Sample("fixture_sphere_offset", displacement);
    Require(pushed && displacement.x > 0.4f, "Capsule contact did not push the original sphere fixture.");
    Value("check", "fixture_ground_step_ramp_push", 1);

    auto spawnFixture = fixture;
    spawnFixture["spawn"] = vector(UnitySpace::ConvertVector(base));
    constexpr std::uint32_t seed = 47;
    PhysicsWorld firstRound(content, spawnFixture, {}, seed);
    const auto initialContact = firstRound.MovePlayer(glm::vec3(0), seconds);
    const glm::vec3 firstInput(0.05f, -0.02f, 0);
    const auto initialMove = firstRound.MovePlayer(firstInput, seconds);
    firstRound.Restart(seed);
    firstRound.PlacePlayer(base);
    const auto retryContact = firstRound.MovePlayer(glm::vec3(0), seconds);
    const auto retryMove = firstRound.MovePlayer(firstInput, seconds);
    Require(initialContact.grounded && retryContact.grounded && initialMove.grounded == retryMove.grounded &&
        glm::distance(initialMove.position, retryMove.position) < 1e-5f,
        "A fresh spawn on the floor must have the same support and first movement as a restart.");
}

void Replay::VerifyAuthoredMap()
{
    scenario = "authored";
    frame = 0;
    elapsed = 0;
    const auto& map = scene.at("map");
    const auto& surfaces = map.at("floorSamples");
    Require(surfaces.size() >= 6, "Authored floor samples are missing.");
    for (const auto& sample : surfaces) {
        const std::string id = sample.at("id");
        const auto hit = game.GetPhysics().ProbeGround(id, World(sample.at("origin")),
            sample.at("distance").get<float>() + 1.0f);
        Require(hit && glm::distance(hit->position, World(sample.at("position"))) <= 0.002f &&
            glm::dot(hit->normal, World(sample.at("normal"))) >= 0.999f,
            "Floor ray does not match the authored shape " + id);
        Sample(id + ".hit", hit->position);
        Sample(id + ".normal", hit->normal);
    }
    Value("check", "floor_samples", static_cast<long long>(surfaces.size()));
    const StageThree::Navigation navigation(map);
    const auto& routes = map.at("patrolSegments");
    Require(!routes.empty(), "Authored patrol routes are missing.");
    for (std::size_t index = 0; index < routes.size(); ++index) {
        const auto& route = routes.at(index);
        const auto path = navigation.FindPath(World(route.at("from")), World(route.at("to")), route.at("areaMask"));
        const auto& corners = route.at("corners");
        Require(!path.corners.empty() && !corners.empty() && (path.complete ? "PathComplete" : "PathPartial") ==
            route.at("status").get<std::string>() && glm::distance(path.corners.front(), World(corners.front())) < 0.25f &&
            glm::distance(path.corners.back(), World(corners.back())) < 0.25f,
            "Detour route does not match authored reachability or endpoints.");
        const auto name = "patrol." + std::to_string(index);
        Value("check", name + ".complete", path.complete);
        Sample(name + ".start", path.corners.front());
        Sample(name + ".end", path.corners.back());
    }
    Value("check", "patrol_routes", static_cast<long long>(routes.size()));
}

void Replay::VerifyMovement()
{
    Restart("movement", 14);
    Tick(120);
    const auto spawn = game.GetPlayer().GetPosition();
    Sample("spawn", spawn);
    Require(spawn.y > -31 && spawn.y < -28.5f, "Player did not settle on the authored spawn cookie.");
    Tick(18, {{0, 1}});
    const auto walked = game.GetPlayer().GetPosition();
    Sample("walk", walked);
    Require(glm::distance(spawn, walked) > 2.0f && game.GetPlayer().GetMode() == MoveMode::Move,
        "Camera-relative input did not move the player.");
    Tick(1, {{0, 1}, {}, true});
    Tick(16);
    const auto jumped = game.GetPlayer().GetPosition();
    Sample("jump", jumped);
    Require(game.GetPlayer().GetMode() == MoveMode::Jump && jumped.y > walked.y + 1, "Jump did not lift the player.");
    Tick(75);
    Require(game.GetPlayer().GetMode() == MoveMode::Idle, "Player did not land after jumping.");
    Sample("land", game.GetPlayer().GetPosition());
    Value("check", "spawn_walk_jump_land", 1);
}

void Replay::VerifyMapContacts()
{
    Restart("map", 10);
    const auto& map = scene.at("map");
    const auto authored = scene.at("jellies").size();
    const auto& machines = map.at("machines");
    Require(machines.size() == 4, "Expected four authored spawn machines.");
    const auto& machine = machines.front();
    const double clip = machine.at("clipSeconds").get<double>() / machine.at("pitch").get<double>();
    const int before = static_cast<int>(std::floor(clip / frameSeconds));
    const std::string rotor = machine.at("rendererIds").front();
    Tick(before / 2);
    Require(game.GetPhysics().RotorTransform(rotor) != glm::mat4(1), "Machine rotor did not advance.");
    Tick(before - before / 2);
    Require(game.GetPhysics().GetJellies().size() == authored, "Machine spawned early.");
    Tick(2);
    Require(game.GetPhysics().GetJellies().size() == authored + machines.size(), "First cycle did not spawn once per machine.");
    const double cooldown = machine.at("cooldown");
    Tick(static_cast<int>(std::ceil(cooldown / frameSeconds)));
    Require(game.GetPhysics().GetJellies().size() == authored + 2 * machines.size(), "Second cycle did not spawn once per machine.");
    int spawnTimes = 0;
    for (const auto& event : events) {
        if (event.name == "MachineSpawnMs") {
            const double expected = clip + (spawnTimes < static_cast<int>(machines.size()) ? 0.0 : cooldown);
            Require(std::abs(event.value / 1000.0 - expected) <= frameSeconds + 0.001, "Machine spawned off schedule.");
            ++spawnTimes;
        }
    }
    Require(spawnTimes == 8 && Count("PatrolDeparted") > 0 && Count("PatrolWaiting") > 0 && Count("WanderDeparted") > 0,
        "Expected machine cycles or active patrol, wait and wander states are missing.");
    Value("check", "machine_spawns", spawnTimes);
    Value("check", "patrol_wait_wander", 1);

    const auto& milk = map.at("milk").front();
    const auto milkPoint = World(milk.at("collider").at("boundsCenter"));
    Place("milk_level_one", milkPoint);
    Tick(2);
    Require(game.GetPhysics().IsSteppingMilk() && State().level == 1 && Count("MilkHidden") == 0,
        "Level-one milk contact should change the surface without consumption.");
    Place("leave_milk", milkPoint + glm::vec3(0, 80, 0));
    Tick(2);
    Require(!game.GetPhysics().IsSteppingMilk(), "Milk contact did not clear on exit.");
    Tick(1, {{}, {false, false, 2}});
    Tick(95);
    Require(State().level == 2, "Could not prepare a grown player for milk.");
    Place("milk_level_two", milkPoint);
    Tick(2);
    Require(Count("MilkHidden") == 1 && State().level == 1, "Milk did not shrink and hide exactly once.");
    for (const auto& renderer : milk.at("hiddenRenderers")) {
        Require(game.GetPhysics().RendererHidden(renderer), "Consumed milk still shows a child renderer.");
    }
    Place("away_from_milk", World(scene.at("spawn")));
    const double delay = milk.at("respawnSeconds");
    Tick(static_cast<int>(std::floor(delay / frameSeconds)) - 10);
    Require(Count("MilkRespawned") == 0, "Milk respawned before the authored delay.");
    Tick(15);
    Require(Count("MilkRespawned") == 1 && Count("ShrinkFinished", 1) == 1,
        "Milk or the player's shrink animation did not finish.");
    for (const auto& renderer : milk.at("hiddenRenderers")) {
        Require(!game.GetPhysics().RendererHidden(renderer), "Respawned milk did not restore a child renderer.");
    }
    Place("respawned_milk", milkPoint);
    Tick(2);
    Require(game.GetPhysics().IsSteppingMilk() && Count("MilkHidden") == 1, "Respawned milk did not restore the trigger.");
    Snapshot("milk");

    const auto& pudding = map.at("pudding").front();
    const std::string puddingId = pudding.at("rendererId");
    Place("pudding", World(pudding.at("collider").at("boundsCenter")));
    Tick(2);
    Require(Count("PuddingWiggle") == 1 && game.GetPhysics().PuddingTime(puddingId).has_value(),
        "Player overlap did not animate the authored pudding.");
    Tick(75);
    Require(!game.GetPhysics().PuddingTime(puddingId).has_value(), "Pudding did not exit the animation.");
    Value("check", "pudding_clip", 1);

    const auto fluidPoint = World(map.at("chocolate").front().at("collider").at("boundsCenter"));
    const auto& jellies = game.GetPhysics().GetJellies();
    const auto found = std::find_if(jellies.begin(), jellies.end(), [](const Jelly& jelly) {
        return jelly.aiEnabled && !jelly.absorbing;
    });
    Require(found != jellies.end(), "No active jelly available for the chocolate handoff.");
    const auto index = static_cast<std::size_t>(found - jellies.begin());
    tracedChocolateJelly = index;
    Value("input", "chocolate_jelly", static_cast<long long>(index));
    game.GetPhysics().PlaceJelly(index, fluidPoint);
    Tick(8);
    const auto& floating = jellies.at(index);
    Require(Count("ChocolateEnter", index) == 1 && !floating.aiEnabled && !floating.gravityEnabled &&
        glm::length(floating.velocity) > 0.02f, "Chocolate did not take control of the AI body and apply flow.");
    Sample("chocolate_velocity", floating.velocity);
    game.GetPhysics().PlaceJelly(index, fluidPoint + glm::vec3(0, 240, 0));
    Tick(8);
    const auto& exited = jellies.at(index);
    Require(Count("ChocolateExit", index) == 1 && !exited.aiEnabled && exited.gravityEnabled,
        "Leaving chocolate did not restore gravity and keep AI disabled.");
    Value("check", "chocolate_enter_exit", 1);
}

void Replay::VerifyAbsorption()
{
    Restart("absorption", 11);
    Tick(10);
    const auto authored = scene.at("jellies").size();
    const auto& jellies = game.GetPhysics().GetJellies();
    int consumed = 0;
    for (std::size_t index = 0; index < authored && consumed < GameRules().growthCount; ++index) {
        const auto& jelly = jellies.at(index);
        if (!jelly.aiEnabled) {
            continue;
        }
        Place("approach_jelly", jelly.position - glm::vec3(2.8f, 0, 0));
        Value("input", "approach_jelly_id", static_cast<long long>(index));
        game.GetPhysics().MovePlayer({3, 0, 0}, static_cast<float>(frameSeconds));
        if (!jelly.absorbing) {
            continue;
        }
        Require(!jelly.aiEnabled && !jelly.gravityEnabled && jelly.trigger && !jelly.walking &&
            Count("AbsorptionStarted", index) == 1, "Capsule contact did not hand off the agent exactly once.");
        Tick(60);
        ++consumed;
        Require(jellies.at(index).IsConsumed() && Count("JellyAbsorbed", index) == 1 &&
            State().score == consumed * GameRules().scorePerJelly,
            "Absorption did not consume the jelly and apply precisely one score increase.");
    }
    Place("wait_for_growth", AwayFromActors(scene));
    Tick(static_cast<int>(std::ceil(GameRules().growthSeconds / frameSeconds)) + 2);
    Snapshot("grow");
    Require(consumed == GameRules().growthCount && State().level == 2 &&
        std::abs(State().modelScale - GameRules().scales.at(1)) < 0.001f && Count("GrowthFinished", 2) == 1 &&
        Count("JellyAbsorbed") == static_cast<std::size_t>(consumed) && State().score == consumed * GameRules().scorePerJelly &&
        State().systemColor != GameRules().initialView && State().judgedColor == State().renderedColor,
        "Physical jelly absorption did not complete color and growth changes.");
    Value("check", "absorbed_jellies", consumed);
}

void Replay::VerifyScale(int level, int extraTimerFrames, int stars)
{
    Restart(stars == 3 ? "scale_at_120" : "scale_after_120", 14, Goal{ColorType::Cyan, level});
    Place("wait_for_timer", AwayFromActors(scene));
    const int boundaryFrames = static_cast<int>(GameRules().starSeconds / timerFrameSeconds);
    Tick(boundaryFrames, {}, timerFrameSeconds);
    if (extraTimerFrames != 0) {
        Tick(extraTimerFrames, {}, fixedSeconds);
    }
    const double expectedElapsed = GameRules().starSeconds + extraTimerFrames * fixedSeconds;
    Require(std::abs(GameRules().limitSeconds - State().remaining - expectedElapsed) < 1e-9,
        "Timer schedule did not reach the expected star boundary.");

    Tick(1, {{}, {false, false, level}}, frameSeconds, true);
    Tick(static_cast<int>(std::ceil(GameRules().growthSeconds / frameSeconds)) + 2, {}, frameSeconds, true);
    Require(State().level == level && std::abs(State().modelScale - GameRules().scales.at(level - 1)) < 0.001f,
        "Player did not reach the authored size for the scale.");
    const auto center = World(scene.at("scaleTrigger").at("boundsCenter"));
    Place("scale", center + glm::vec3(0, 30, 0));
    Tick(180, {}, frameSeconds, true);
    const auto position = game.GetPlayer().GetPosition();
    Sample("scale_supported_player", position);
    Snapshot("pressed_wrong_color");
    Require(glm::distance(glm::vec2(position.x, position.z), glm::vec2(center.x, center.z)) < 0.1f && position.y > center.y &&
        State().scaleDepth > GameRules().scaleDepth - 0.01f && InOrder({"ScaleEnter", "ScalePressed"}) &&
        State().outcome == Outcome::Playing && State().score == 0 && game.GetSession().Classify(State().judgedColor) != ColorType::Cyan,
        "Grown player did not physically press the scale without clearing on the wrong color.");

    const bool checkExit = level == 4;
    if (checkExit) {
        Place("leave_scale", AwayFromActors(scene));
        Tick(90, {}, frameSeconds, true);
        Require(Count("ScaleExit") == 1 && State().scaleDepth == 0,
            "Leaving the physical scale did not release its contact and depth.");
        Place("return_to_scale", center + glm::vec3(0, 30, 0));
        Tick(180, {}, frameSeconds, true);
        Require(Count("ScaleEnter") == 2 && Count("ScalePressed") == 2 &&
            State().scaleDepth > GameRules().scaleDepth - 0.01f,
            "Returning to the physical scale did not press it again.");
    }

    // The separate absorption scenario verifies physical jelly hits. Here, replay the authored color events
    // while the original grown player stays on the scale so the check isolates live RGB rejudgement.
    int colorEvents = 0;
    for (std::size_t index = 0; index < scene.at("jellies").size() && colorEvents < 4; ++index) {
        if (scene.at("jellies").at(index).at("type") == static_cast<int>(ColorType::Cyan)) {
            Value("input", "inject_cyan_absorption_id", static_cast<long long>(index));
            game.GetSession().Absorb(ColorType::Cyan, index);
            ++colorEvents;
        }
    }
    Require(colorEvents == 4, "Authored cyan jelly inputs are missing.");
    Tick(20, {}, frameSeconds, true);
    Require(State().outcome == Outcome::Playing && State().renderedColor != State().judgedColor,
        "Uncommitted color should render while the pressed scale retains its previous judgment.");
    Tick(25, {}, frameSeconds, true);
    Require(State().outcome == Outcome::Success && State().stars == stars && State().level == level &&
        State().score == colorEvents * GameRules().scorePerJelly && Count("JellyAbsorbed") == static_cast<std::size_t>(colorEvents) &&
        State().judgedColor == GameRules().goalColors.at(static_cast<std::size_t>(ColorType::Cyan)) &&
        State().renderedColor == State().judgedColor && Count("SuccessResult", stars) == 1 &&
        Count("ClearJudgementMs", static_cast<std::size_t>(std::llround(expectedElapsed * 1000))) == 1 &&
        Count("ScaleExit") == static_cast<std::size_t>(checkExit) &&
        InOrder({"ScalePressed", "ColorCommitted", "ClearJudgementMs", "SuccessResult"}),
        "Color committed on the pressed scale without the expected success result and star count.");
    Snapshot("success");
}

void Replay::VerifyTimeout()
{
    Restart("timeout", 16);
    Tick(static_cast<int>(GameRules().limitSeconds / timerFrameSeconds), {}, timerFrameSeconds);
    Require(State().remaining == 0 && State().outcome == Outcome::Playing, "Timer did not reach zero at 150 seconds.");
    Snapshot("zero");
    Tick(1);
    Require(State().outcome == Outcome::Failing, "Zero did not start the failure animation.");
    Tick(80);
    Require(State().outcome == Outcome::Failing && Count("FailureResult") == 0, "Failure result appeared before its callback.");
    Tick(15);
    Require(State().outcome == Outcome::Failure && State().stars == 0 && Count("FailureResult", 0) == 1 &&
        InOrder({"FailureAnimationStarted", "OnFailAnimationFinished", "FailureResult"}),
        "Failure callback and zero-star result did not occur in order.");
    Snapshot("failure");
    Restart("after_failure", 17);
}
}

void RunReplay(const StageAsset::ContentSource& content, const StageAsset::Json& scene, std::ostream& trace)
{
    if (!scene.value("wholeMap", false) || scene.at("jellies").size() <= 41 || scene.at("world").size() <= 221 ||
        scene.at("colliders").size() <= 182) {
        throw std::runtime_error("Expected the complete authored map export in play.json.");
    }
    trace.imbue(std::locale::classic());
    trace << std::fixed << std::setprecision(6);
    trace << "kind,scenario,frame,time_us,key,value,x,y,z\n";
    trace << "check,all,0,0,replay_version,1,,,\n";
    Replay replay(content, scene, trace);
    replay.VerifyController(content);
    replay.VerifyAuthoredMap();
    replay.VerifyMovement();
    replay.VerifyMapContacts();
    replay.VerifyAbsorption();
    replay.VerifyScale(4, 0, 3);
    replay.VerifyScale(5, 1, 2);
    replay.VerifyTimeout();
    trace << "check,all,0,0,passed,1,,,\n";
    if (!trace) {
        throw std::runtime_error("Could not write the complete Stage 9 replay trace.");
    }
}
}
