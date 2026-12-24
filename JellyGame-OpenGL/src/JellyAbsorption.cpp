#include "JellyAbsorption.h"

#include <algorithm>

namespace StageTwo {
bool Jelly::Begin(const std::string& playerId)
{
    if (absorbing || consumed) {
        return false;
    }
    targetPlayerId = playerId;
    absorbing = trigger = true;
    aiEnabled = gravityEnabled = false;
    walking = false;
    velocity = {};
    timer = 0;
    return true;
}

void Jelly::FixedUpdate(float seconds, glm::vec3 target, float topSpeed, float duration)
{
    stays.clear();
    if (!absorbing) {
        return;
    }
    const auto direction = target - position;
    timer += seconds;
    const float t = std::clamp(timer / duration, 0.0f, 1.0f);
    velocity = glm::dot(direction, direction) > 1e-10f ?
        glm::normalize(direction) * (2.0f + (topSpeed - 2.0f) * t * t) : glm::vec3(0);
}

bool Jelly::Stay(std::size_t otherCollider, float seconds, float duration)
{
    if (!absorbing || !stays.insert(otherCollider).second) {
        return false;
    }
    timer += seconds;
    if (timer < duration) {
        return false;
    }
    consumed = true;
    absorbing = false;
    return true;
}
}
