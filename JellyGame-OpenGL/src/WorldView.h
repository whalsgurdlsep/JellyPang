#pragma once

#include "GameCore.h"

#include <array>

namespace StageFive {
// Keep the material IDs in sync with Paint.glsl.
inline constexpr int paintJellyKind = 7;
inline constexpr int paintMarkerKind = 8;

glm::mat4 MinimapArrowTransform(const StageAsset::Json& map, glm::vec3 position, glm::quat rotation);

// Shared by the GL and Vulkan survival shaders. Only nearby discs are sent per tile.
struct SurvivalLighting {
    glm::vec4 tint{}; // RGB and surface type (0 biscuit, 1 player, 2 pickup)
    glm::vec4 tile{}; // warning strength, disc count, floor Y, padding
    std::array<glm::vec4, 32> discs{}; // center XZ, inverse radius, padding
};
static_assert(sizeof(SurvivalLighting) == 34 * 16, "Survival lighting must match the std140 shader block");

// Borrow local dynamic objects for one frame. Playback owns its detached copy.
class WorldView {
public:
    // The replicated position remains available for gameplay and diagnostics.
    struct RemotePlayer : JellyCore::PlayerState {
        explicit RemotePlayer(const JellyCore::PlayerState& state)
            : JellyCore::PlayerState(state), displayPosition(state.position)
        {
        }

        glm::vec3 displayPosition;
    };

    void ReadLocal(const StageTwo::Game& game, glm::vec3 cameraPosition);
    void ReadSnapshot(const JellyCore::WorldSnapshot& snapshot, const std::string& localId,
        const StageAsset::Json& scene);

    const std::vector<StageTwo::Jelly>& Jellies() const;
    glm::mat4 JellyModel(const glm::mat4& pose, glm::vec3 start, const glm::mat4& drawModel,
        glm::vec3 meshMin, glm::vec3 meshMax) const;
    std::optional<glm::vec3> JellyTint(const StageTwo::Jelly& jelly) const;
    float CameraSize() const;
    glm::vec3 CameraTarget() const;
    SurvivalLighting Lighting(glm::vec3 center, float tileFlash, glm::vec3 tint, bool playerMesh) const;
    bool RendererHidden(const std::string& id) const;
    glm::mat4 BodyTransform(const std::string& id) const;
    glm::mat4 RotorTransform(const std::string& id) const;
    std::optional<float> PuddingTime(const std::string& id) const;

    std::string mode = "classic";
    JellyCore::Counter elapsedMs = 0;
    std::vector<JellyCore::TileState> tiles;
    std::map<std::string, glm::vec3> tints;
    std::optional<JellyCore::MatchResult> result;
    JellyCore::PlayerState player;
    std::vector<RemotePlayer> others;
    float headOffset = 0;
    glm::vec3 camera{}, cameraOffset{};
    glm::quat cameraRotation{1, 0, 0, 0};
    std::array<glm::ivec3, 6> goalColors{};
    JellyCore::Counter tick = 0;
    bool paused = false;

private:
    const StageTwo::PhysicsWorld* local = nullptr;
    std::vector<StageTwo::Jelly> jellies;
    std::vector<glm::vec2> pickupShadows;
    float footOffset = 0;
    std::map<std::string, glm::mat4> bodies, rotors;
    std::map<std::string, float> pudding;
    std::set<std::string> hidden;
};

class SurvivalCamera {
public:
    void Update(WorldView& view, double seconds);

private:
    std::optional<glm::vec3> target;
};

// Fit the exported cookie mesh to the collision box without modifying the source asset.
class TileVisual {
public:
    struct Instance {
        glm::mat4 model;
        float flash;
    };

    TileVisual(const StageAsset::ContentSource& content, const StageAsset::Json& scene);
    std::optional<Instance> Sample(const JellyCore::TileState& tile, JellyCore::Counter elapsedMs) const;
    std::size_t index = 0;

private:
    glm::mat4 model{1};
};

class SnapshotPlayback {
public:
    SnapshotPlayback(const StageAsset::Json& recording, const StageAsset::Json& scene);
    void Restart();
    void Advance(double seconds);
    const WorldView& View() const { return view; }

private:
    const StageAsset::Json& scene;
    std::string localId;
    double fixedSeconds, elapsed = 0;
    std::vector<JellyCore::WorldSnapshot> frames;
    std::size_t index = 0;
    WorldView view;
    SurvivalCamera camera;
};
}
