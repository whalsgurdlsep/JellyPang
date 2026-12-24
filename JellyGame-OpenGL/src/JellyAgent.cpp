#include "JellyAgent.h"

#include "GameRandom.h"
#include "ProfileScope.h"
#include "UnitySpace.h"

#include <algorithm>
#include <cmath>

namespace StageThree {
namespace {
using namespace StageAsset;

float Heading(glm::vec3 direction)
{
    return std::atan2(-direction.x, -direction.z);
}

glm::vec3 RandomInsideSphere(std::mt19937& random)
{
#ifndef JELLYGAME_PORTABLE_MAP_RANDOM
    std::uniform_real_distribution<float> axis(-1, 1);
#endif
    glm::vec3 value;
    do {
#ifdef JELLYGAME_PORTABLE_MAP_RANDOM
        value = {GameRandom::Range(random, -1, 1), GameRandom::Range(random, -1, 1), GameRandom::Range(random, -1, 1)};
#else
        value = {axis(random), axis(random), axis(random)};
#endif
    } while (glm::dot(value, value) > 1);
    return value;
}
}

Agent::Agent(const Json& data, glm::quat initialRotation, std::mt19937& random)
    : initialRotation(initialRotation), speed(data.at("speed")), acceleration(data.at("acceleration")),
      angularSpeed(data.at("angularSpeed")), radius(data.at("radius")), height(data.at("height")),
      baseOffset(data.at("baseOffset")), stop(data.at("stoppingDistance")), wait(data.at("wait")),
      wanderRadius(data.at("wanderRadius")), minWait(data.at("minWait")), maxWait(data.at("maxWait")),
      priority(data.at("priority")), areaMask(data.at("areaMask")), avoidance(data.at("avoidance")),
      rotate(data.at("rotate")), anchored(data.at("anchored"))
{
    for (const auto& value : data.at("waypoints")) {
        waypoints.push_back(UnitySpace::ConvertVector(Vec3(value)));
    }
    if (waypoints.empty()) {
#ifdef JELLYGAME_PORTABLE_MAP_RANDOM
        priority = GameRandom::Below(random, 100);
#else
        priority = std::uniform_int_distribution<int>(0, 99)(random);
#endif
    }
    heading = initialHeading = Heading(initialRotation * glm::vec3(0, 0, -1));
}

bool Agent::Bind(const Navigation& navigation, glm::vec3 origin)
{
    const auto projected = navigation.Project(origin - glm::vec3(0, baseOffset, 0),
        std::max(1.0f, height + radius), areaMask);
    bound = projected.has_value();
    if (bound) {
        position = initial = *projected;
        velocity = glm::vec3(0);
    }
    path.clear();
    waiting = false;
    return bound;
}

NavPath Agent::ChoosePath(const Navigation& navigation, std::mt19937& random)
{
    const CpuWorkScope cpuWork("cpu_ai_choose_path");
    if (IsPatrol()) {
        return navigation.FindPath(position, waypoints[cursor.Next(waypoints.size())], areaMask);
    }
    const auto center = (anchored ? initial : position) + glm::vec3(0, baseOffset, 0);
    for (int attempt = 0; attempt < 30; ++attempt) {
        const auto candidate = navigation.Project(center + RandomInsideSphere(random) * wanderRadius, 1, areaMask);
        if (candidate) {
            return navigation.FindPath(position, *candidate, areaMask, 1);
        }
    }
    return {};
}

AgentMotion Agent::Advance(const Navigation& navigation, float seconds,
    const std::vector<AgentNeighbor>& neighbors, std::mt19937& random)
{
    bool started = false, arrived = false, walking = false;
    if (waiting && (waitRemaining -= seconds) <= 0) {
        waiting = false;
    }
    if (!waiting) {
        if (path.empty()) {
            path = ChoosePath(navigation, random).corners;
            corner = path.size() > 1 ? 1 : 0;
            started = path.size() > 1;
        }
        while (corner < path.size()) {
            const float tolerance = corner + 1 == path.size() ? std::max(0.12f, stop) : 0.22f;
            if (glm::distance(position, path[corner]) > tolerance) {
                break;
            }
            ++corner;
        }
        if (corner >= path.size()) {
            arrived = !path.empty();
            waiting = true;
#ifdef JELLYGAME_PORTABLE_MAP_RANDOM
            waitRemaining = IsPatrol() ? wait : GameRandom::Range(random, minWait, maxWait);
#else
            waitRemaining = IsPatrol() ? wait : std::uniform_real_distribution<float>(minWait, maxWait)(random);
#endif
            velocity = glm::vec3(0);
            path.clear();
        } else {
            const auto offset = path[corner] - position;
            glm::vec3 steering = glm::normalize(offset) * speed;
            if (avoidance) {
                for (const auto& other : neighbors) {
                    glm::vec3 away = position + glm::vec3(0, baseOffset, 0) - other.position;
                    if (std::abs(away.y) > height || priority < other.priority) {
                        continue;
                    }
                    away.y = 0;
                    const float distance = glm::length(away);
                    const float separation = radius + other.radius;
                    if (distance > 0.01f && distance < separation * 1.5f) {
                        steering += away / distance * speed * (1.0f - distance / (separation * 1.5f));
                    }
                }
            }
            const auto difference = steering - velocity;
            const float length = glm::length(difference);
            if (length > 0) {
                velocity += difference * std::min(1.0f, acceleration * seconds / length);
            }
            const float travel = std::min(glm::length(offset), glm::length(velocity) * seconds);
            if (travel > 0) {
                const auto previous = position;
                position = navigation.MoveOnSurface(position, position + glm::normalize(velocity) * travel, areaMask);
                const auto direction = position - previous;
                walking = glm::dot(direction, direction) > 1e-8f;
                if (walking && rotate) {
                    const float angle = std::remainder(Heading(direction) - heading, glm::two_pi<float>());
                    const float maxTurn = glm::radians(angularSpeed) * seconds;
                    heading += std::clamp(angle, -maxTurn, maxTurn);
                }
            }
        }
    }
    return {position + glm::vec3(0, baseOffset, 0),
        glm::angleAxis(heading - initialHeading, glm::vec3(0, 1, 0)), walking, started, arrived};
}
}
