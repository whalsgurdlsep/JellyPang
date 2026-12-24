#include "GlfwPlayPlatform.h"

#include <glad/glad.h>
#include <GLFW/glfw3.h>
#include <windows.h>

#include <array>
#include <iostream>
#include <stdexcept>
#include <string>

namespace {
struct GlfwLibrary {
    GlfwLibrary()
    {
        glfwSetErrorCallback([](int code, const char* message) { std::cerr << "GLFW " << code << ": " << message << '\n'; });
        if (!glfwInit()) {
            throw std::runtime_error("GLFW initialization failed.");
        }
    }

    ~GlfwLibrary() { glfwTerminate(); }
};
}

struct GlfwPlayPlatform::State {
    GlfwLibrary library;
    std::unique_ptr<GLFWwindow, decltype(&glfwDestroyWindow)> window{nullptr, glfwDestroyWindow};
    PlatformFrame clock;
    std::array<bool, GLFW_KEY_LAST + 1> previous{};
    bool pointer = false, extraPointer = false, suppressPointer = false;
};

GlfwPlayPlatform::GlfwPlayPlatform(const char* title, bool visible, bool srgb) : state(std::make_unique<State>())
{
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 3);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
    glfwWindowHint(GLFW_SRGB_CAPABLE, srgb ? GLFW_TRUE : GLFW_FALSE);
    glfwWindowHint(GLFW_VISIBLE, visible ? GLFW_TRUE : GLFW_FALSE);
    state->window.reset(glfwCreateWindow(1280, 720, title, nullptr, nullptr));
    if (!state->window) {
        throw std::runtime_error("OpenGL play window creation failed.");
    }
    glfwMakeContextCurrent(state->window.get());
    if (!gladLoadGLLoader(reinterpret_cast<GLADloadproc>(glfwGetProcAddress))) {
        throw std::runtime_error("OpenGL function loading failed.");
    }
    glfwSwapInterval(1);
}

GlfwPlayPlatform::~GlfwPlayPlatform() = default;

std::filesystem::path WindowsUserDirectory()
{
    const auto size = GetEnvironmentVariableW(L"LOCALAPPDATA", nullptr, 0);
    if (size == 0) {
        return {};
    }
    std::wstring path(size, L'\0');
    const auto length = GetEnvironmentVariableW(L"LOCALAPPDATA", path.data(), size);
    if (length == 0 || length >= size) {
        return {};
    }
    path.resize(length);
    return std::filesystem::path(path) / L"JellyGameOpenGL";
}

void GlfwPlayPlatform::PollEvents() { glfwPollEvents(); }
void GlfwPlayPlatform::WaitEvents() { glfwWaitEvents(); }
void GlfwPlayPlatform::WaitNetworkFrame() { glfwWaitEventsTimeout(0.01); }
bool GlfwPlayPlatform::ShouldClose() const { return glfwWindowShouldClose(state->window.get()) != 0; }
bool GlfwPlayPlatform::IsFocused() const { return glfwGetWindowAttrib(state->window.get(), GLFW_FOCUSED) != 0; }
void GlfwPlayPlatform::Present() { glfwSwapBuffers(state->window.get()); }
void GlfwPlayPlatform::ResetFrameTime() { state->clock.Reset(glfwGetTime()); }
double GlfwPlayPlatform::FrameSeconds() { return state->clock.Sample(glfwGetTime()); }

glm::ivec2 GlfwPlayPlatform::FramebufferSize() const
{
    glm::ivec2 size{};
    glfwGetFramebufferSize(state->window.get(), &size.x, &size.y);
    return size;
}

void GlfwPlayPlatform::DiscardInput()
{
    (void)ReadInput();
    state->suppressPointer = glfwGetMouseButton(state->window.get(), GLFW_MOUSE_BUTTON_LEFT) == GLFW_PRESS;
}

PlayFrameInput GlfwPlayPlatform::ReadInput()
{
    auto* window = state->window.get();
    std::array<bool, GLFW_KEY_LAST + 1> keys{};
    PlayFrameInput input;
    for (int key = GLFW_KEY_SPACE; key <= GLFW_KEY_LAST; ++key) {
        keys[key] = glfwGetKey(window, key) == GLFW_PRESS;
        input.screen.anyPressed |= keys[key] && !state->previous[key];
    }
    const auto pressed = [&](int key) { return keys[key] && !state->previous[key]; };
    input.screen.backPressed = pressed(GLFW_KEY_ESCAPE);
    input.screen.menuPressed = pressed(GLFW_KEY_TAB);
    input.screen.focused = IsFocused();
    input.backHeld = keys[GLFW_KEY_ESCAPE];
    input.enterPressed = pressed(GLFW_KEY_ENTER);
    input.restartPressed = pressed(GLFW_KEY_F5);
    input.projectionPressed = pressed(GLFW_KEY_F6);
    input.lensPressed = pressed(GLFW_KEY_F8);
    input.game.axes = {
        static_cast<float>((keys[GLFW_KEY_D] || keys[GLFW_KEY_RIGHT]) - (keys[GLFW_KEY_A] || keys[GLFW_KEY_LEFT])),
        static_cast<float>((keys[GLFW_KEY_W] || keys[GLFW_KEY_UP]) - (keys[GLFW_KEY_S] || keys[GLFW_KEY_DOWN]))};
    input.game.jump = pressed(GLFW_KEY_SPACE);
    input.game.togglePause = pressed(GLFW_KEY_P);
    input.game.commands.setTarget = pressed(GLFW_KEY_O);
    input.game.commands.reset = pressed(GLFW_KEY_R);
    for (int level = 1; level <= 5; ++level) {
        if (pressed(GLFW_KEY_0 + level)) {
            input.game.commands.directLevel = level;
        }
    }
    state->previous = keys;

    const bool click = glfwGetMouseButton(window, GLFW_MOUSE_BUTTON_LEFT) == GLFW_PRESS;
    const bool extra = glfwGetMouseButton(window, GLFW_MOUSE_BUTTON_RIGHT) == GLFW_PRESS ||
        glfwGetMouseButton(window, GLFW_MOUSE_BUTTON_MIDDLE) == GLFW_PRESS;
    state->suppressPointer &= click;
    input.screen.pointerDown = click && !state->suppressPointer;
    input.screen.anyPressed |= (input.screen.pointerDown && !state->pointer) || (extra && !state->extraPointer);
    state->pointer = input.screen.pointerDown;
    state->extraPointer = extra;

    glm::dvec2 cursor{};
    glm::ivec2 logical{};
    glfwGetCursorPos(window, &cursor.x, &cursor.y);
    glfwGetWindowSize(window, &logical.x, &logical.y);
    const auto pixels = glm::vec2(FramebufferSize());
    if (logical.x > 0 && logical.y > 0 && pixels.x > 0 && pixels.y > 0) {
        input.screen.point = CanvasViewport::Fit({{}, pixels}).ToCanvas(glm::vec2(cursor) * pixels / glm::vec2(logical));
    }
    return input;
}
