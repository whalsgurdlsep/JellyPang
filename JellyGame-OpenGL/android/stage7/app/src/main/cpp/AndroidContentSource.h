#pragma once

#include "ContentSource.h"

#include <SDL3/SDL.h>

#include <cstdint>
#include <memory>
#include <vector>

struct ProbeVertex {
    float x, y, z, u, v;
};

using SurfacePtr = std::unique_ptr<SDL_Surface, decltype(&SDL_DestroySurface)>;

struct ProbeScene {
    std::vector<ProbeVertex> vertices;
    std::vector<std::uint32_t> indices;
    SurfacePtr texture{nullptr, SDL_DestroySurface};
    bool textureSrgb = false;
};

std::vector<std::uint8_t> LoadProbeFile(const char* path);
StageAsset::ContentSource AndroidContent();
ProbeScene LoadProbeScene(const StageAsset::ContentSource& content, const StageAsset::Json& scene);

