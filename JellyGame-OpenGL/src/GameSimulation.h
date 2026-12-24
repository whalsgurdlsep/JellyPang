#pragma once

#include "RuntimeSession.h"
#include "PhysicsWorld.h"

namespace StageTwo {
PlayerMotor MakeMotor(const StageAsset::Json& scene, glm::vec3 position);
void AdvanceMotor(PlayerMotor& motor, glm::vec2& axes, float delta, const Input& input,
    const glm::quat& cameraRotation, const Status& status, const EventSink& report,
    const std::function<MoveResult(glm::vec3)>& move);

class Game {
public:
    Game(const std::filesystem::path& root, const StageAsset::Json& scene, std::uint32_t seed, EventSink report = {});
    Game(const StageAsset::ContentSource& content, const StageAsset::Json& scene, std::uint32_t seed, EventSink report = {});
    void Restart(std::uint32_t seed);
    void Advance(double seconds, const Input& input, bool suspendTimer = false,
        const std::function<void(float)>& lateUpdate = {});
    void SetPaused(bool value);
    void PlacePlayer(glm::vec3 position);
    void PlaceAtScale();

    Session& GetSession() { return runtime.RulesSession(); }
    const Session& GetSession() const { return runtime.RulesSession(); }
    PhysicsWorld& GetPhysics() { return *world; }
    const PhysicsWorld& GetPhysics() const { return *world; }
    const PlayerMotor& GetPlayer() const { return motor; }
    const StageAsset::Json& Scene() const { return scene; }
    std::size_t Placement() const { return placement; }
    glm::quat GetCameraRotation() const { return cameraRotation; }
    bool IsPaused() const { return runtime.IsPaused(); }
    std::size_t GetFixedSteps() const { return fixedSteps; }

private:
    void UpdateMovement(float delta, const Input& input);

    const StageAsset::Json& scene;
    EventSink report;
    RuntimeSession runtime;
    std::unique_ptr<PhysicsWorld> world;
    PlayerMotor motor;
    glm::quat cameraRotation;
    std::size_t placement = 0;
    glm::vec2 inputAxes{};
    std::size_t fixedSteps = 0;
};
}
