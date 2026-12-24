#pragma once

#include "CoreProtocol.h"
#include "JellyAbsorption.h"

#include <random>

namespace JellyCore {
// Paint jellies follow the web host's triangle height probes, independent of the
// authored roaming agents and absorption colliders used by the other modes.
class ColorPaintArena {
public:
    ColorPaintArena(const Json& scene, std::uint32_t seed);
    bool Advance(Counter elapsedMs);
    const std::vector<StageTwo::Jelly>& Jellies() const { return jellies; }

private:
    struct Triangle {
        glm::dvec3 a, b, c;
    };
    struct Walker {
        glm::dvec2 home, target;
        double speed;
        Counter waitUntilMs;
    };

    std::optional<double> Height(glm::dvec2 point, double reference, double tolerance) const;
    glm::dvec2 Target(glm::dvec3 position, glm::dvec2 home);
    void Step(Counter nowMs);

    std::mt19937 random;
    std::vector<Triangle> triangles;
    std::map<std::pair<int, int>, std::vector<std::size_t>> cells;
    std::vector<StageTwo::Jelly> jellies;
    std::vector<Walker> walkers;
    Counter nextStepMs = 50;
};
}
