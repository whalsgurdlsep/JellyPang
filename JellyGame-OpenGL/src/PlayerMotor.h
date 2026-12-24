#pragma once

#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

#include <functional>

namespace StageTwo {
enum class MoveMode { Idle, Move, Jump };

struct MoveResult {
    glm::vec3 position;
    bool grounded, ceiling;
};

struct MotionInput {
    glm::vec2 axes;
    bool jump;
};

class PlayerMotor {
public:
    PlayerMotor(glm::vec3 position, glm::quat rotation, float gravity, float terminal, float rotateSpeed);
    void Update(float seconds, MotionInput input, const glm::quat& unityCameraRotation,
        float speed, float jumpForce, const std::function<MoveResult(glm::vec3)>& move);
    void ApplyVerticalImpulse(float speed);
    void UpdateOnPlatforms(float seconds, MotionInput input, glm::vec2 offset, float speed, float jumpForce,
        const std::function<bool(glm::vec3)>& overPlatform);
    MoveMode GetMode() const { return mode; }
    glm::vec3 GetPosition() const { return position; }
    glm::quat GetRotation() const { return rotation; }
    float GetVerticalSpeed() const { return verticalSpeed; }

private:
    glm::vec3 position;
    glm::quat rotation;
    float gravity, terminal, rotateSpeed, verticalSpeed = 0;
    bool grounded = false;
    MoveMode mode = MoveMode::Idle;
};
}
