#pragma once

#include <glm/vec2.hpp>

#include <algorithm>

class PlatformFrame {
public:
    void Reset(double now) { previous = now; ready = true; }

    double Sample(double now)
    {
        const auto elapsed = ready ? std::max(0.0, now - previous) : 0.0;
        Reset(now);
        return elapsed;
    }

private:
    double previous = 0;
    bool ready = false;
};

struct CanvasViewport {
    glm::vec2 origin{}, size{1, 1};

    static CanvasViewport Fit(const CanvasViewport& area)
    {
        constexpr float referenceAspect = 1280.0f / 720;
        const float width = std::max(1.0f, std::min(area.size.x, area.size.y * referenceAspect));
        const glm::vec2 fitted{width, width / referenceAspect};
        return {area.origin + (area.size - fitted) * 0.5f, fitted};
    }

    glm::vec2 ToCanvas(glm::vec2 surfacePoint) const
    {
        const auto point = (surfacePoint - origin) / size;
        return {point.x, 1 - point.y};
    }

    glm::vec2 ToSurface(glm::vec2 canvasPoint) const
    {
        return origin + glm::vec2(canvasPoint.x, 1 - canvasPoint.y) * size;
    }
};

struct ScreenInput {
    glm::vec2 point{};
    bool anyPressed = false, backPressed = false, menuPressed = false;
    bool pointerDown = false, focused = true;
};
