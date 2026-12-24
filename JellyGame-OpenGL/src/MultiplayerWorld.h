#pragma once

#include "GameSimulation.h"

#include <map>

namespace JellyCore {
class ModeRules;
// A single tick moves every character before advancing the shared world.
class MultiplayerWorld {
public:
    MultiplayerWorld(const StageAsset::ContentSource& content, const StageAsset::Json& scene,
        std::uint32_t seed, StageTwo::EventSink report);
    bool AddPlayer(const std::string& id, StageTwo::EventSink report);
    void RemovePlayer(const std::string& id);
    void Start(std::uint32_t seed, StageTwo::Goal goal);
    void ApplyMode(const ModeRules& mode, bool beforeMovement);
    void Move(const std::string& id, double seconds, const StageTwo::Input& input);
    void Step(double seconds);
    const StageTwo::Session& GetSession(const std::string& id) const;
    const StageTwo::PlayerMotor& GetPlayer(const std::string& id) const;
    bool IsSteppingMilk(const std::string& id) const;
    const StageTwo::PhysicsWorld& GetPhysics() const { return physics; }

private:
    struct Actor {
        StageTwo::EventSink report;
        StageTwo::PlayerMotor motor;
        StageTwo::Session session;
        glm::vec2 axes{};
        bool present = true;
    };

    const StageAsset::Json& scene;
    StageTwo::Rules rules;
    glm::quat cameraRotation;
    std::uint32_t seed;
    std::map<std::string, Actor> players;
    StageTwo::PhysicsWorld physics;
    const ModeRules* modes = nullptr;
};
}
