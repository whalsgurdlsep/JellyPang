#pragma once

#include "PlatformFrame.h"
#include "RuntimeSession.h"

#include <memory>

struct PlayFrameInput {
    StageTwo::Input game;
    ScreenInput screen;
    bool backHeld = false, enterPressed = false, restartPressed = false;
    bool projectionPressed = false, lensPressed = false;
};

std::filesystem::path WindowsUserDirectory();

class GlfwPlayPlatform {
public:
    GlfwPlayPlatform(const char* title, bool visible, bool srgb = true);
    ~GlfwPlayPlatform();
    GlfwPlayPlatform(const GlfwPlayPlatform&) = delete;
    GlfwPlayPlatform& operator=(const GlfwPlayPlatform&) = delete;

    void PollEvents();
    void WaitEvents();
    void WaitNetworkFrame();
    bool ShouldClose() const;
    bool IsFocused() const;
    glm::ivec2 FramebufferSize() const;
    void Present();
    void ResetFrameTime();
    double FrameSeconds();
    void DiscardInput();
    PlayFrameInput ReadInput();

private:
    struct State;
    std::unique_ptr<State> state;
};
