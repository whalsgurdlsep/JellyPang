#include "AndroidContentSource.h"

#include <algorithm>
#include <array>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>

std::vector<std::uint8_t> LoadProbeFile(const char* path)
{
    std::size_t size = 0;
    std::unique_ptr<void, decltype(&SDL_free)> file(SDL_LoadFile(path, &size), SDL_free);
    if (!file || size == 0) {
        throw std::runtime_error(std::string(path) + ": " + SDL_GetError());
    }
    const auto* bytes = static_cast<const std::uint8_t*>(file.get());
    return {bytes, bytes + size};
}

StageAsset::ContentSource AndroidContent()
{
    return StageAsset::ContentSource([](const auto& relativePath) {
        const auto file = relativePath.generic_u8string();
        const auto bytes = LoadProbeFile(file.c_str());
        return std::make_unique<std::istringstream>(std::string(bytes.begin(), bytes.end()), std::ios::binary);
    });
}

namespace {
using StageAsset::Json;

void ProjectProbeMesh(ProbeScene& scene, const StageAsset::Geometry& geometry)
{
    if (geometry.vertices.empty() || geometry.indices.empty()) {
        throw std::runtime_error("Empty JGM1 geometry");
    }
    scene.vertices.resize(geometry.vertices.size());
    scene.indices.assign(geometry.indices.begin(), geometry.indices.end());
    constexpr float infinity = std::numeric_limits<float>::infinity();
    std::array<float, 3> minimum{infinity, infinity, infinity};
    std::array<float, 3> maximum{-infinity, -infinity, -infinity};
    for (std::size_t index = 0; index < geometry.vertices.size(); ++index) {
        const auto& vertex = geometry.vertices[index];
        const auto [x, y, z] = std::array<float, 3>{vertex.position.x, vertex.position.y, vertex.position.z};
        const std::array<float, 3> projected{
            0.85f * x - 0.53f * z,
            0.33f * x + 0.78f * y + 0.53f * z,
            0.41f * x - 0.62f * y + 0.66f * z
        };
        for (std::size_t axis = 0; axis < projected.size(); ++axis) {
            if (!std::isfinite(projected[axis])) {
                throw std::runtime_error("Nonfinite JGM1 vertex");
            }
            minimum[axis] = std::min(minimum[axis], projected[axis]);
            maximum[axis] = std::max(maximum[axis], projected[axis]);
        }
        scene.vertices[index] = {projected[0], projected[1], projected[2], vertex.uv.x, 1 - vertex.uv.y};
    }
    const float span = std::max(maximum[0] - minimum[0], maximum[1] - minimum[1]);
    if (span <= 0) {
        throw std::runtime_error("Degenerate JGM1 geometry");
    }
    const float depthSpan = std::max(maximum[2] - minimum[2], 0.001f);
    for (auto& vertex : scene.vertices) {
        vertex.x = (vertex.x - (minimum[0] + maximum[0]) * 0.5f) * 1.7f / span;
        vertex.y = (vertex.y - (minimum[1] + maximum[1]) * 0.5f) * 1.7f / span;
        vertex.z = 0.1f + (vertex.z - minimum[2]) * 0.8f / depthSpan;
    }
}

void VerifyNavigation(const Json& navigation)
{
    const auto& vertices = navigation.at("vertices");
    const auto& indices = navigation.at("indices");
    if (vertices.empty() || indices.empty() || indices.size() % 3 != 0 ||
        navigation.at("areas").size() != indices.size() / 3) {
        throw std::runtime_error("Invalid exported NavMesh triangle or area count");
    }
    for (const auto& index : indices) {
        if (index.get<std::size_t>() >= vertices.size()) {
            throw std::runtime_error("NavMesh index outside vertex array");
        }
    }
    SDL_Log("STAGE7 navmesh vertices=%zu triangles=%zu", vertices.size(), indices.size() / 3);
}

}

ProbeScene LoadProbeScene(const StageAsset::ContentSource& content, const Json& scene)
{
    VerifyNavigation(scene.at("map").at("navigation"));
    const auto& world = scene.at("world");
    const auto found = std::find_if(world.begin(), world.end(), [](const auto& entry) {
        return entry.at("draw").at("name") == "cookie_high.001";
    });
    if (found == world.end()) {
        throw std::runtime_error("Cookie sample not found in play.json");
    }
    const auto& draw = found->at("draw");
    const auto& material = draw.at("materials").at(0);
    ProbeScene sample;
    const auto meshPath = draw.at("meshFile").get<std::string>();
    ProjectProbeMesh(sample, content.LoadGeometry(std::filesystem::u8path(meshPath), draw.at("meshId")));
    const auto texturePath = material.at("textureFile").get<std::string>();
    const SurfacePtr png(SDL_LoadPNG(texturePath.c_str()), SDL_DestroySurface);
    if (png) {
        sample.texture.reset(SDL_ConvertSurface(png.get(), SDL_PIXELFORMAT_RGBA32));
    }
    if (!sample.texture) {
        throw std::runtime_error(texturePath + ": " + SDL_GetError());
    }
    sample.textureSrgb = material.at("srgb").get<bool>();
    const auto& surface = *sample.texture;
    const auto* pixels = static_cast<const std::uint8_t*>(surface.pixels);
    std::size_t clearPixels = 0, partialPixels = 0, opaquePixels = 0;
    for (int y = 0; y < surface.h; ++y) {
        for (int x = 0; x < surface.w; ++x) {
            const auto alpha = pixels[y * surface.pitch + x * 4 + 3];
            clearPixels += alpha == 0;
            partialPixels += alpha > 0 && alpha < 255;
            opaquePixels += alpha == 255;
        }
    }
    SDL_Log("STAGE7 assets mesh=%s vertices=%zu indices=%zu png=%dx%d srgb=%d alpha=%zu/%zu/%zu", meshPath.c_str(),
        sample.vertices.size(), sample.indices.size(), surface.w, surface.h, sample.textureSrgb,
        clearPixels, partialPixels, opaquePixels);
    return sample;
}

