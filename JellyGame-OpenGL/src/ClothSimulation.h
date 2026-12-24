#pragma once

#include "ContentSource.h"

namespace StageFour {
class Cloth {
public:
    Cloth(const StageAsset::Geometry& rest, const std::vector<float>& maxDistances, float damping,
        float stretching, float bending, int rebuildFrames);
    void Reset();
    std::vector<StageAsset::Vertex> Update(const std::vector<StageAsset::Vertex>& pose,
        float seconds, glm::vec3 acceleration, bool scaling, bool failed);
    bool Enabled() const { return !wasScaling && !wasFailed && remaining == 0; }
    int RebuildFrames() const { return remaining; }

private:
    struct Point {
        std::size_t vertex;
        float limit;
        glm::vec3 offset{0}, previous{0}, target{0};
    };
    struct Edge {
        std::size_t first, second;
        float stiffness;
        float targetLength = 0;
    };

    void ClearMotion();
    void AnchorUnpinnedIslands();

    std::vector<Point> points;
    std::vector<Edge> edges;
    std::vector<std::size_t> groups;
    std::vector<std::vector<std::size_t>> unpinnedIslands;
    std::vector<unsigned int> indices;
    float damping;
    int rebuild, remaining = 0;
    bool wasScaling = false, wasFailed = false;
};
}
