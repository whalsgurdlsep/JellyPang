#include "GameCore.h"
#include "ModeRules.h"

#ifdef JELLYGAME_MULTIPLAYER
#include "MultiplayerWorld.h"
#include "ColorPaintArena.h"
#endif

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <utility>

namespace JellyCore {
using namespace StageTwo;

#ifndef JELLYGAME_MULTIPLAYER
// PhysX retains its existing offline, single-player frame ordering.
class LocalWorld {
public:
    LocalWorld(const StageAsset::ContentSource& content, const Json& scene, std::uint32_t seed, EventSink)
        : game(content, scene, seed, [this](std::string_view kind, std::size_t value) {
            if (report) {
                report(kind, value);
            }
        })
    {
    }

    bool AddPlayer(const std::string&, EventSink sink)
    {
        if (report) {
            return false;
        }
        report = std::move(sink);
        return true;
    }

    void RemovePlayer(const std::string&) { report = {}; }
    void Start(std::uint32_t seed, Goal goal) { game.GetSession().Restart(seed, goal); }
    void Move(const std::string&, double seconds, const Input& input) { game.Advance(seconds, input); }
    void Step(double) {}
    void ApplyMode(const ModeRules&, bool) {}
    const Session& GetSession(const std::string&) const { return game.GetSession(); }
    const PlayerMotor& GetPlayer(const std::string&) const { return game.GetPlayer(); }
    const PhysicsWorld& GetPhysics() const { return game.GetPhysics(); }
    bool IsSteppingMilk(const std::string&) const { return game.GetPhysics().IsSteppingMilk(); }

private:
    EventSink report;
    Game game;
};
#endif

GameCore::GameCore() = default;
GameCore::~GameCore() = default;

static PlayerState ReadState(const PlayerMotor& motor, const Session& session, bool steppingMilk)
{
    PlayerState state;
    state.position = motor.GetPosition();
    state.rotation = motor.GetRotation();
    state.motion = motor.GetMode();
    state.status = session.GetState();
    state.scaleBlending = session.IsScaleBlending();
    state.steppingMilk = steppingMilk;
    state.goalReached = session.Classify(state.status.systemColor) == state.status.targetType &&
        state.status.level == state.status.targetLevel;
    return state;
}

PlayerState ReadPlayer(const Game& game)
{
    return ReadState(game.GetPlayer(), game.GetSession(), game.GetPhysics().IsSteppingMilk());
}

void GameCore::Initialize(const StageAsset::ContentSource& content, const MatchConfig& settings)
{
    if (phase != Phase::Empty && phase != Phase::Ended) {
        throw std::logic_error("A match is already active");
    }
    world.reset();
    modes.reset();
    phase = Phase::Empty;
    players.clear();
    playerOrder.clear();
    tick = nextEvent = 0;
    events.clear();
    result = {};
    config = settings;
    scene = content.ReadJson("play.json");
    if (config.matchId.empty() || !SupportedMode(config.mode) || config.mapVersion.empty() ||
        config.rulesVersion.empty() || config.goal.color > ColorType::Yellow ||
        config.goal.level < 1 || config.goal.level > 5 || !std::isfinite(config.limitSeconds) ||
        config.limitSeconds <= 0 || !std::isfinite(config.fixedSeconds) || config.fixedSeconds <= 0 ||
        std::abs(scene.at("fixedSeconds").get<double>() - config.fixedSeconds) > 1e-8) {
        throw std::invalid_argument("Invalid match settings or incompatible fixed step");
    }
    config.fixedSeconds = scene.at("fixedSeconds");
    scene["limitSeconds"] = config.limitSeconds;
#ifndef JELLYGAME_MULTIPLAYER
    if (config.mode != "classic") {
        throw std::invalid_argument("Host modes require a Jolt build");
    }
#else
    paint.reset();
    if (config.mode == "color_paint") {
        paint = std::make_unique<ColorPaintArena>(scene, config.seed);
        scene["jellies"] = Json::array();
        scene["map"]["machines"] = Json::array();
    }
#endif
    if (config.mode == "survival") {
        scene["wholeMap"] = false;
        scene["colliders"] = scene["world"] = scene["jellies"] = Json::array();
    }
    clock.emplace(config.fixedSeconds, scene.at("maximumSeconds").get<double>());
    lastTime.reset();
    world = std::make_unique<World>(content, scene, config.seed, Reporter(""));
    phase = Phase::Ready;
}

EventSink GameCore::Reporter(const std::string& id)
{
    return [this, id](std::string_view kind, std::size_t value) {
        if (phase == Phase::Playing) {
            events.push_back({config.matchId, id, std::string(kind), tick, ++nextEvent, value});
        }
    };
}

bool GameCore::AddPlayer(const std::string& id, const std::string& name)
{
    if (phase != Phase::Ready || id.empty() || players.count(id) || !world->AddPlayer(id, Reporter(id))) {
        return false;
    }
    players.emplace(id, Participant{name});
    playerOrder.push_back(id);
    return true;
}

bool GameCore::RemovePlayer(const std::string& id)
{
    if ((phase != Phase::Ready && phase != Phase::Playing) || !players.count(id)) {
        return false;
    }
    if (phase == Phase::Playing && players.size() == 1) {
        EndMatch();
    }
    world->RemovePlayer(id);
    players.erase(id);
    playerOrder.erase(std::find(playerOrder.begin(), playerOrder.end(), id));
    if (modes) {
        modes->Leave(id);
        if (phase == Phase::Playing && modes->Finished()) {
            EndMatch();
        }
    }
    return true;
}

bool GameCore::StartMatch()
{
    if (phase != Phase::Ready || players.empty()) {
        return false;
    }
    phase = Phase::Playing;
    world->Start(config.seed, config.goal);
    modes = std::make_unique<ModeRules>(config, [this](const auto& id, auto kind, Counter value) {
        Reporter(id)(kind, value);
    });
    ModeRules::Roster initial;
    for (const auto& id : playerOrder) {
        auto& p = initial.emplace_back(id, ReadState(world->GetPlayer(id), world->GetSession(id), false)).second;
        p.name = players.at(id).name;
    }
    modes->Start(std::move(initial));
    world->ApplyMode(*modes, true);
    return true;
}

bool GameCore::SubmitInput(const std::string& playerId, const PlayerInput& input)
{
    const auto found = players.find(playerId);
    if (phase != Phase::Playing || found == players.end() || !modes->Active(playerId) || input.matchId != config.matchId ||
        !ValidInput(input) || input.sequence <= found->second.pending.sequence) {
        return false;
    }
    auto& pending = found->second.pending;
    pending.sequence = input.sequence;
    pending.axes = input.axes;
    // A newer movement packet may arrive before we consume a short jump.
    if (input.jumpPressed && input.jumpId > pending.jumpId) {
        pending.jumpId = input.jumpId;
        pending.jumpPressed = true;
    }
    return true;
}

void GameCore::ExpireMovement(const std::string& playerId)
{
    const auto found = players.find(playerId);
    if (found != players.end()) {
        // Keep the sequence and jump high-water marks across a route change.
        found->second.pending.axes = {};
    }
}

bool GameCore::FixedUpdate()
{
    if (phase != Phase::Playing) {
        return false;
    }
    modes->Prepare(++tick);
    world->ApplyMode(*modes, true);
    for (auto& [id, player] : players) {
        if (!modes->Active(id)) {
            player.pending.axes = {};
            player.pending.jumpPressed = false;
            continue;
        }
        Input input;
        input.axes = player.pending.axes;
        input.jump = std::exchange(player.pending.jumpPressed, false);
        world->Move(id, config.fixedSeconds, input);
        player.lastSequence = player.pending.sequence;
        player.lastJumpId = player.pending.jumpId;
    }
    world->Step(config.fixedSeconds);
    for (const auto& [id, player] : players) {
        if (modes->Active(id)) {
            modes->Sync(id, ReadState(world->GetPlayer(id), world->GetSession(id), world->IsSteppingMilk(id)));
        }
    }
    const auto* jellies = &world->GetPhysics().GetJellies();
#ifdef JELLYGAME_MULTIPLAYER
    if (paint && paint->Advance(modes->ElapsedMs())) {
        jellies = &paint->Jellies();
    }
#endif
    modes->Resolve(*jellies);
    world->ApplyMode(*modes, false);
    if (modes->Finished()) {
        EndMatch();
    }
    return true;
}

Counter GameCore::AdvanceTo(std::chrono::steady_clock::time_point now)
{
    if (phase != Phase::Playing || (lastTime && now <= *lastTime)) {
        return 0;
    }
    const double seconds = lastTime ? std::chrono::duration<double>(now - *lastTime).count() : 0;
    lastTime = now;
    const auto before = tick;
    clock->Advance(seconds, 1.0, [&](const FrameEvent& event) {
        if (event.phase == FramePhase::FixedUpdate) {
            FixedUpdate();
        }
    });
    return tick - before;
}

WorldSnapshot GameCore::GetSnapshot() const
{
    if (!world || (phase != Phase::Playing && phase != Phase::Ended)) {
        throw std::logic_error("No started match");
    }
    WorldSnapshot snapshot;
    snapshot.matchId = config.matchId;
    snapshot.mode = config.mode;
    snapshot.tick = tick;
    for (const auto& id : playerOrder) {
        const auto& player = players.at(id);
        auto state = modes->Player(id);
        state.id = id;
        state.name = player.name;
        state.lastSequence = player.lastSequence;
        state.lastJumpId = player.lastJumpId;
        snapshot.players.push_back(std::move(state));
    }
    AppendWorldObjects(snapshot, world->GetPhysics(), scene);
#ifdef JELLYGAME_MULTIPLAYER
    if (paint) {
        for (const auto& jelly : paint->Jellies()) {
            snapshot.jellies.push_back({jelly.id, jelly.visualTemplate, jelly.type, jelly.position,
                jelly.rotation, jelly.walkTime, jelly.walking});
        }
    }
#endif
    modes->WriteSnapshot(snapshot);
    if (phase == Phase::Ended) {
        snapshot.result = result;
    }
    return snapshot;
}

void AppendWorldObjects(WorldSnapshot& snapshot, const PhysicsWorld& physics, const Json& scene)
{
    const auto& authored = scene.at("jellies");
    const auto& active = physics.GetJellies();
    for (std::size_t index = 0; index < active.size(); ++index) {
        const auto& jelly = active[index];
        if (!jelly.IsConsumed()) {
            const auto id = !jelly.id.empty() ? jelly.id : index < authored.size() ? authored.at(index).at("id").get<std::string>() :
                "spawn-" + std::to_string(index);
            snapshot.jellies.push_back({id, jelly.visualTemplate, jelly.type, jelly.position,
                jelly.rotation, jelly.walkTime, jelly.walking, jelly.absorbing, jelly.targetPlayerId});
        }
    }
    for (const auto& item : scene.at("world")) {
        const auto& id = item.at("draw").at("id").get_ref<const std::string&>();
        const auto body = item.value("bodyId", std::string{});
        if (!body.empty()) {
            snapshot.bodies.emplace(body, physics.BodyTransform(body));
        }
        if (physics.RendererHidden(id)) {
            snapshot.hidden.insert(id);
        }
        if (const auto elapsed = physics.PuddingTime(id)) {
            snapshot.pudding.emplace(id, *elapsed);
        }
        const auto rotor = physics.RotorTransform(id);
        if (rotor != glm::mat4(1)) {
            snapshot.rotors.emplace(id, rotor);
        }
    }
}

std::vector<GameEvent> GameCore::ConsumeEvents()
{
    return std::exchange(events, {});
}

MatchResult GameCore::EndMatch()
{
    if (phase == Phase::Ended) {
        return result;
    }
    if (phase != Phase::Playing) {
        throw std::logic_error("Cannot end an unstarted match");
    }
    result = modes->Result(tick);
    phase = Phase::Ended;
    return result;
}
}
