#pragma once

#include "ClothSimulation.h"
#include "PlayerMotor.h"

#include <map>

namespace StageFour {
class PlayerVisualMotion {
public:
    PlayerVisualMotion(const StageAsset::ContentSource& content, const StageAsset::Json& player,
        const StageAsset::Json& visual);
    const std::vector<StageAsset::Vertex>& Update(StageTwo::MoveMode next, float delta,
        const glm::mat4& model, glm::vec3 gravity, bool scaling, bool paused);
    void Reset();
    void DisableCloth();
    const StageAsset::Geometry& RestGeometry() const { return rest; }
    std::vector<StageAsset::Vertex> SampleReference(const StageAsset::Json& comparison);

private:
    float ExitTime(StageTwo::MoveMode selected) const;
    bool AtWalkExit(float delta) const;
    static void Interpolate(StageAsset::Vertex& result, const StageAsset::Vertex& from,
        const StageAsset::Vertex& to, float mix);
    const StageAsset::Geometry& Pose(const StageAsset::Json& frame, const std::string& id);
    std::vector<StageAsset::Vertex> Sample(const StageAsset::Json& animation, float seconds, bool loop);

    StageAsset::ContentSource content;
    const StageAsset::Json& visual;
    StageAsset::Geometry rest;
    Cloth cloth;
    std::map<std::string, StageAsset::Geometry> frames;
    std::vector<StageAsset::Vertex> pose, blendFrom, vertices;
    StageTwo::MoveMode mode = StageTwo::MoveMode::Idle, motorMode = StageTwo::MoveMode::Idle;
    float time = 0, transition = 0;
    bool wasScaling = false, failed = false;
};
}
