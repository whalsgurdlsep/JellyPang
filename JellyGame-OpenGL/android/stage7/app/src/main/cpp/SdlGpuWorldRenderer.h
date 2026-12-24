#pragma once

#include "ContentSource.h"
#include "UiDrawData.h"
#include "ScreenLayout.h"

#include <memory>

struct SDL_Window;
namespace StageFive { class WorldView; }

class SdlGpuWorldRenderer {
public:
    SdlGpuWorldRenderer();
    ~SdlGpuWorldRenderer();
    SdlGpuWorldRenderer(const SdlGpuWorldRenderer&) = delete;
    SdlGpuWorldRenderer& operator=(const SdlGpuWorldRenderer&) = delete;

    void Initialize(SDL_Window* window, const StageAsset::ContentSource& content, const StageAsset::Json& play);
    void PrepareWorld();
    void ReleasePresentationSurface();
    glm::mat4 ViewProjection(const StageFive::WorldView& game, float aspect) const;
    bool Render(const StageFive::WorldView* game, const std::vector<StageTen::Sprite>& sprites,
        const StageTen::ScreenLayout& layout, bool showMinimap, float frameSeconds,
        double* swapWaitMs, int worldScalePercent);
    void RequestCapture(std::filesystem::path path);

private:
    class State;
    std::unique_ptr<State> state;
};
