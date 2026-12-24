#pragma once

#include "ContentSource.h"

#include <cmath>

namespace StageFive {
struct MinimapPlacement {
    glm::vec2 center, dimensions;
    float scale;

    // Both renderers composite in pixels measured from the bottom left.
    static MinimapPlacement Make(const StageAsset::Json& map, glm::vec2 origin, glm::vec2 size)
    {
        using StageAsset::Vec2;
        const auto ratios = size / Vec2(map.at("canvasSize"));
        const float scale = std::exp2(glm::mix(std::log2(ratios.x), std::log2(ratios.y), map.at("match").get<float>()));
        const auto dimensions = Vec2(map.at("dimensions")) * scale;
        const auto center = origin + size * Vec2(map.at("anchor")) + Vec2(map.at("position")) * scale +
            dimensions * (glm::vec2(0.5f) - Vec2(map.at("pivot")));
        return {center, dimensions, scale};
    }
};
}
