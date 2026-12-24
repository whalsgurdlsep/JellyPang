#pragma once

#include "MobileGraphics.h"
#include "PlatformFrame.h"
#include "ScreenFlow.h"
#include "UiDrawData.h"

#include <glm/common.hpp>
#include <glm/mat4x4.hpp>
#include <glm/vec4.hpp>

#include <cmath>
#include <optional>

namespace StageTen {
struct ScreenLayout {
    glm::vec2 surfaceSize;
    CanvasViewport safe;
    CanvasViewport ui;

    static ScreenLayout Make(glm::vec2 surface, const CanvasViewport& safeArea,
        std::optional<CanvasViewport> hudSafeArea = std::nullopt)
    {
        surface = glm::max(surface, glm::vec2(1));
        const auto clip = [&](const CanvasViewport& area) {
            const auto start = glm::clamp(area.origin, glm::vec2(0), surface);
            const auto end = glm::clamp(area.origin + area.size, glm::vec2(0), surface);
            const auto size = end - start;
            return size.x > 0 && size.y > 0 ? CanvasViewport{start, size} : CanvasViewport{{}, surface};
        };
        return {surface, clip(hudSafeArea.value_or(safeArea)), CanvasViewport::Fit(clip(safeArea))};
    }

    CanvasViewport CenteredPanelViewport() const
    {
        const auto center = surfaceSize * 0.5f;
        const auto halfSize = glm::min(center - safe.origin, safe.origin + safe.size - center);
        if (halfSize.x <= 0 || halfSize.y <= 0) {
            return CanvasViewport::Fit(safe);
        }
        return CanvasViewport::Fit({center - halfSize, halfSize * 2.0f});
    }

    CanvasViewport CenteredGamePanelViewport() const
    {
        const auto centered = CenteredPanelViewport();
        const auto size = glm::min(centered.size, ui.size);
        return {centered.origin + (centered.size - size) * 0.5f, size};
    }

    CanvasViewport ViewportFor(StageFive::Screen screen) const
    {
        using StageFive::Screen;
        switch (screen) {
        case Screen::Game:
        case Screen::GameLoading:
            return ui;
        case Screen::Settings:
        case Screen::GameAudio:
        case Screen::Help:
        case Screen::Result:
        case Screen::GameMenu:
            return CenteredGamePanelViewport();
        default:
            return CenteredPanelViewport();
        }
    }

    float WorldAspect() const
    {
        return surfaceSize.x / surfaceSize.y;
    }

    static bool IsTouchOnSurface(glm::vec2 normalizedPoint)
    {
        return normalizedPoint.x >= 0 && normalizedPoint.x <= 1 &&
            normalizedPoint.y >= 0 && normalizedPoint.y <= 1;
    }

    static glm::uvec2 WorldRenderSize(glm::uvec2 outputSize, int scalePercent = GraphicsSettings{}.scalePercent)
    {
        const float renderScale = scalePercent / 100.0f;
        return {
            static_cast<unsigned>(std::max(1l, std::lround(outputSize.x * renderScale))),
            static_cast<unsigned>(std::max(1l, std::lround(outputSize.y * renderScale))),
        };
    }

    glm::vec4 UiRect() const
    {
        // SDL places the origin at the top left, while the screen shaders use bottom-left UVs.
        const auto origin = ui.origin / surfaceSize;
        const auto size = ui.size / surfaceSize;
        return {origin.x, 1 - origin.y - size.y, size.x, size.y};
    }

    glm::vec4 CoverRect() const
    {
        const auto artworkSize = ui.size / surfaceSize;
        const auto covered = artworkSize / std::min(artworkSize.x, artworkSize.y);
        return {(glm::vec2(1) - covered) * 0.5f, covered};
    }

    glm::vec2 HudOffset(HudAnchor anchor) const
    {
        const auto leading = (safe.origin - ui.origin) / ui.size;
        const auto trailing = (safe.origin + safe.size - ui.origin - ui.size) / ui.size;
        switch (anchor) {
        case HudAnchor::TopLeft: return {leading.x, -leading.y};
        case HudAnchor::Top: return {(leading.x + trailing.x) * .5f, -leading.y};
        case HudAnchor::TopRight: return {trailing.x, -leading.y};
        case HudAnchor::BottomLeft: return {leading.x, -trailing.y};
        case HudAnchor::BottomRight: return {trailing.x, -trailing.y};
        case HudAnchor::Projected:
        case HudAnchor::None: return {};
        }
        return {};
    }

    glm::mat4 WorldToUiClip() const
    {
        const auto rect = UiRect();
        glm::mat4 transform(1.0f);
        transform[0][0] = 1 / rect.z;
        transform[1][1] = 1 / rect.w;
        transform[3][0] = (1 - 2 * rect.x - rect.z) / rect.z;
        transform[3][1] = (1 - 2 * rect.y - rect.w) / rect.w;
        return transform;
    }
};
}
