#pragma once

#include "MatchRules.h"

#include <string>

namespace StageTwo {
struct Jelly {
    ColorType type = ColorType::None;
    glm::vec3 position{}, velocity{};
    glm::quat rotation{1, 0, 0, 0};
    float timer = 0;
    float walkTime = 0;
    int visualTemplate = -1;
    bool walking = false;
    bool absorbing = false, consumed = false;
    bool aiEnabled = true, gravityEnabled = true, trigger = false;

    std::string id, targetPlayerId;
    bool Begin(const std::string& playerId = {});
    void FixedUpdate(float seconds, glm::vec3 target, float topSpeed, float duration);
    bool Stay(std::size_t otherCollider, float seconds, float duration);
    bool IsConsumed() const { return consumed; }

private:
    std::unordered_set<std::size_t> stays;
};
}
