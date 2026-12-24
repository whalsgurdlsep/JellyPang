#include "WorldDefinition.h"

#include "UnitySpace.h"

#include <glm/gtc/constants.hpp>
#include <glm/gtc/matrix_transform.hpp>

namespace StageThree {
using namespace StageAsset;

namespace {
double MachineDuration(const Json& definition)
{
    const double clip = definition.at("clipSeconds"), pitch = definition.at("pitch");
    if (pitch <= 0) {
        throw std::runtime_error("Invalid machine pitch: " + definition.at("id").get<std::string>());
    }
    return clip / pitch;
}
}

MapMachine::MapMachine(const Json& definition)
    : clock(MachineDuration(definition), definition.at("cooldown")),
      position(UnitySpace::ConvertVector(Vec3(definition.at("position")))),
      pivot(UnitySpace::ConvertVector(Vec3(definition.at("pivot")))),
      axis(UnitySpace::ConvertRotation(Rotation(definition.at("rotation"))) * glm::vec3(0, 0, 1))
{
    for (const auto& key : definition.at("rotationKeys")) {
        curve.push_back({key.at("time"), key.at("value"), key.at("inTangent"), key.at("outTangent")});
    }
    for (const auto& choice : definition.at("choices")) {
        choices.push_back(choice.at("index"));
        weights.push_back(choice.at("weight"));
    }
}

std::size_t MapMachine::PickTemplate(double chance) const
{
    return choices.at(WeightedIndex(weights, chance));
}

glm::mat4 MapMachine::RotorTransform() const
{
    const float progress = CurveValue(curve, clock.Progress());
    return glm::translate(glm::mat4(1), pivot) * glm::rotate(glm::mat4(1), glm::two_pi<float>() * progress, axis) *
        glm::translate(glm::mat4(1), -pivot);
}

FluidFlow ReadFluidFlow(const Json& definition, std::mt19937& random)
{
    return FluidFlow(definition.at("interval"), definition.at("flow"), definition.at("buoyancy"),
        definition.at("waveSpeed"), definition.at("waveForce"), random);
}
}
