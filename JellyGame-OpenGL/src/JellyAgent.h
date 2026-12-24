#pragma once

#include "NavMesh.h"
#include "MapEnvironmentRules.h"

namespace StageThree {
struct AgentNeighbor {
    glm::vec3 position;
    float radius;
    int priority;
};

struct AgentMotion {
    glm::vec3 position;
    glm::quat rotation;
    bool walking, started, arrived;
};

class Agent {
public:
    Agent(const StageAsset::Json& source, glm::quat initialRotation, std::mt19937& random);
    bool Bind(const Navigation& navigation, glm::vec3 position);
    AgentMotion Advance(const Navigation& navigation, float seconds, const std::vector<AgentNeighbor>& neighbors,
        std::mt19937& random);
    bool IsBound() const { return bound; }
    float Radius() const { return radius; }
    int Priority() const { return priority; }
    bool IsPatrol() const { return !waypoints.empty(); }

private:
    NavPath ChoosePath(const Navigation& navigation, std::mt19937& random);

    glm::quat initialRotation;
    glm::vec3 position{}, initial{}, velocity{};
    float speed, acceleration, angularSpeed, radius, height, baseOffset, stop;
    float wait, wanderRadius, minWait, maxWait, waitRemaining = 0, heading = 0, initialHeading = 0;
    int priority, areaMask;
    bool avoidance, rotate, anchored;
    bool bound = false, waiting = false;
    std::vector<glm::vec3> waypoints, path;
    PatrolCursor cursor;
    std::size_t corner = 0;
};
}
