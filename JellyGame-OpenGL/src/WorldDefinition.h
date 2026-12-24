#pragma once

#include "ContentSource.h"
#include "MapEnvironmentRules.h"

namespace StageThree {
struct MapMachine {
    explicit MapMachine(const StageAsset::Json& definition);
    std::size_t PickTemplate(double chance) const;
    glm::mat4 RotorTransform() const;

    MachineClock clock;
    glm::vec3 position;

private:
    glm::vec3 pivot, axis;
    std::vector<CurveKey> curve;
    std::vector<std::size_t> choices;
    std::vector<double> weights;
};

FluidFlow ReadFluidFlow(const StageAsset::Json& definition, std::mt19937& random);
}
