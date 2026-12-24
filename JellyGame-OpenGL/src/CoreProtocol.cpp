#include "CoreProtocol.h"
#include "ModeRules.h"

#include <cmath>
#include <stdexcept>

namespace JellyCore {
namespace {
void Check(bool ok, const char* field)
{
    if (!ok) {
        throw std::invalid_argument(std::string("Invalid core field: ") + field);
    }
}

Counter ReadNumber(const Json& j, Counter maximum = 9007199254740991ULL)
{
    Check(j.is_number_integer() && (j.is_number_unsigned() || j.get<std::int64_t>() >= 0) &&
        j.get<Counter>() <= maximum, "integer");
    return j.get<Counter>();
}

float Scalar(const Json& j)
{
    Check(j.is_number() && std::isfinite(j.get<float>()), "finite number");
    return j.get<float>();
}

std::string Id(const Json& j)
{
    Check(j.is_string() && !j.get_ref<const std::string&>().empty(), "id");
    return j.get<std::string>();
}

const Json& Array(const Json& j)
{
    Check(j.is_array(), "array");
    return j;
}

Json Header(const char* type, const std::string& matchId)
{
    return {{"version", 1}, {"type", type}, {"matchId", matchId}};
}

std::string Match(const Json& j, const char* type)
{
    Check(ReadNumber(j.at("version")) == 1 && j.at("type") == type, "message type/version");
    return Id(j.at("matchId"));
}

Json Vector(glm::vec3 v)
{
    return {v.x, v.y, v.z};
}

Json Vector(glm::ivec3 v)
{
    return {v.x, v.y, v.z};
}

Json Rotation(glm::quat q)
{
    return {q.x, q.y, q.z, q.w};
}

glm::vec3 ReadVector(const Json& v)
{
    Check(Array(v).size() == 3, "vector");
    return {Scalar(v.at(0)), Scalar(v.at(1)), Scalar(v.at(2))};
}

glm::ivec3 ReadColor(const Json& v)
{
    Check(Array(v).size() == 3, "color");
    return {int(ReadNumber(v.at(0), 255)), int(ReadNumber(v.at(1), 255)), int(ReadNumber(v.at(2), 255))};
}

glm::quat ReadRotation(const Json& q)
{
    Check(Array(q).size() == 4, "quaternion");
    const glm::quat rotation(Scalar(q.at(3)), Scalar(q.at(0)), Scalar(q.at(1)), Scalar(q.at(2)));
    Check(std::abs(glm::dot(rotation, rotation) - 1) < 0.005f, "rotation length");
    return rotation;
}

Json Matrices(const std::map<std::string, glm::mat4>& matrices)
{
    auto result = Json::object();
    for (const auto& [id, matrix] : matrices) {
        auto values = Json::array();
        for (int col = 0; col < 4; ++col) {
            for (int row = 0; row < 4; ++row) {
                values.push_back(matrix[col][row]);
            }
        }
        result[id] = std::move(values);
    }
    return result;
}

void ReadMatrices(const Json& j, std::map<std::string, glm::mat4>& destination)
{
    Check(j.is_object(), "transforms");
    for (const auto& [id, values] : j.items()) {
        Check(!id.empty() && Array(values).size() == 16, "matrix");
        glm::mat4 m(1);
        for (int k = 0; k < 16; ++k) {
            m[k / 4][k % 4] = Scalar(values.at(k));
        }
        destination.emplace(id, m);
    }
}

Json PlayerJson(const PlayerState& player)
{
    const auto& s = player.status;
    Json result = {{"id", player.id}, {"name", player.name}, {"lastSequence", player.lastSequence},
        {"lastJumpId", player.lastJumpId}, {"position", Vector(player.position)}, {"rotation", Rotation(player.rotation)},
        {"motion", int(player.motion)}, {"scaleBlending", player.scaleBlending}, {"steppingMilk", player.steppingMilk},
        {"goalReached", player.goalReached}, {"score", s.score}, {"stars", s.stars}, {"level", s.level},
        {"systemColor", Vector(s.systemColor)}, {"renderedColor", Vector(s.renderedColor)},
        {"judgedColor", Vector(s.judgedColor)}, {"modelScale", s.modelScale}, {"cameraSize", s.cameraSize},
        {"scaleDepth", s.scaleDepth}, {"outcome", int(s.outcome)}, {"targetType", int(s.targetType)},
        {"targetLevel", s.targetLevel}, {"remaining", s.remaining}, {"failAnimationTime", s.failAnimationTime},
        {"absorbedSinceGrowth", s.absorbedSinceGrowth}, {"scoreMission", s.scoreMission},
        {"moveSpeed", s.moveSpeed}, {"jumpForce", s.jumpForce}};
    if (player.clearRank || player.kills || player.deaths || player.paintCount || !player.alive ||
        player.respawnAtMs || player.shieldUntilMs) {
        result.update({{"clearRank", player.clearRank}, {"kills", player.kills}, {"deaths", player.deaths},
            {"paintCount", player.paintCount}, {"alive", player.alive}, {"respawnAtMs", player.respawnAtMs},
            {"shieldUntilMs", player.shieldUntilMs}});
    }
    return result;
}

PlayerState ReadPlayerState(const Json& j)
{
    PlayerState p;
    p.id = Id(j.at("id"));
    p.name = j.at("name").get<std::string>();
    if (j.contains("alive") || j.contains("clearRank") || j.contains("kills") || j.contains("deaths") ||
        j.contains("paintCount") || j.contains("respawnAtMs") || j.contains("shieldUntilMs")) {
        p.alive = j.at("alive").get<bool>();
        p.clearRank = int(ReadNumber(j.at("clearRank"), 2147483647));
        p.kills = int(ReadNumber(j.at("kills"), 2147483647));
        p.deaths = int(ReadNumber(j.at("deaths"), 2147483647));
        p.paintCount = int(ReadNumber(j.at("paintCount"), 2147483647));
        p.respawnAtMs = ReadNumber(j.at("respawnAtMs"));
        p.shieldUntilMs = ReadNumber(j.at("shieldUntilMs"));
    }
    p.lastSequence = ReadNumber(j.at("lastSequence"));
    p.lastJumpId = ReadNumber(j.at("lastJumpId"));
    p.position = ReadVector(j.at("position"));
    p.rotation = ReadRotation(j.at("rotation"));
    p.motion = StageTwo::MoveMode(ReadNumber(j.at("motion"), 2));
    p.scaleBlending = j.at("scaleBlending").get<bool>();
    p.steppingMilk = j.at("steppingMilk").get<bool>();
    p.goalReached = j.at("goalReached").get<bool>();
    auto& s = p.status;
    s.score = int(ReadNumber(j.at("score"), 2147483647));
    s.stars = int(ReadNumber(j.at("stars"), 3));
    s.level = int(ReadNumber(j.at("level"), 5));
    s.targetLevel = int(ReadNumber(j.at("targetLevel"), 5));
    s.targetType = StageTwo::ColorType(ReadNumber(j.at("targetType"), 5));
    s.outcome = StageTwo::Outcome(ReadNumber(j.at("outcome"), 3));
    s.systemColor = ReadColor(j.at("systemColor"));
    s.renderedColor = ReadColor(j.at("renderedColor"));
    s.judgedColor = ReadColor(j.at("judgedColor"));
    s.modelScale = Scalar(j.at("modelScale"));
    s.cameraSize = Scalar(j.at("cameraSize"));
    s.scaleDepth = Scalar(j.at("scaleDepth"));
    s.remaining = j.at("remaining").get<double>();
    s.failAnimationTime = j.at("failAnimationTime").get<double>();
    s.absorbedSinceGrowth = int(ReadNumber(j.at("absorbedSinceGrowth"), 2147483647));
    s.scoreMission = j.at("scoreMission").get<bool>();
    s.moveSpeed = Scalar(j.at("moveSpeed"));
    s.jumpForce = Scalar(j.at("jumpForce"));
    Check(s.level > 0 && s.targetLevel > 0 && s.modelScale > 0 && s.cameraSize > 0 &&
        s.remaining >= 0 && s.failAnimationTime >= 0 && std::isfinite(s.remaining) &&
        std::isfinite(s.failAnimationTime), "player status");
    return p;
}
}

Json Encode(const MatchConfig& c)
{
    auto j = Header("match_config", c.matchId);
    j.update({{"mapVersion", c.mapVersion}, {"rulesVersion", c.rulesVersion}, {"mode", c.mode},
        {"seed", c.seed}, {"targetType", int(c.goal.color)}, {"targetLevel", c.goal.level},
        {"limitSeconds", c.limitSeconds}, {"fixedSeconds", c.fixedSeconds}});
    return j;
}

StageTwo::Goal ReadRoomGoal(const Json& j)
{
    constexpr std::array<std::string_view, 6> colors{"Red", "Green", "Blue", "Cyan", "Magenta", "Yellow"};
    const auto color = Id(j.at("targetColor"));
    const auto level = ReadNumber(j.at("targetScaleLevel"), 5);
    for (std::size_t i = 0; i < colors.size(); ++i) {
        if (colors[i] == color && level > 0) {
            return {StageTwo::ColorType(i), static_cast<int>(level)};
        }
    }
    throw std::invalid_argument("Invalid room goal");
}

MatchConfig ReadConfig(const Json& j)
{
    MatchConfig c;
    c.matchId = Match(j, "match_config");
    c.mapVersion = Id(j.at("mapVersion"));
    c.rulesVersion = Id(j.at("rulesVersion"));
    c.mode = Id(j.at("mode"));
    Check(SupportedMode(c.mode), "mode");
    c.seed = std::uint32_t(ReadNumber(j.at("seed"), 0xffffffffu));
    c.goal = {StageTwo::ColorType(ReadNumber(j.at("targetType"), 5)), int(ReadNumber(j.at("targetLevel"), 5))};
    c.limitSeconds = j.at("limitSeconds").get<double>();
    c.fixedSeconds = j.at("fixedSeconds").get<double>();
    Check(c.goal.level > 0 && c.fixedSeconds > 0 && c.limitSeconds > 0 &&
        std::isfinite(c.fixedSeconds) && std::isfinite(c.limitSeconds), "match settings");
    return c;
}

Json Encode(const PlayerInput& input)
{
    auto j = Header("player_input", input.matchId);
    j.update({{"sequence", input.sequence}, {"jumpId", input.jumpId}, {"jumpPressed", input.jumpPressed},
        {"moveX", input.axes.x}, {"moveY", input.axes.y}});
    return j;
}

bool ValidInput(const PlayerInput& input)
{
    return !input.matchId.empty() && input.sequence > 0 && input.sequence <= 9007199254740991ULL &&
        input.jumpId <= 9007199254740991ULL && (!input.jumpPressed || input.jumpId != 0) &&
        std::abs(input.axes.x) <= 1 && std::abs(input.axes.y) <= 1;
}

PlayerInput ReadInput(const Json& j)
{
    const PlayerInput input{Match(j, "player_input"), ReadNumber(j.at("sequence")), ReadNumber(j.at("jumpId")),
        {Scalar(j.at("moveX")), Scalar(j.at("moveY"))}, j.at("jumpPressed").get<bool>()};
    Check(ValidInput(input), "input");
    return input;
}

Json Encode(const WorldSnapshot& snapshot)
{
    auto j = Header("world_snapshot", snapshot.matchId);
    j.update({{"mode", snapshot.mode}, {"tick", snapshot.tick}, {"players", Json::array()},
        {"jellies", Json::array()}, {"bodies", Matrices(snapshot.bodies)}, {"rotors", Matrices(snapshot.rotors)},
        {"pudding", snapshot.pudding}, {"hidden", snapshot.hidden}});
    if (snapshot.result) {
        j["result"] = Encode(*snapshot.result);
    }
    if (snapshot.elapsedMs) {
        j["elapsedMs"] = snapshot.elapsedMs;
    }
    if (!snapshot.tiles.empty()) {
        j.update({{"cycle", snapshot.cycle}, {"nextWaveMs", snapshot.nextWaveMs}, {"tiles", Json::array()}});
        for (const auto& t : snapshot.tiles) {
            j["tiles"].push_back({{"id", t.id}, {"phase", t.phase}, {"position", Vector(t.position)},
                {"untilMs", t.untilMs}});
        }
    }
    for (const auto& player : snapshot.players) {
        j.at("players").push_back(PlayerJson(player));
    }
    for (const auto& jelly : snapshot.jellies) {
        j.at("jellies").push_back({{"id", jelly.id}, {"visualTemplate", jelly.visualTemplate},
            {"type", int(jelly.type)}, {"position", Vector(jelly.position)}, {"rotation", Rotation(jelly.rotation)},
            {"walkTime", jelly.walkTime}, {"walking", jelly.walking}, {"absorbing", jelly.absorbing}});
        auto& item = j.at("jellies").back();
        if (!jelly.ownerId.empty()) {
            item["ownerId"] = jelly.ownerId;
        }
        if (jelly.tint) {
            item["tint"] = Vector(*jelly.tint);
        }
        if (jelly.tileId >= 0) {
            item["tileId"] = jelly.tileId;
            item["fallenAtMs"] = jelly.fallenAtMs;
        }
        if (!jelly.targetPlayerId.empty()) {
            j.at("jellies").back()["targetPlayerId"] = jelly.targetPlayerId;
        }
    }
    return j;
}

WorldSnapshot ReadSnapshot(const Json& j)
{
    WorldSnapshot snapshot;
    snapshot.matchId = Match(j, "world_snapshot");
    snapshot.tick = ReadNumber(j.at("tick"));
    snapshot.mode = Id(j.at("mode"));
    Check(SupportedMode(snapshot.mode), "snapshot mode");
    if (j.contains("result")) {
        snapshot.result = ReadResult(j.at("result"));
        Check(snapshot.result->matchId == snapshot.matchId && snapshot.result->tick == snapshot.tick, "final state");
    }
    if (j.contains("elapsedMs")) {
        snapshot.elapsedMs = ReadNumber(j.at("elapsedMs"));
    }
    if (snapshot.mode == "survival") {
        snapshot.cycle = int(ReadNumber(j.at("cycle"), 2147483647));
        snapshot.nextWaveMs = ReadNumber(j.at("nextWaveMs"));
        for (const auto& data : Array(j.at("tiles"))) {
            const auto id = ReadNumber(data.at("id"), 24);
            const auto phase = Id(data.at("phase"));
            Check(id == snapshot.tiles.size() && (phase == "normal" || phase == "blinking" || phase == "gone"),
                "survival platform");
            snapshot.tiles.push_back({int(id), ReadVector(data.at("position")), phase, ReadNumber(data.at("untilMs"))});
        }
        Check(snapshot.tiles.size() == 25, "platform count");
    }
    std::set<std::string> seen;
    for (const auto& data : Array(j.at("players"))) {
        auto player = ReadPlayerState(data);
        Check(seen.insert(player.id).second, "duplicate player");
        snapshot.players.push_back(std::move(player));
    }
    const auto playerIds = seen;
    seen.clear();
    for (const auto& data : Array(j.at("jellies"))) {
        const auto id = Id(data.at("id"));
        Check(seen.insert(id).second, "duplicate jelly");
        const auto& index = data.at("visualTemplate");
        const int visual = index.is_number_integer() && index == -1 ? -1 : int(ReadNumber(index, 2147483647));
        snapshot.jellies.push_back({id, visual, StageTwo::ColorType(ReadNumber(data.at("type"), 9)),
            ReadVector(data.at("position")), ReadRotation(data.at("rotation")), Scalar(data.at("walkTime")),
            data.at("walking").get<bool>(), data.at("absorbing").get<bool>(), data.value("targetPlayerId", std::string{})});
        auto& jelly = snapshot.jellies.back();
        if (data.contains("tint")) {
            jelly.tint = ReadColor(data.at("tint"));
        }
        if (data.contains("ownerId")) {
            jelly.ownerId = Id(data.at("ownerId"));
            Check(snapshot.mode == "color_paint" && playerIds.count(jelly.ownerId) && jelly.tint, "paint owner");
        }
        if (snapshot.mode == "survival") {
            jelly.tileId = int(ReadNumber(data.at("tileId"), 24));
            jelly.fallenAtMs = ReadNumber(data.at("fallenAtMs"));
        }
        Check(!data.contains("targetPlayerId") || (jelly.absorbing && playerIds.count(jelly.targetPlayerId)),
            "absorption target");
    }
    ReadMatrices(j.at("bodies"), snapshot.bodies);
    ReadMatrices(j.at("rotors"), snapshot.rotors);
    Check(j.at("pudding").is_object(), "pudding");
    for (const auto& [id, time] : j.at("pudding").items()) {
        Check(!id.empty() && Scalar(time) >= 0, "pudding time");
        snapshot.pudding.emplace(id, Scalar(time));
    }
    for (const auto& id : Array(j.at("hidden"))) {
        Check(snapshot.hidden.insert(Id(id)).second, "duplicate renderer");
    }
    return snapshot;
}

Json Encode(const GameEvent& event)
{
    auto j = Header("game_event", event.matchId);
    j.update({{"tick", event.tick}, {"playerId", event.playerId}, {"kind", event.kind},
        {"eventId", event.eventId}, {"value", event.value}});
    return j;
}

GameEvent ReadEvent(const Json& j)
{
    GameEvent e{Match(j, "game_event"), j.at("playerId").get<std::string>(), Id(j.at("kind")),
        ReadNumber(j.at("tick")), ReadNumber(j.at("eventId")), ReadNumber(j.at("value"))};
    Check(e.eventId != 0, "eventId");
    return e;
}

Json Encode(const MatchResult& result)
{
    auto j = Header("match_result", result.matchId);
    j.update({{"tick", result.tick}, {"reason", result.reason}, {"standings", Json::array()}});
    if (!result.winnerId.empty()) {
        j["winnerId"] = result.winnerId;
    }
    for (const auto& entry : result.standings) {
        j.at("standings").push_back({{"playerId", entry.playerId}, {"score", entry.score}, {"rank", entry.rank}});
    }
    return j;
}

MatchResult ReadResult(const Json& j)
{
    MatchResult result{Match(j, "match_result"), Id(j.at("reason")), ReadNumber(j.at("tick"))};
    std::set<std::string> ids;
    for (const auto& data : Array(j.at("standings"))) {
        const auto id = Id(data.at("playerId"));
        Check(ids.insert(id).second, "duplicate standing");
        result.standings.push_back({id, int(ReadNumber(data.at("score"), 2147483647)),
            int(ReadNumber(data.at("rank"), 2147483647))});
    }
    if (j.contains("winnerId")) {
        result.winnerId = Id(j.at("winnerId"));
        Check(!result.standings.empty() && result.standings.front().playerId == result.winnerId &&
            result.standings.front().rank == 1, "invalid winner");
    }
    Check(result.reason != "aborted" || result.standings.empty(), "aborted result");
    return result;
}

bool ReceiveHistory::Accept(
    const WorldSnapshot& snapshot)
{
    if (snapshot.matchId != matchId ||
        receivedResult) {
        return false;
    }

    if (latestTick) {
        if (snapshot.tick < *latestTick) {
            return false;
        }

        if (snapshot.tick == *latestTick &&
            !snapshot.result.has_value()) {
            return false;
        }
    }

    latestTick = snapshot.tick;
    receivedResult = snapshot.result.has_value();

    return true;
}

bool ReceiveHistory::Accept(const GameEvent& event)
{
    return event.matchId == matchId && event.eventId != 0 && eventIds.insert(event.eventId).second;
}
}
