#pragma once

#include "ContentSource.h"
#include "JellyAbsorption.h"
#include "PlayerMotor.h"

#include <memory>

namespace StageTwo {
struct GroundHit {
    glm::vec3 position, normal;
};

class PhysicsWorld {
public:
    PhysicsWorld(const std::filesystem::path& root, const StageAsset::Json& scene, EventSink report = {},
        std::uint32_t seed = 0);
    PhysicsWorld(const StageAsset::ContentSource& content, const StageAsset::Json& scene, EventSink report = {},
        std::uint32_t seed = 0);
    ~PhysicsWorld();
    PhysicsWorld(const PhysicsWorld&) = delete;
    PhysicsWorld& operator=(const PhysicsWorld&) = delete;
    void Restart(std::uint32_t seed);

#ifdef JELLYGAME_MULTIPLAYER
    // An empty ID is reserved for the offline character.
    bool AddPlayer(const std::string& id, EventSink events = {});
    bool RemovePlayer(const std::string& id);
    glm::vec3 PlayerPosition(const std::string& id) const;
    void PlacePlayer(const std::string& id, glm::vec3 position);
    void SetPlayerScale(const std::string& id, float scale);
    MoveResult MovePlayer(const std::string& id, glm::vec3 delta, float seconds);
    void ResolveAbsorptions();
    void DiscardCandidates();
    void SetTile(int id, glm::vec3 center, bool enabled);
    bool TileEnabled(int id) const;
    void DispatchEnvironmentContacts();
    void DispatchContacts(const std::string& id, float seconds, glm::quat rotation, Session& game, bool useScale = true);
    bool IsSteppingMilk(const std::string& id) const;
#endif

    MoveResult MovePlayer(glm::vec3 delta, float seconds);
    void PlacePlayer(glm::vec3 position);
    void SetPlayerScale(float scale);
    void SetScaleDepth(float depth);
    void PreparePhysics(float seconds);
    void Simulate(float seconds);
    void DispatchContacts(float seconds, glm::quat playerRotation, Session& game);
    void AdvanceMap(float seconds);
    glm::vec3 PlayerPosition() const;
    glm::vec3 BodyOffset(const std::string& id) const;
    // Maps a point in the authored world pose to its current world pose.
    glm::mat4 BodyTransform(const std::string& id) const;
    const std::vector<Jelly>& GetJellies() const;
    bool RendererHidden(const std::string& id) const;
    bool IsSteppingMilk() const;
    std::optional<float> PuddingTime(const std::string& id) const;
    glm::mat4 RotorTransform(const std::string& id) const;
    std::optional<GroundHit> ProbeGround(const std::string& id, glm::vec3 origin, float distance) const;
    void PlaceJelly(std::size_t index, glm::vec3 position);

private:
    struct Impl;
    StageAsset::ContentSource content;
    const StageAsset::Json& source;
    EventSink report;
    std::unique_ptr<Impl> impl;
};
}
