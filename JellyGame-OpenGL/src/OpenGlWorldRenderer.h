#pragma once

#include "OpenGlResources.h"

#include <optional>

namespace StageFive {
class WorldView;
}

namespace StageFour {
struct Item {
    const StageAsset::Json* source;
    const StageRender::MeshBuffer* mesh;
    glm::mat4 model;
    std::optional<glm::vec3> tint;
    float tileFlash = -1;
};

struct Frame {
    glm::mat4 view, projection;
    glm::vec3 camera, player;
    glm::quat rotation;
    glm::vec3 playerColor;
    float time, delta;
    bool orthographic, comparison, originalColors, previewLens, hideMinimap = false;
    const StageFive::WorldView* survival = nullptr;
    bool paint = false;
    bool fitMinimapToUi = false;
};

class Passes {
public:
    Passes(const std::filesystem::path& root, const StageAsset::Json& visual, IWICImagingFactory* images);
    ~Passes();
    void Render(const std::vector<Item>& items, const Frame& frame, int width, int height);
    void CaptureMinimap(const std::filesystem::path& path);
    void AdvanceMinimap(glm::vec3 player, float seconds);
    void ResetCamera();

private:
    class State;
    std::unique_ptr<State> state;
};
}
