#include "ClothSimulation.h"

#include <cmath>
#include <iostream>
#include <stdexcept>
#include <string>

namespace {
void Require(bool result)
{
    if (!result) {
        throw std::runtime_error("Cloth state timing, authored pins or range constraint failed.");
    }
}

void VerifyUnpinnedIslandFollowsWalkPose()
{
    StageAsset::Geometry geometry;
    geometry.vertices = {{{0, 0, 0}, {}}, {{1, 0, 0}, {}}, {{0, 1, 0}, {}},
        {{2, 0, 0}, {}}, {{3, 0, 0}, {}}, {{2, 1, 0}, {}}};
    geometry.indices = {0, 1, 2, 3, 4, 5};
    StageFour::Cloth cloth(geometry, {0, 50, 50, 50, 50, 50}, 0.5f, 0.5f, 0.5f, 2);
    auto animated = geometry.vertices;
    for (int frame = 0; frame < 1200; ++frame) {
        for (std::size_t vertex = 3; vertex < animated.size(); ++vertex) {
            animated[vertex].position = geometry.vertices[vertex].position +
                glm::vec3(0.05f * std::sin(frame / 15.0f), 0.1f * std::sin(frame / 10.0f), 0);
        }
        const auto deformed = cloth.Update(animated, 1.0f / 60, {0, -9.81f, 0}, false, false);
        const auto animatedCenter = (animated[3].position + animated[4].position + animated[5].position) / 3.0f;
        const auto deformedCenter = (deformed[3].position + deformed[4].position + deformed[5].position) / 3.0f;
        const auto drift = glm::distance(animatedCenter, deformedCenter);
        if (drift > 0.01f) {
            throw std::runtime_error("Unpinned walking mesh drifted from its skinned pose at frame " +
                std::to_string(frame) + " by " + std::to_string(drift));
        }
    }
}
}

int main()
try
{
    VerifyUnpinnedIslandFollowsWalkPose();
    StageAsset::Geometry geometry;
    geometry.vertices = {{{0, 0, 0}, {}}, {{1, 0, 0}, {}}, {{0, 1, 0}, {}}};
    geometry.indices = {0, 1, 2};
    StageFour::Cloth cloth(geometry, {0, 0.1f, 0.2f}, 0.01f, 1, 0.1f, 2);
    cloth.Update(geometry.vertices, 1.0f / 60, {0, -100, 0}, true, false);
    Require(!cloth.Enabled() && cloth.RebuildFrames() == 0);
    cloth.Update(geometry.vertices, 1.0f / 60, {0, -100, 0}, false, false);
    Require(!cloth.Enabled() && cloth.RebuildFrames() == 2);
    cloth.Update(geometry.vertices, 1.0f / 60, {0, -100, 0}, false, false);
    Require(!cloth.Enabled() && cloth.RebuildFrames() == 1);
    for (int frame = 0; frame < 30; ++frame) {
        const auto deformed = cloth.Update(geometry.vertices, 1.0f / 60, {0, -100, 0}, false, false);
        Require(glm::distance(deformed[0].position, geometry.vertices[0].position) < 1e-6f);
        Require(glm::distance(deformed[1].position, geometry.vertices[1].position) <= 0.10001f);
    }
    Require(cloth.Enabled());
    cloth.Update(geometry.vertices, 1.0f / 60, {0, -100, 0}, false, true);
    Require(!cloth.Enabled());
}
catch (const std::exception& error)
{
    std::cerr << error.what() << '\n';
    return 1;
}
