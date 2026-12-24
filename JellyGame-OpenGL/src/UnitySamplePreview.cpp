#include "UnitySamplePreview.h"

#include "FrameClock.h"
#include "ContentSource.h"
#include "OpenGlResources.h"
#include "UnitySpace.h"

#include <glad/glad.h>
#include <GLFW/glfw3.h>
#include <glm/gtc/type_ptr.hpp>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>


namespace {
using namespace StageAsset;
using namespace StageRender;
namespace fs = std::filesystem;

float BoxHitDistance(const Json& floor, const glm::vec3& origin, const glm::vec3& direction)
{
    const auto inverseModel = glm::inverse(ModelMatrix(floor.at("localToWorld")));
    const auto localRay = glm::vec3(inverseModel * glm::vec4(direction, 0));
    const auto localOrigin = glm::vec3(inverseModel * glm::vec4(origin, 1))
        - UnitySpace::ConvertVector(Vec3(floor.at("center")));
    const auto extents = Vec3(floor.at("size")) * 0.5f;
    float enter = 0, leave = std::numeric_limits<float>::infinity();
    for (int axis = 0; axis < 3; ++axis) {
        if (std::abs(localRay[axis]) < 0.000001f) {
            if (std::abs(localOrigin[axis]) > extents[axis]) {
                return std::numeric_limits<float>::infinity();
            }
            continue;
        }
        const auto a = (-extents[axis] - localOrigin[axis]) / localRay[axis];
        const auto b = (extents[axis] - localOrigin[axis]) / localRay[axis];
        enter = std::max(enter, std::min(a, b));
        leave = std::min(leave, std::max(a, b));
    }
    return enter <= leave && enter > 0 ? enter : std::numeric_limits<float>::infinity();
}

float MeshHitDistance(const fs::path& root, const Json& floor, const glm::vec3& origin, const glm::vec3& direction)
{
    const auto id = floor.at("meshId").get<std::string>();
    const ContentSource content(root);
    const auto catalog = content.ReadJson("assets.json");
    const auto& assets = catalog.at("assets");
    const auto asset = std::find_if(assets.begin(), assets.end(),
        [&](const Json& item) { return item.at("id") == id; });
    if (asset == assets.end()) {
        throw std::runtime_error("assets.json: missing collider mesh " + id + " on " +
            floor.at("colliderId").get<std::string>());
    }
    const auto geometry = content.LoadGeometry(fs::u8path(asset->at("dataFile").get<std::string>()), id);
    const auto model = ModelMatrix(floor.at("localToWorld"));
    float nearest = std::numeric_limits<float>::infinity();
    for (std::size_t i = 0; i < geometry.indices.size(); i += 3) {
        const auto a = glm::vec3(model * glm::vec4(geometry.vertices[geometry.indices[i]].position, 1));
        const auto b = glm::vec3(model * glm::vec4(geometry.vertices[geometry.indices[i + 1]].position, 1));
        const auto c = glm::vec3(model * glm::vec4(geometry.vertices[geometry.indices[i + 2]].position, 1));
        const auto edge1 = b - a;
        const auto edge2 = c - a;
        const auto perpendicular = glm::cross(direction, edge2);
        const float det = glm::dot(edge1, perpendicular);
        if (std::abs(det) < 0.000001f) {
            continue;
        }
        const auto relative = origin - a;
        const auto cross = glm::cross(relative, edge1);
        const float u = glm::dot(relative, perpendicular) / det;
        const float v = glm::dot(direction, cross) / det;
        const float distance = glm::dot(edge2, cross) / det;
        if (u >= 0 && v >= 0 && u + v <= 1 && distance > 0) {
            nearest = std::min(nearest, distance);
        }
    }
    return nearest;
}

void VerifyFloorHit(const fs::path& root, const Json& sample)
{
    const Json& floor = sample.at("floorHit");
    const auto origin = UnitySpace::ConvertVector(Vec3(sample.at("playerPosition")));
    const glm::vec3 direction(0, -1, 0);
    const std::string type = floor.value("type", "");
    if (type != "BoxCollider" && type != "MeshCollider") {
        throw std::runtime_error("sample.json: unsupported floor collider " + type + " on " +
            floor.at("colliderId").get<std::string>());
    }
    const float distance = type == "BoxCollider"
        ? BoxHitDistance(floor, origin, direction)
        : MeshHitDistance(root, floor, origin, direction);
    const auto expected = UnitySpace::ConvertVector(Vec3(floor.at("position")));
    if (!std::isfinite(distance) || glm::length(origin + distance * direction - expected) > 0.001f) {
        throw std::runtime_error("sample.json: floor raycast differs on " + floor.at("colliderId").get<std::string>());
    }
    std::cout << "Stage 1 floor raycast " << distance << " m (Unity "
        << floor.at("distance").get<float>() << " m)\n";
}

Geometry GlyphGeometry(const Json& glyphs)
{
    Geometry geometry;
    for (const auto& quad : glyphs.at("quads")) {
        const auto a = Vec3(quad.at("bottomLeft"));
        const auto b = Vec3(quad.at("topRight"));
        const auto uvA = Vec2(quad.at("uvBottomLeft"));
        const auto uvB = Vec2(quad.at("uvTopRight"));
        const auto first = static_cast<unsigned int>(geometry.vertices.size());
        geometry.vertices.insert(geometry.vertices.end(), {{a, uvA}, {{b.x, a.y, a.z}, {uvB.x, uvA.y}},
            {b, uvB}, {{a.x, b.y, a.z}, {uvA.x, uvB.y}}});
        geometry.indices.insert(geometry.indices.end(), {first, first + 1, first + 2, first, first + 2, first + 3});
    }
    geometry.submeshes.push_back({0, static_cast<unsigned int>(geometry.indices.size())});
    return geometry;
}

const char* PhaseName(FramePhase phase)
{
    constexpr std::array names{"Input", "FixedUpdate", "Physics", "PhysicsEvents", "Update", "LateUpdate", "UI"};
    return names.at(static_cast<std::size_t>(phase));
}

int RenderSample(const fs::path& root, const fs::path& capturePath, const fs::path& tracePath)
{
    const ContentSource content(root);
    const auto sample = content.ReadJson("sample.json");
    const auto engine = content.ReadJson("engine.json");
    VerifyFloorHit(root, sample);
    glfwSetErrorCallback([](int code, const char* message) { std::cerr << "GLFW " << code << ": " << message << '\n'; });
    if (!glfwInit()) {
        throw std::runtime_error("GLFW initialization failed.");
    }
    const GlfwLifetime glfw;
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 3);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
    glfwWindowHint(GLFW_SRGB_CAPABLE, GLFW_TRUE);
    if (!capturePath.empty()) {
        glfwWindowHint(GLFW_VISIBLE, GLFW_FALSE);
    }
    std::unique_ptr<GLFWwindow, decltype(&glfwDestroyWindow)> window(
        glfwCreateWindow(1280, 720, "JellyGame OpenGL - Stage 1", nullptr, nullptr), glfwDestroyWindow);
    if (!window) {
        throw std::runtime_error("OpenGL sample window creation failed.");
    }
    glfwMakeContextCurrent(window.get());
    if (!gladLoadGLLoader(reinterpret_cast<GLADloadproc>(glfwGetProcAddress))) {
        throw std::runtime_error("OpenGL function loading failed.");
    }
    glfwSwapInterval(1);
    CheckImageResult(CoInitializeEx(nullptr, COINIT_MULTITHREADED), root);
    const ComLifetime com;
    ComPtr<IWICImagingFactory> images;
    CheckImageResult(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
        IID_PPV_ARGS(&images)), root);

    std::vector<Draw> draws;
    std::map<std::string, std::shared_ptr<Texture>> textures;
    for (const auto& item : sample.at("draws")) {
        const auto id = item.at("id").get<std::string>();
        const auto geometry = content.LoadGeometry(fs::u8path(item.at("meshFile").get<std::string>()), id);
        auto& draw = draws.emplace_back();
        draw.model = ModelMatrix(item.at("localToWorld"));
        if (item.at("role") == "player") {
            draw.model[3].y += sample.at("previewOffsetY").get<float>();
        }
        draw.mesh = std::make_unique<MeshBuffer>(geometry);
        for (const auto& source : item.at("materials")) {
            auto& material = draw.materials.emplace_back();
            material.color = Color(source.at("color"));
            material.scale = Vec2(source.at("scale"));
            material.offset = Vec2(source.at("offset"));
            const auto texturePath = source.at("textureFile").get<std::string>();
            if (!texturePath.empty()) {
                auto& loaded = textures[texturePath];
                try {
                    if (!loaded) {
                        loaded = LoadTexture(images.Get(), root / fs::u8path(texturePath),
                            source.at("srgb"), source.at("filter") == "Point",
                            WrapMode(source.at("wrapU")), WrapMode(source.at("wrapV")));
                    }
                    material.texture = loaded;
                } catch (const std::exception& error) {
                    throw std::runtime_error(id + " / " + source.at("textureId").get<std::string>() + ": " + error.what());
                }
            }
        }
        draw.materials.resize(std::max(draw.materials.size(), geometry.submeshes.size()));
    }
    const auto& glyphs = sample.at("glyphs");
    Material text;
    text.color = Color(glyphs.at("color"));
    text.texture = LoadTexture(images.Get(), root / fs::u8path(glyphs.at("atlasFile").get<std::string>()),
        false, false, GL_CLAMP_TO_EDGE, GL_CLAMP_TO_EDGE);
    const MeshBuffer glyphMesh(GlyphGeometry(glyphs));
    const SampleProgram program;
    const auto& camera = sample.at("camera");
    const auto position = UnitySpace::ConvertVector(Vec3(camera.at("position")));
    const auto unityRotation = glm::quat(camera.at("rotation").at("w"), Vec3(camera.at("rotation")));
    const auto view = glm::inverse(UnitySpace::MakeTransform(position,
        UnitySpace::ConvertRotation(unityRotation), {1, 1, 1}));

    FrameClock clock(engine.at("fixedSeconds"), engine.at("maximumDeltaSeconds"));
    std::ofstream trace;
    if (!tracePath.empty()) {
        trace.open(tracePath);
        trace.exceptions(std::ios::failbit | std::ios::badbit);
        trace << "frame,fixedStep,phase,deltaSeconds,gameSeconds,uiSeconds\n" << std::setprecision(9);
    }
    const auto log = [&](const FrameEvent& event) {
        if (trace.is_open()) {
            trace << event.frame << ',' << event.fixedStep << ',' << PhaseName(event.phase)
                << ',' << event.deltaSeconds << ',' << event.gameSeconds << ',' << event.uiSeconds << '\n';
        }
    };
    double previous = glfwGetTime();
    bool paused = false, wasPressed = false;
    while (glfwWindowShouldClose(window.get()) == GLFW_FALSE) {
        glfwPollEvents();
        if (glfwGetKey(window.get(), GLFW_KEY_ESCAPE) == GLFW_PRESS) {
            break;
        }
        const bool pressed = glfwGetKey(window.get(), GLFW_KEY_P) == GLFW_PRESS;
        if (pressed && !wasPressed) {
            paused = !paused;
        }
        wasPressed = pressed;
        const double now = glfwGetTime();
        if (capturePath.empty()) {
            clock.Advance(now - previous, paused ? 0.0 : 1.0, log);
        } else {
            clock.Advance(0.045, 1.0, log);
            clock.Advance(0.1, 0.0, log);
        }
        previous = now;

        int width = 0, height = 0;
        glfwGetFramebufferSize(window.get(), &width, &height);
        if (width <= 0 || height <= 0) {
            glfwWaitEvents();
            continue;
        }
        const float aspect = static_cast<float>(width) / height;
        const float size = camera.at("orthographicSize");
        const float nearPlane = camera.at("nearPlane"), farPlane = camera.at("farPlane");
        const auto projection = camera.at("orthographic").get<bool>()
            ? glm::ortho(-size * aspect, size * aspect, -size, size, nearPlane, farPlane)
            : glm::perspective(glm::radians(camera.at("fieldOfView").get<float>()), aspect, nearPlane, farPlane);
        glViewport(0, 0, width, height);
        glEnable(GL_FRAMEBUFFER_SRGB);
        glEnable(GL_DEPTH_TEST);
        glEnable(GL_CULL_FACE);
        glDisable(GL_BLEND);
        glClearColor(0.09f, 0.12f, 0.16f, 1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        for (const auto& draw : draws) {
            glFrontFace(UnitySpace::ReversesWinding(draw.model) ? GL_CW : GL_CCW);
            for (std::size_t slot = 0; slot < draw.mesh->submeshes.size(); ++slot) {
                const auto& material = draw.materials[slot];
                program.Apply(projection * view * draw.model, material, material.texture ? 1 : 0);
                draw.mesh->Draw(slot);
            }
        }
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_CULL_FACE);
        glEnable(GL_BLEND);
        glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
        const auto reference = Vec2(glyphs.at("referenceResolution"));
        const float match = glyphs.at("matchWidthOrHeight");
        const float uiScale = std::pow(width / reference.x, 1.0f - match) *
            std::pow(height / reference.y, match);
        const float halfWidth = width / (2.0f * uiScale), halfHeight = height / (2.0f * uiScale);
        const auto ui = glm::ortho(-halfWidth, halfWidth, -halfHeight, halfHeight);
        program.Apply(ui * glm::translate(glm::mat4(1), glm::vec3(Vec2(glyphs.at("anchor")), 0)), text, 2);
        glyphMesh.Draw(0);

        if (glGetError() != GL_NO_ERROR) {
            throw std::runtime_error("An OpenGL error occurred while drawing the stage-one sample.");
        }
        if (!capturePath.empty()) {
            Capture(capturePath, width, height);
            break;
        }
        glfwSwapBuffers(window.get());
    }
    return 0;
}
}

int RunStageOneSample(const std::filesystem::path& root, const std::filesystem::path& capturePath,
    const std::filesystem::path& tracePath)
{
    try {
        return RenderSample(root, capturePath, tracePath);
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
