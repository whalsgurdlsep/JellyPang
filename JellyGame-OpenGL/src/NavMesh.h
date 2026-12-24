#pragma once

#include "ContentSource.h"

#include <memory>
#include <optional>

namespace StageThree {
struct NavPath {
    std::vector<glm::vec3> corners;
    bool complete = false;
};

class Navigation {
public:
    explicit Navigation(const StageAsset::Json& map);
    ~Navigation();
    Navigation(const Navigation&) = delete;
    Navigation& operator=(const Navigation&) = delete;

    std::optional<glm::vec3> Project(glm::vec3 point, float radius, int areaMask) const;
    NavPath FindPath(glm::vec3 from, glm::vec3 to, int areaMask, float sampleRadius = 3) const;
    glm::vec3 MoveOnSurface(glm::vec3 from, glm::vec3 to, int areaMask) const;
    void ResetQuery();

private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};
}
