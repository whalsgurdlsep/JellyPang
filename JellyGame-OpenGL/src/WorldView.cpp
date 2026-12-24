#include "WorldView.h"
#include "UnitySpace.h"

#include <cmath>
#include <glm/gtc/matrix_transform.hpp>
#include <stdexcept>

namespace StageFive {
using namespace StageAsset;

void WorldView::ReadLocal(const StageTwo::Game& game, glm::vec3 cameraPosition)
{
    if (!local && (!jellies.empty() || !tiles.empty())) {
        *this = WorldView{};
    }
    local = &game.GetPhysics();
    player = JellyCore::ReadPlayer(game);
    others.clear();
    tick = game.GetFixedSteps();
    paused = game.IsPaused();
    camera = cameraPosition;
    cameraRotation = game.GetCameraRotation();
    goalColors = game.GetSession().GetRules().goalColors;
}

void WorldView::ReadSnapshot(const JellyCore::WorldSnapshot& snapshot, const std::string& localId,
    const Json& data)
{
    WorldView next;
    next.tick = snapshot.tick;
    next.mode = snapshot.mode;
    next.elapsedMs = snapshot.elapsedMs;
    next.tiles = snapshot.tiles;
    next.result = snapshot.result;
    for (std::size_t index = 0; index < snapshot.players.size(); ++index) {
        const auto& state = snapshot.players[index];
        if (state.id == localId) {
            next.player = state;
            next.player.rosterIndex = index;
        } else {
            next.others.emplace_back(state);
            next.others.back().rosterIndex = index;
        }
    }
    if (next.player.id.empty()) {
        throw std::invalid_argument("Missing local player in snapshot");
    }
    const auto offset = UnitySpace::ConvertVector(Vec3(data.at("cameraOffset")));
    next.cameraOffset = offset;
    next.camera = next.CameraTarget() + offset;
    next.cameraRotation = Rotation(data.at("cameraRotation"));
    const auto& collider = data.at("playerCollider");
    const float halfHeight = 0.5f * collider.at("height").get<float>();
    const float centerY = Vec3(collider.at("center")).y;
    next.headOffset = halfHeight + centerY;
    if (!next.tiles.empty()) {
        // The arena camera looks directly at the floor, independently of the classic scene pitch.
        next.cameraRotation = UnitySpace::ConvertRotation(glm::quatLookAtRH(glm::normalize(-offset), glm::vec3(0, 1, 0)));
        next.footOffset = halfHeight - centerY;
        // Survival snapshots follow the web's foot position. Render the model at its pivot.
        next.player.position.y += next.footOffset * next.player.status.modelScale;
        for (auto& other : next.others) {
            other.position.y += next.footOffset * other.status.modelScale;
            other.displayPosition = other.position;
        }
    }
    for (const auto& entry : data.at("colorRules")) {
        next.goalColors.at(entry.at("type").get<std::size_t>()) =
            glm::ivec3(glm::round(glm::vec3(Color(entry.at("color"))) * 255.0f));
    }
    // Authored draws use scene indices. Absent IDs in a full frame stay hidden.
    std::map<std::string, std::size_t> indices;
    for (const auto& source : data.at("jellies")) {
        indices.emplace(source.at("id").get<std::string>(), next.jellies.size());
        next.jellies.emplace_back().consumed = true;
    }
    std::size_t pickupIndex = 0;
    for (const auto& state : snapshot.jellies) {
        if (state.visualTemplate >= 0) {
            data.at("map").at("templates").at(static_cast<std::size_t>(state.visualTemplate));
        }
        auto& jelly = state.visualTemplate < 0 ? next.jellies.at(indices.at(state.id)) : next.jellies.emplace_back();
        if (state.tint && (next.mode != "color_paint" || !state.ownerId.empty())) {
            next.tints[state.id] = glm::vec3(*state.tint) / 255.0f;
        }
        jelly.id = state.id;
        jelly.targetPlayerId = state.targetPlayerId;
        jelly.consumed = false;
        jelly.visualTemplate = state.visualTemplate;
        jelly.type = state.type;
        jelly.position = state.position;
        jelly.rotation = state.rotation;
        jelly.walkTime = state.walkTime;
        jelly.walking = state.walking;
        jelly.absorbing = state.absorbing;
        if (next.mode == "color_paint" && state.visualTemplate >= 0) {
            const float seconds = next.elapsedMs * 0.001f;
            const float index = static_cast<float>(pickupIndex++);
            jelly.position.y += state.walking ? std::abs(std::sin(seconds * 9 + index)) * 0.28f :
                std::sin(seconds * 3 + index * 0.7f) * 0.07f;
            if (!state.walking) {
                jelly.rotation = glm::angleAxis(index * 0.9f + seconds * 0.25f, glm::vec3(0, 1, 0));
            }
        } else if (!next.tiles.empty() && state.visualTemplate >= 0) {
            // Use the existing random template as the web palette index. No extra gameplay RNG draw.
            static constexpr std::array<glm::ivec3, 6> palette{{
                {248, 113, 113}, {96, 165, 250}, {52, 211, 153},
                {251, 191, 36}, {192, 132, 252}, {45, 212, 191}
            }};
            if (!state.tint) {
                next.tints[state.id] = glm::vec3(palette.at(state.visualTemplate)) / 255.0f;
            }
            const float phase = static_cast<float>(pickupIndex++);
            float yaw = 1.1f * phase;
            if (state.fallenAtMs) {
                // The host already applied gravity. Only rotate the displayed mesh during the fall.
                if (next.elapsedMs > state.fallenAtMs) {
                    yaw += (next.elapsedMs - state.fallenAtMs) * 0.005f;
                }
            } else {
                jelly.position.y += 0.12f * std::sin(next.elapsedMs * 0.003f + phase);
                next.pickupShadows.emplace_back(state.position.x, state.position.z);
            }
            jelly.rotation = glm::angleAxis(yaw, glm::vec3(0, 1, 0));
        }
    }
    next.bodies = snapshot.bodies;
    next.rotors = snapshot.rotors;
    next.pudding = snapshot.pudding;
    next.hidden = snapshot.hidden;
    *this = std::move(next);
}

const std::vector<StageTwo::Jelly>& WorldView::Jellies() const
{
    return local ? local->GetJellies() : jellies;
}

glm::mat4 WorldView::JellyModel(const glm::mat4& pose, glm::vec3 start, const glm::mat4& drawModel,
    glm::vec3 meshMin, glm::vec3 meshMax) const
{
    if (mode != "survival" && mode != "color_paint") {
        return pose * glm::translate(glm::mat4(1), -start) * drawModel;
    }
    // The exported pickup stands along -Z. Normalize around its feet before adding yaw.
    const auto center = (meshMin + meshMax) * 0.5f;
    const float scale = (1.9f * 1.05f) / std::max(0.001f, meshMax.z - meshMin.z);
    const auto upright = glm::rotate(pose, glm::half_pi<float>(), glm::vec3(1, 0, 0));
    return glm::translate(glm::scale(upright, glm::vec3(scale)), -glm::vec3(center.x, center.y, meshMax.z));
}

std::optional<glm::vec3> WorldView::JellyTint(const StageTwo::Jelly& jelly) const
{
    const auto found = tints.find(jelly.id);
    if (found != tints.end()) {
        return found->second;
    }
    // White is a presentation default. It does not count as an owner in the snapshot.
    if (mode == "color_paint") {
        return glm::vec3(1);
    }
    return std::nullopt;
}

glm::mat4 MinimapArrowTransform(const Json& map, glm::vec3 position, glm::quat rotation)
{
    const auto initial = UnitySpace::ConvertRotation(Rotation(map.at("arrowRotation")));
    if (map.at("arrowOnlyYaw")) {
        const auto axis = rotation * glm::vec3(0, 0, -1);
        const auto oldAxis = initial * glm::vec3(0, 0, -1);
        const float yaw = std::atan2(-axis.x, -axis.z) - std::atan2(-oldAxis.x, -oldAxis.z);
        rotation = glm::angleAxis(yaw, glm::vec3(0, 1, 0)) * initial;
    }
    const auto origin = UnitySpace::ConvertVector(Vec3(map.at("arrowOrigin")));
    const auto offset = UnitySpace::ConvertVector(Vec3(map.at("arrowOffset")));
    return UnitySpace::MakeTransform(position + offset, rotation, glm::vec3(1)) *
        glm::mat4_cast(glm::inverse(initial)) * glm::translate(glm::mat4(1), -origin);
}

glm::vec3 WorldView::CameraTarget() const
{
    auto target = player.position;
    if (!tiles.empty()) {
        if (!player.alive) {
            for (const auto& other : others) {
                if (other.alive) {
                    target = other.displayPosition;
                    break;
                }
            }
        }
        target.y = tiles.front().position.y;
    }
    return target;
}

void SurvivalCamera::Update(WorldView& view, double seconds)
{
    if (view.tiles.empty()) {
        target.reset();
        return;
    }
    const auto next = view.CameraTarget();
    const float weight = 1.0f - std::exp(-9.0f * static_cast<float>(std::max(0.0, seconds)));
    target = target ? glm::mix(*target, next, weight) : next;
    view.camera = *target + view.cameraOffset;
}

SurvivalLighting WorldView::Lighting(glm::vec3 center, float tileFlash, glm::vec3 tint, bool playerMesh) const
{
    SurvivalLighting result;
    result.tint = {tint, playerMesh ? 1.0f : 2.0f};
    if (tileFlash < 0) {
        return result;
    }
    result.tint.w = 0;
    const float floor = tiles.front().position.y;
    std::size_t count = 0;
    const auto addDisc = [&](glm::vec2 position, float radius) {
        if (std::abs(position.x - center.x) <= 5 + radius && std::abs(position.y - center.z) <= 5 + radius &&
            count < result.discs.size()) {
            result.discs[count++] = {position, 1.0f / radius, 0};
        }
    };
    const auto addPlayer = [&](const JellyCore::PlayerState& state, glm::vec3 position) {
        const float scale = state.status.modelScale;
        if (state.alive && position.y - footOffset * scale >= floor - 0.5f) {
            addDisc({position.x, position.z}, std::max(0.8f, scale * 0.65f));
        }
    };
    addPlayer(player, player.position);
    for (const auto& other : others) {
        addPlayer(other, other.displayPosition);
    }
    for (const auto& position : pickupShadows) {
        addDisc(position, 1.0f);
    }
    result.tile = {tileFlash, static_cast<float>(count), floor, 0};
    return result;
}

float WorldView::CameraSize() const
{
    // The web survival camera zooms out with growth independently of the classic camera.
    return tiles.empty() ? player.status.cameraSize : 11.5f + 1.1f * std::max(0, player.status.level - 1);
}

bool WorldView::RendererHidden(const std::string& id) const
{
    return local ? local->RendererHidden(id) : hidden.count(id) != 0;
}

glm::mat4 WorldView::BodyTransform(const std::string& id) const
{
    if (local) {
        return local->BodyTransform(id);
    }
    const auto found = bodies.find(id);
    return found == bodies.end() ? glm::mat4(1) : found->second;
}

glm::mat4 WorldView::RotorTransform(const std::string& id) const
{
    if (local) {
        return local->RotorTransform(id);
    }
    const auto found = rotors.find(id);
    return found == rotors.end() ? glm::mat4(1) : found->second;
}

std::optional<float> WorldView::PuddingTime(const std::string& id) const
{
    if (local) {
        return local->PuddingTime(id);
    }
    const auto found = pudding.find(id);
    return found == pudding.end() ? std::nullopt : std::optional<float>(found->second);
}

TileVisual::TileVisual(const ContentSource& content, const Json& scene)
{
    const auto& world = scene.at("world");
    while (index < world.size() && world.at(index).at("draw").at("name").get<std::string>().find("cookie_high") != 0) {
        ++index;
    }
    if (index == world.size()) {
        throw std::runtime_error("Missing survival platform mesh");
    }
    const auto& draw = world.at(index).at("draw");
    const auto mesh = content.LoadGeometry(std::filesystem::u8path(draw.at("meshFile").get<std::string>()), draw.at("id"));
    // The cookie lies flat in mesh space. The classic map turns this instance on its side.
    glm::vec3 low(1e9f), high(-1e9f);
    for (const auto& v : mesh.vertices) {
        low = glm::min(low, v.position);
        high = glm::max(high, v.position);
    }
    const auto center = glm::vec3((low.x + high.x) / 2, high.y, (low.z + high.z) / 2);
    model = glm::scale(glm::mat4(1), glm::vec3(10, 1.6f, 10) / glm::max(high - low, glm::vec3(0.001f))) *
        glm::translate(glm::mat4(1), -center);
}

std::optional<TileVisual::Instance> TileVisual::Sample(const JellyCore::TileState& tile, JellyCore::Counter elapsedMs) const
{
    if (tile.phase == "gone") {
        return std::nullopt;
    }
    auto position = tile.position;
    float flash = 0;
    if (tile.phase == "blinking") {
        // Use match time so playback and both clients show the same warning before a tile drops.
        const float time = elapsedMs * 0.001f;
        const float pulse = 0.5f + 0.5f * std::sin(time * 24.0f + tile.id * 0.6f);
        flash = std::min(0.88f, 0.25f + 0.65f * pulse);
        position.x += 0.14f * std::sin(time * 48.0f + tile.id);
        position.z += 0.14f * std::cos(time * 44.0f + tile.id);
    }
    return Instance{glm::translate(glm::mat4(1), position) * model, flash};
}

SnapshotPlayback::SnapshotPlayback(const Json& recording, const Json& scene)
    : scene(scene), localId(recording.at("localPlayerId").get<std::string>()),
      fixedSeconds(recording.at("fixedSeconds").get<double>())
{
    const auto& snapshots = recording.at("snapshots");
    if (recording.at("version") != 1 || !snapshots.is_array() || snapshots.empty() ||
        !std::isfinite(fixedSeconds) || fixedSeconds <= 0) {
        throw std::invalid_argument("Invalid snapshot recording");
    }
    JellyCore::ReceiveHistory history(recording.at("matchId").get<std::string>());
    for (const auto& data : snapshots) {
        auto frame = JellyCore::ReadSnapshot(data);
        if (!history.Accept(frame)) {
            throw std::invalid_argument("Wrong match or non-increasing snapshot tick");
        }
        frames.push_back(std::move(frame));
    }
    Restart();
}

void SnapshotPlayback::Restart()
{
    index = 0;
    elapsed = 0;
    view.ReadSnapshot(frames.front(), localId, scene);
    camera = {};
    camera.Update(view, 0);
}

void SnapshotPlayback::Advance(double seconds)
{
    elapsed += std::max(0.0, seconds);
    auto next = index;
    while (next + 1 < frames.size() &&
        (frames[next + 1].tick - frames.front().tick) * fixedSeconds <= elapsed) {
        ++next;
    }
    if (next != index) {
        view.ReadSnapshot(frames[next], localId, scene);
        index = next;
    }
    camera.Update(view, seconds);
}
}
