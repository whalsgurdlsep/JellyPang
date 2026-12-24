#include "OpenGlWorldRenderer.h"

#include "OpenGlWorldShaders.h"
#include "MinimapPlacement.h"
#include "ModeShaders.h"
#include "PlatformFrame.h"
#include "UnitySpace.h"
#include "WorldView.h"

#include <glm/gtc/matrix_inverse.hpp>

#include <array>
#include <cmath>
#include <map>
#include <optional>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>

namespace StageFour {
namespace {
using namespace StageRender;

constexpr int waterKind = 4;
constexpr int spriteKind = 5;

glm::vec3 Linear(glm::vec3 rgb)
{
    for (int channel = 0; channel < 3; ++channel) {
        const float value = rgb[channel];
        rgb[channel] = value <= 0.04045f ? value / 12.92f : std::pow((value + 0.055f) / 1.055f, 2.4f);
    }
    return rgb;
}

glm::vec4 LinearColor(const glm::vec4& color)
{
    return {Linear(glm::vec3(color)), color.a};
}

glm::vec3 WorldVector(const Json& value)
{
    return UnitySpace::ConvertVector(Vec3(value));
}

void BindTexture(int unit, GLenum target, GLuint texture)
{
    glActiveTexture(GL_TEXTURE0 + unit);
    glBindTexture(target, texture);
}

struct Shader {
    GLuint handle;

    Shader(GLenum type, const std::string& source) : handle(glCreateShader(type))
    {
        const auto code = source.c_str();
        glShaderSource(handle, 1, &code, nullptr);
        glCompileShader(handle);
        GLint success = GL_FALSE;
        glGetShaderiv(handle, GL_COMPILE_STATUS, &success);
        if (success == GL_FALSE) {
            char log[4096]{};
            glGetShaderInfoLog(handle, sizeof(log), nullptr, log);
            glDeleteShader(handle);
            throw std::runtime_error(std::string("Stage 4 GLSL compile: ") + log);
        }
    }

    ~Shader()
    {
        glDeleteShader(handle);
    }
};

class Program {
public:
    Program(const std::string& vertex, const std::string& fragment)
    {
        const Shader vertexShader(GL_VERTEX_SHADER, vertex), fragmentShader(GL_FRAGMENT_SHADER, fragment);
        handle = glCreateProgram();
        glAttachShader(handle, vertexShader.handle);
        glAttachShader(handle, fragmentShader.handle);
        glLinkProgram(handle);
        GLint success = GL_FALSE;
        glGetProgramiv(handle, GL_LINK_STATUS, &success);
        if (success == GL_FALSE) {
            char log[4096]{};
            glGetProgramInfoLog(handle, sizeof(log), nullptr, log);
            glDeleteProgram(handle);
            throw std::runtime_error(std::string("Stage 4 GLSL link: ") + log);
        }
    }

    ~Program()
    {
        glDeleteProgram(handle);
    }

    void Use() const
    {
        glUseProgram(handle);
    }

    void Set(const char* name, int value)
    {
        glUniform1i(Location(name), value);
    }

    void Set(const char* name, float value)
    {
        glUniform1f(Location(name), value);
    }

    void Set(const char* name, glm::vec2 value)
    {
        glUniform2fv(Location(name), 1, glm::value_ptr(value));
    }

    void Set(const char* name, glm::vec3 value)
    {
        glUniform3fv(Location(name), 1, glm::value_ptr(value));
    }

    void Set(const char* name, glm::vec4 value)
    {
        glUniform4fv(Location(name), 1, glm::value_ptr(value));
    }

    void SetDiscs(const StageFive::SurvivalLighting& lighting)
    {
        const auto count = static_cast<GLsizei>(lighting.tile.y);
        if (count > 0) {
            glUniform4fv(Location("survivalDiscs[0]"), count, glm::value_ptr(lighting.discs.front()));
        }
    }

    void Set(const char* name, const glm::mat3& value)
    {
        glUniformMatrix3fv(Location(name), 1, GL_FALSE, glm::value_ptr(value));
    }

    void Set(const char* name, const glm::mat4& value)
    {
        glUniformMatrix4fv(Location(name), 1, GL_FALSE, glm::value_ptr(value));
    }

private:
    GLint Location(const char* name)
    {
        const auto found = locations.find(name);
        return found != locations.end() ? found->second : locations.emplace(name, glGetUniformLocation(handle, name)).first->second;
    }

    GLuint handle = 0;
    std::unordered_map<std::string_view, GLint> locations;
};

struct Framebuffer {
    GLuint handle = 0;
    Framebuffer()
    {
        glGenFramebuffers(1, &handle);
    }

    ~Framebuffer()
    {
        glDeleteFramebuffers(1, &handle);
    }
};

struct ScreenTriangle {
    GLuint handle = 0;
    ScreenTriangle()
    {
        glGenVertexArrays(1, &handle);
    }

    ~ScreenTriangle()
    {
        glDeleteVertexArrays(1, &handle);
    }

    void Draw() const
    {
        glBindVertexArray(handle);
        glDrawArrays(GL_TRIANGLES, 0, 3);
    }
};

struct Target {
    Framebuffer framebuffer, copiedDepthFramebuffer;
    Texture color, depth, copiedDepth;
    int width = 0, height = 0;

    static void Allocate(GLuint texture, GLint format, GLenum channels, int width, int height)
    {
        BindTexture(0, GL_TEXTURE_2D, texture);
        glTexImage2D(GL_TEXTURE_2D, 0, format, width, height, 0, channels, GL_FLOAT, nullptr);
        const GLint filter = channels == GL_DEPTH_COMPONENT ? GL_NEAREST : GL_LINEAR;
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, filter);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, filter);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    }

    static void Check()
    {
        if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) {
            throw std::runtime_error("Stage 4 framebuffer is incomplete.");
        }
    }

    void Resize(int nextWidth, int nextHeight, bool colorPass)
    {
        if (nextWidth == width && nextHeight == height) {
            return;
        }
        width = nextWidth;
        height = nextHeight;
        Allocate(depth.handle, GL_DEPTH_COMPONENT24, GL_DEPTH_COMPONENT, width, height);
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer.handle);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, depth.handle, 0);
        if (colorPass) {
            Allocate(color.handle, GL_RGBA16F, GL_RGBA, width, height);
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, color.handle, 0);
            Check();
            Allocate(copiedDepth.handle, GL_DEPTH_COMPONENT24, GL_DEPTH_COMPONENT, width, height);
            glBindFramebuffer(GL_FRAMEBUFFER, copiedDepthFramebuffer.handle);
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, copiedDepth.handle, 0);
        }
        glDrawBuffer(GL_NONE);
        glReadBuffer(GL_NONE);
        Check();
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
    }

    void Bind() const
    {
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer.handle);
        glViewport(0, 0, width, height);
    }

    void CopyDepth() const
    {
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, copiedDepthFramebuffer.handle);
        glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GL_DEPTH_BUFFER_BIT, GL_NEAREST);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, framebuffer.handle);
    }
};

struct BloomTarget {
    Framebuffer framebuffer;
    Texture color;
    int width = 0, height = 0;

    void Bind(int nextWidth, int nextHeight)
    {
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer.handle);
        if (width != nextWidth || height != nextHeight) {
            width = nextWidth;
            height = nextHeight;
            Target::Allocate(color.handle, GL_RGBA16F, GL_RGBA, width, height);
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, color.handle, 0);
            Target::Check();
        }
        glViewport(0, 0, width, height);
    }
};

struct BloomLevel {
    BloomTarget down, up;
};

struct Surface {
    int kind = 0, queue = 2000, cull = 2;
    bool blend = false, depthWrite = true, clip = false, receiveShadows = true, needsDepth = false;
    GLenum src = GL_SRC_ALPHA, dst = GL_ONE_MINUS_SRC_ALPHA, srcAlpha = GL_ONE, dstAlpha = GL_ONE_MINUS_SRC_ALPHA,
        blendEquation = GL_FUNC_ADD;
    GLuint albedo = 0, normal = 0, metal = 0, emission = 0, occlusion = 0;
    glm::vec4 base{1}, second{1}, fresnel{1}, reflect{1}, lightEmission{0}, shallow{0}, deep{0};
    glm::vec2 uvScale{1}, uvOffset{0};
    float metallic = 0, smoothness = 0.5f, normalStrength = 1, smoothnessFromAlpha = 0, cutoff = 0.5f;
    float fresnelPower = 1, reflectIntensity = 0, reflectionSmoothness = 0, reflectionScale = 1;
    float textureBrightness = 0, colorBrightness = 0, occlusionStrength = 1;
    float waveSpeed = 0, swellSpeed = 0, liquidDepth = 1, edgeDistortion = 0, displacement = 0;
    float noiseScale = 1, liquidTiling = 1, liquidSpeed = 0;
};

class Catalog {
public:
    Catalog(const fs::path& root, IWICImagingFactory* images) : root(root), images(images)
    {
        auto catalog = ReadJson(root / "map-assets.json");
        for (auto& asset : catalog.at("assets")) {
            const std::string id = asset.at("id");
            assets.emplace(id, std::move(asset));
        }
    }

    GLuint TextureFile(const std::string& file, bool srgb, const std::string& filter, GLint wrapU, GLint wrapV)
    {
        if (file.empty()) {
            return 0;
        }
        const auto key = std::make_tuple(file, srgb, filter, wrapU, wrapV);
        auto& entry = textures[key];
        if (!entry) {
            glActiveTexture(GL_TEXTURE0);
            entry = LoadTexture(images, root / fs::u8path(file), srgb, filter == "Point", wrapU, wrapV);
            glGenerateMipmap(GL_TEXTURE_2D);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, filter == "Point" ? GL_NEAREST_MIPMAP_NEAREST :
                filter == "Trilinear" ? GL_LINEAR_MIPMAP_LINEAR : GL_LINEAR_MIPMAP_NEAREST);
        }
        return entry->handle;
    }

    const Surface& GetSurface(const Json& item)
    {
        const std::string id = item.value("id", "");
        const auto found = surfaces.find(id);
        return found != surfaces.end() ? found->second : surfaces.emplace(id, LoadSurface(id, item)).first->second;
    }

private:
    static GLenum BlendFactor(int index, GLenum fallback)
    {
        constexpr std::array<GLenum, 11> factors{GL_ZERO, GL_ONE, GL_DST_COLOR, GL_SRC_COLOR, GL_ONE_MINUS_DST_COLOR,
            GL_SRC_ALPHA, GL_ONE_MINUS_SRC_COLOR, GL_DST_ALPHA, GL_ONE_MINUS_DST_ALPHA, GL_SRC_ALPHA_SATURATE,
            GL_ONE_MINUS_SRC_ALPHA};
        return index >= 0 && index < static_cast<int>(factors.size()) ? factors[index] : fallback;
    }

    GLuint GetTexture(const std::string& id, bool linear = false)
    {
        const auto asset = assets.find(id);
        if (asset == assets.end() || asset->second.value("type", "") != "Texture2D") {
            return 0;
        }
        const auto& source = asset->second;
        const auto descriptor = ReadJson(root / fs::u8path(source.at("dataFile").get<std::string>()));
        const std::string original = source.value("originalFile", "");
        return TextureFile(original.empty() ? descriptor.value("decodedFile", "") : original,
            !linear && descriptor.value("srgb", true),
            descriptor.value("filter", "Bilinear"), WrapMode(descriptor.value("wrapU", "Repeat")),
            WrapMode(descriptor.value("wrapV", "Repeat")));
    }

    Surface LoadSurface(const std::string& id, const Json& draw)
    {
        Surface surface;
        const auto asset = assets.find(id);
        if (asset == assets.end() || asset->second.value("dataFile", "").empty()) {
            surface.base = LinearColor(Color(draw.at("color")));
            surface.uvScale = Vec2(draw.at("scale"));
            surface.uvOffset = Vec2(draw.at("offset"));
            surface.albedo = TextureFile(draw.at("textureFile"), draw.at("srgb"), draw.at("filter"),
                WrapMode(draw.at("wrapU")), WrapMode(draw.at("wrapV")));
            return surface;
        }
        const auto material = ReadJson(root / fs::u8path(asset->second.at("dataFile").get<std::string>()));
        const auto shader = assets.find(material.value("shaderId", ""));
        const std::string name = shader == assets.end() ? "" : shader->second.value("name", "");
        std::unordered_map<std::string, const Json*> properties;
        for (const auto& property : material.at("properties")) {
            properties.emplace(property.at("name"), &property);
        }
        const auto value = [&](const char* key, glm::vec4 fallback) {
            const auto entry = properties.find(key);
            if (entry == properties.end()) {
                return fallback;
            }
            const auto& vector = entry->second->at("value");
            return glm::vec4(Vec3(vector), vector.at("w").get<float>());
        };
        const auto number = [&](const char* key, float fallback) { return value(key, glm::vec4(fallback)).x; };
        const auto color = [&](const char* key, glm::vec4 fallback) { return LinearColor(value(key, fallback)); };
        const auto texture = [&](const char* key, bool linear = false) {
            const auto entry = properties.find(key);
            return entry == properties.end() ? 0 : GetTexture(entry->second->value("textureId", ""), linear);
        };
        const auto hasKeyword = [&](const char* key) {
            const auto& keywords = material.at("keywords");
            return std::find(keywords.begin(), keywords.end(), key) != keywords.end();
        };

        const bool heart = name.find("Unlit_Heartbear") != std::string::npos;
        const bool enemy = name.find("Unlit_EnemyBear") != std::string::npos;
        const bool chocolate = name.find("ChocolateShaderGraph") != std::string::npos;
        const bool water = name.find("WaterShaderGraph") != std::string::npos;
        const bool litJelly = name.find("BearJellyShader") != std::string::npos;
        const bool unlit = name.find("Unlit") != std::string::npos || name.find("TextMeshPro") != std::string::npos;
        surface.kind = heart ? 1 : enemy ? 2 : chocolate ? 3 : water ? waterKind : unlit ? spriteKind : litJelly ? 6 : 0;
        surface.queue = material.value("renderQueue", 2000);
        surface.cull = static_cast<int>(number("_Cull", number("_CullMode", 2)));
        surface.blend = surface.queue >= 2501 || number("_Surface", 0) > 0 || water;
        surface.depthWrite = number("_ZWrite", surface.blend ? 0.0f : 1.0f) > 0;
        surface.clip = number("_AlphaClip", 0) > 0 || hasKeyword("_ALPHATEST_ON");
        surface.cutoff = number("_Cutoff", 0.5f);
        surface.receiveShadows = number("_ReceiveShadows", 1) > 0 && !hasKeyword("_RECEIVE_SHADOWS_OFF");
        surface.needsDepth = water;
        surface.src = BlendFactor(static_cast<int>(number("_SrcBlend", 5)), surface.src);
        surface.dst = BlendFactor(static_cast<int>(number("_DstBlend", 10)), surface.dst);
        surface.srcAlpha = BlendFactor(static_cast<int>(number("_SrcBlendAlpha", 1)), surface.srcAlpha);
        surface.dstAlpha = BlendFactor(static_cast<int>(number("_DstBlendAlpha", 10)), surface.dstAlpha);
        constexpr std::array<GLenum, 5> equations{GL_FUNC_ADD, GL_FUNC_SUBTRACT, GL_FUNC_REVERSE_SUBTRACT, GL_MIN, GL_MAX};
        surface.blendEquation = equations[std::clamp(static_cast<int>(number("_BlendOp", 0)), 0, 4)];

        const char* albedo = texture("_BaseMap") ? "_BaseMap" : "_MainTex";
        surface.albedo = texture(albedo);
        const auto albedoProperty = properties.find(albedo);
        if (albedoProperty != properties.end()) {
            surface.uvScale = Vec2(albedoProperty->second->at("scale"));
            surface.uvOffset = Vec2(albedoProperty->second->at("offset"));
        }
        surface.normal = texture(properties.count("_NormalMap") ? "_NormalMap" : "_BumpMap", true);
        surface.metal = texture(litJelly ? "_MaskMap" : "_MetallicGlossMap", true);
        surface.emission = texture("_EmissionMap");
        surface.occlusion = texture("_OcclusionMap", true);
        surface.base = color(heart ? "_BaseColor_01" : "_BaseColor", value("_Color", glm::vec4(1)));
        surface.second = color("_BaseColor_02", glm::vec4(1));
        surface.fresnel = color(enemy ? "_Fresnel_Color" : "_FresnelColor", glm::vec4(1));
        surface.reflect = color(enemy ? "_Color" : "_ReflectColor", glm::vec4(1));
        surface.lightEmission = color(litJelly ? "_Emission" : "_EmissionColor", glm::vec4(0));
        surface.shallow = color("_ShallowWaterColor", glm::vec4(0));
        surface.deep = color("_DeepWaterColor", glm::vec4(0));
        surface.metallic = number("_Metallic", number("_Metalic", 0));
        surface.smoothness = number("_Smoothness", 0.5f);
        surface.normalStrength = number("_Normal_Strength", number("_BumpScale", 1));
        surface.smoothnessFromAlpha = number("_SmoothnessTextureChannel", 0);
        surface.occlusionStrength = number("_OcclusionStrength", 1);
        surface.fresnelPower = number(enemy ? "_Fresnel" : "_FresnelPower", 1);
        surface.reflectIntensity = number("_ReflectIntensity", 0);
        surface.reflectionSmoothness = number("_ReflectionSmoothness", 0);
        surface.reflectionScale = number("_Scale", 1);
        surface.textureBrightness = number("_TextureBrightness", 0);
        surface.colorBrightness = number("_ColorBrightness", 0);
        surface.waveSpeed = number("_WaveSpeed", 0);
        surface.swellSpeed = number("_Swell_Speed", 0);
        surface.liquidDepth = number("_Depth", 1);
        surface.edgeDistortion = number("_Edge_Distortion", 0);
        surface.displacement = number("_Displacement", 0);
        surface.noiseScale = number("_Noise_Scale", 1);
        surface.liquidTiling = number("_Tiling", 1);
        surface.liquidSpeed = number("_Speed", 0);
        return surface;
    }

    fs::path root;
    IWICImagingFactory* images;
    std::unordered_map<std::string, Json> assets;
    std::unordered_map<std::string, Surface> surfaces;
    std::map<std::tuple<std::string, bool, std::string, GLint, GLint>, std::unique_ptr<Texture>> textures;
};

struct Camera {
    glm::mat4 view, projection;
    glm::vec3 position, forward;
    glm::vec4 clear;
    int mask, clearFlags;
    float fov;
    bool orthographic;
};

struct Sprite {
    StageRender::Draw draw;
    Json source;
    Surface surface;
};

struct Call {
    const MeshBuffer* mesh;
    const Surface* surface;
    glm::mat4 model;
    glm::vec3 center;
    std::size_t slot;
    int layer;
    bool cast, receive;
    std::optional<glm::vec3> tint;
    float tileFlash = -1;
};

bool Visible(const MeshBuffer& mesh, const glm::mat4& transform, float padding)
{
    const glm::vec3 lower = mesh.boundsMin - padding, upper = mesh.boundsMax + padding;
    unsigned int outside = 63;
    for (int corner = 0; corner < 8; ++corner) {
        const auto clip = transform * glm::vec4(corner & 1 ? upper.x : lower.x,
            corner & 2 ? upper.y : lower.y, corner & 4 ? upper.z : lower.z, 1);
        const unsigned int mask = static_cast<unsigned int>(clip.x < -clip.w) |
            (static_cast<unsigned int>(clip.x > clip.w) << 1) |
            (static_cast<unsigned int>(clip.y < -clip.w) << 2) |
            (static_cast<unsigned int>(clip.y > clip.w) << 3) |
            (static_cast<unsigned int>(clip.z < -clip.w) << 4) |
            (static_cast<unsigned int>(clip.z > clip.w) << 5);
        outside &= mask;
    }
    return outside == 0;
}
}

class Passes::State {
public:
    State(const fs::path& root, const Json& visual, IWICImagingFactory* images)
        : settings(visual), map(visual.at("minimap")), post(visual.value("post", Json::object())), catalog(root, images), images(images),
          world(std::string("#version 330 core\n") + noiseGlsl + worldVertex,
              std::string("#version 330 core\n") + noiseGlsl + survivalUniforms + survivalGlsl + paintGlsl + worldFragment),
          sky(screenVertex, std::string("#version 330 core\n") + survivalGlsl + skyFragment),
          bloom(screenVertex, bloomFragment), compose(screenVertex, composeFragment),
          lightDirection(glm::normalize(WorldVector(settings.at("lightDirection")))),
          lightColor(glm::vec3(Color(settings.at("lightColor"))) * settings.at("lightIntensity").get<float>()),
          ambientSky(Color(settings.at("ambientSky"))), ambientGround(Color(settings.at("ambientGround")))
    {
        const auto& environment = settings.at("sky");
        if (environment.is_object()) {
            LoadSky(root, environment);
        }
        if (settings.contains("ambientProbe") && settings.at("ambientProbe").size() == probe.size()) {
            for (std::size_t index = 0; index < probe.size(); ++index) {
                const auto& term = settings.at("ambientProbe").at(index);
                probe[index] = glm::vec4(Vec3(term), term.at("w").get<float>());
                hasAmbientProbe = hasAmbientProbe || glm::dot(glm::vec3(probe[index]), glm::vec3(probe[index])) > 1e-8f;
            }
        }
        for (const auto& id : map.at("arrowIds")) {
            arrows.emplace(id.get<std::string>());
        }
        icons.reserve(map.at("icons").size());
        for (const auto& icon : map.at("icons")) {
            Geometry geometry;
            for (std::size_t index = 0; index < icon.at("vertices").size(); ++index) {
                geometry.vertices.push_back({glm::vec3(Vec2(icon.at("vertices").at(index)), 0),
                    Vec2(icon.at("uv").at(index)), {0, 0, -1}});
            }
            geometry.indices = icon.at("triangles").get<std::vector<unsigned int>>();
            UnitySpace::ConvertTriangles(geometry.indices);
            geometry.submeshes.push_back({0, static_cast<unsigned int>(geometry.indices.size())});
            auto& sprite = icons.emplace_back();
            sprite.source = icon;
            sprite.draw.model = ModelMatrix(icon.at("localToWorld"));
            sprite.draw.mesh = std::make_shared<MeshBuffer>(geometry);
            sprite.surface.kind = spriteKind;
            sprite.surface.queue = 3000;
            sprite.surface.cull = 0;
            sprite.surface.blend = true;
            sprite.surface.depthWrite = false;
            sprite.surface.base = LinearColor(Color(icon.at("color")));
            sprite.surface.albedo = catalog.TextureFile(icon.at("texture"), icon.at("srgb"), "Bilinear",
                GL_CLAMP_TO_EDGE, GL_CLAMP_TO_EDGE);
        }
        int limit = 0;
        glGetIntegerv(GL_MAX_TEXTURE_SIZE, &limit);
        const int shadowSize = std::clamp(settings.at("shadowResolution").get<int>(), 1, limit);
        shadows.Resize(shadowSize, shadowSize, false);
        BindTexture(0, GL_TEXTURE_2D, shadows.depth.handle);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_MODE, GL_COMPARE_REF_TO_TEXTURE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_FUNC, GL_LEQUAL);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        if (map.contains("maskTexture")) {
            maskTexture = catalog.TextureFile(map.at("maskTexture"), false, "Bilinear", GL_CLAMP_TO_EDGE, GL_CLAMP_TO_EDGE);
        }
        const auto splits = settings.value("shadowSplits", std::vector<float>{});
        shadowCount = std::min<int>(static_cast<int>(splits.size()) + 1, 4);
        for (int index = 0; index + 1 < shadowCount; ++index) {
            splitRatios[index] = splits[index];
        }
        minimap.Resize(map.at("width"), map.at("height"), true);
    }

    void Render(const std::vector<Item>& items, const Frame& frame, int width, int height)
    {
        main.Resize(width, height, true);
        const glm::vec3 destination = frame.player + WorldVector(map.at("offset"));
        if (frame.comparison) {
            mapPosition = destination;
        } else {
            AdvanceMinimap(frame.player, frame.delta);
        }
        const auto miniRotation = UnitySpace::ConvertRotation(StageAsset::Rotation(map.at("rotation")));
        const auto miniView = glm::inverse(UnitySpace::MakeTransform(*mapPosition, miniRotation, glm::vec3(1)));
        const float mapAspect = static_cast<float>(minimap.width) / minimap.height;
        const float mapNear = map.at("near"), mapFar = map.at("far"), mapSize = map.at("size");
        const bool mapOrtho = map.at("orthographic");
        const auto miniProjection = mapOrtho ? glm::ortho(-mapSize * mapAspect, mapSize * mapAspect, -mapSize,
            mapSize, mapNear, mapFar) : glm::perspective(glm::radians(map.at("fov").get<float>()), mapAspect, mapNear, mapFar);
        const Camera miniCamera{miniView, miniProjection, *mapPosition, miniRotation * glm::vec3(0, 0, -1),
            LinearColor(Color(map.at("clear"))), map.at("mask"), map.at("clearFlags"), map.at("fov"), mapOrtho};
        Camera mainCamera{frame.view, frame.projection, frame.camera,
            glm::normalize(glm::vec3(glm::inverse(frame.view)[2]) * -1.0f), LinearColor(Color(settings.at("clearColor"))),
            settings.at("cameraMask"), settings.at("clearFlags"), settings.at("perspectiveFov"), frame.orthographic};
        const auto calls = MakeCalls(items, frame);
        if (!frame.survival) {
            RenderShadows(calls, mainCamera, frame);
        }
        RenderCamera(main, mainCamera, calls, frame);
        if (!frame.survival) {
            RenderShadows(calls, miniCamera, frame);
            RenderCamera(minimap, miniCamera, calls, frame);
        }
        const auto glow = frame.survival ? 0 : RenderBloom();
        Composite(main, width, height, !frame.comparison && !frame.hideMinimap && !frame.survival,
            frame.previewLens, !frame.survival, glow, frame.fitMinimapToUi);
    }

    void CaptureMinimap(const fs::path& path)
    {
        Composite(minimap, minimap.width, minimap.height, false, false, false, 0);
        CaptureImage(images, path, minimap.width, minimap.height);
    }

    void ResetCamera()
    {
        mapPosition.reset();
    }

    void AdvanceMinimap(glm::vec3 player, float seconds)
    {
        const auto destination = player + WorldVector(map.at("offset"));
        if (!mapPosition) {
            mapPosition = map.contains("initialPosition") ? WorldVector(map.at("initialPosition")) : destination;
        }
        *mapPosition = glm::mix(*mapPosition, destination, std::clamp(seconds * map.at("smooth").get<float>(), 0.0f, 1.0f));
    }

private:
    void LoadSky(const fs::path& root, const Json& environment)
    {
        const int size = environment.at("size");
        if (size <= 0 || size > 4096) {
            throw std::runtime_error("Invalid exported Stage 4 cubemap size.");
        }
        std::ifstream stream(root / fs::u8path(environment.at("file").get<std::string>()), std::ios::binary);
        stream.exceptions(std::ios::failbit | std::ios::badbit);
        std::vector<glm::vec4> pixels(static_cast<std::size_t>(size) * size);
        BindTexture(6, GL_TEXTURE_CUBE_MAP, skyTexture.handle);
        for (int face = 0; face < 6; ++face) {
            stream.read(reinterpret_cast<char*>(pixels.data()), pixels.size() * sizeof(pixels.front()));
            glTexImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, GL_RGBA16F, size, size, 0, GL_RGBA, GL_FLOAT, pixels.data());
        }
        glGenerateMipmap(GL_TEXTURE_CUBE_MAP);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_R, GL_CLAMP_TO_EDGE);
        glEnable(GL_TEXTURE_CUBE_MAP_SEAMLESS);
        hasSky = true;
        const auto tint = Linear(glm::vec3(Color(environment.at("tint"))));
        skyMultiplier = tint * (environment.at("exposure").get<float>() / Linear(glm::vec3(0.5f)).r);
        skyRotation = glm::mat3(glm::rotate(glm::mat4(1), glm::radians(environment.at("rotation").get<float>()),
            glm::vec3(0, 1, 0)));
    }

    std::vector<Call> MakeCalls(const std::vector<Item>& items, const Frame& frame)
    {
        std::vector<Call> calls;
        calls.reserve(items.size() + icons.size());
        const auto arrow = StageFive::MinimapArrowTransform(map, frame.player, frame.rotation);
        for (const auto& item : items) {
            const auto& data = *item.source;
            auto model = item.model;
            if (arrows.count(data.at("id").get<std::string>())) {
                model = arrow * model;
            }
            const glm::vec3 center(model * glm::vec4((item.mesh->boundsMin + item.mesh->boundsMax) * 0.5f, 1));
            const auto& materials = data.at("materials");
            for (std::size_t slot = 0; slot < std::min(item.mesh->submeshes.size(), materials.size()); ++slot) {
                calls.push_back({item.mesh, &catalog.GetSurface(materials.at(slot)), model, center, slot, data.at("layer"),
                    data.at("castShadows"), data.at("receiveShadows"), item.tint, item.tileFlash});
            }
        }
        if (frame.survival) {
            return calls;
        }
        for (const auto& icon : icons) {
            auto model = icon.draw.model;
            if (arrows.count(icon.source.at("id").get<std::string>())) {
                model = arrow * model;
            }
            calls.push_back({icon.draw.mesh.get(), &icon.surface, model, glm::vec3(model[3]), 0,
                icon.source.at("layer"), false, false, std::nullopt});
        }
        return calls;
    }

    void SetCamera(const Camera& camera, const Target& target, const Frame& frame, bool depthOnly)
    {
        world.Use();
        world.Set("viewProjection", camera.projection * camera.view);
        world.Set("cameraView", camera.view);
        world.Set("invProjection", glm::inverse(camera.projection));
        world.Set("shadowCount", shadowCount);
        world.Set("shadowEnds", shadowEnds);
        world.Set("shadowSlopeBias", shadowSlopeBias);
        constexpr std::array<const char*, 4> projections{"lightViewProjection[0]", "lightViewProjection[1]",
            "lightViewProjection[2]", "lightViewProjection[3]"};
        for (int cascade = 0; cascade < shadowCount; ++cascade) {
            world.Set(projections[cascade], lightProjections[cascade]);
        }
        world.Set("shadowPass", depthOnly);
        world.Set("survival", frame.survival != nullptr);
        world.Set("cameraPosition", camera.position);
        world.Set("cameraForward", camera.forward);
        world.Set("orthographicCamera", camera.orthographic);
        world.Set("renderSize", glm::vec2(target.width, target.height));
        world.Set("sceneTime", frame.time);
        world.Set("lightDirection", lightDirection);
        world.Set("lightColor", lightColor);
        world.Set("ambientSky", ambientSky);
        world.Set("ambientGround", ambientGround);
        world.Set("hasAmbientProbe", hasAmbientProbe);
        world.Set("reflectionIntensity", settings.value("reflectionIntensity", 1.0f));
        if (hasAmbientProbe && !depthOnly) {
            constexpr std::array<const char*, 7> terms{"ambientProbe[0]", "ambientProbe[1]", "ambientProbe[2]",
                "ambientProbe[3]", "ambientProbe[4]", "ambientProbe[5]", "ambientProbe[6]"};
            for (std::size_t index = 0; index < terms.size(); ++index) {
                world.Set(terms[index], probe[index]);
            }
        }
        world.Set("hasSky", hasSky);
        world.Set("skyRotation", skyRotation);
        world.Set("skyMultiplier", skyMultiplier);
        world.Set("softShadows", settings.at("softShadows").get<bool>());
        world.Set("shadowStrength", settings.at("shadowStrength").get<float>());
        world.Set("shadowDistance", settings.at("shadowDistance").get<float>());
        world.Set("albedoMap", 0);
        world.Set("normalMap", 1);
        world.Set("metalMap", 2);
        world.Set("emissionMap", 3);
        world.Set("shadowMap", 4);
        world.Set("cameraDepth", 5);
        world.Set("skyMap", 6);
        world.Set("occlusionMap", 7);
        BindTexture(4, GL_TEXTURE_2D, depthOnly ? 0 : shadows.depth.handle);
        BindTexture(5, GL_TEXTURE_2D, depthOnly ? 0 : target.copiedDepth.handle);
        BindTexture(6, GL_TEXTURE_CUBE_MAP, hasSky ? skyTexture.handle : 0);
    }

    void DrawCall(const Call& call, const Frame& frame, bool depthOnly, bool mapPass = false)
    {
        const auto& surface = *call.surface;
        const bool reversed = UnitySpace::ReversesWinding(call.model);
        glFrontFace(reversed ? GL_CW : GL_CCW);
        if (surface.cull == 0) {
            glDisable(GL_CULL_FACE);
        } else {
            glEnable(GL_CULL_FACE);
            glCullFace(surface.cull == 1 ? GL_FRONT : GL_BACK);
        }
        if (surface.blend && !depthOnly) {
            glEnable(GL_BLEND);
            glBlendEquation(surface.blendEquation);
            glBlendFuncSeparate(surface.src, surface.dst, surface.srcAlpha, surface.dstAlpha);
        } else {
            glDisable(GL_BLEND);
        }
        glDepthMask(depthOnly || surface.depthWrite ? GL_TRUE : GL_FALSE);
        world.Set("model", call.model);
        if (frame.survival) {
            const auto lighting = frame.survival->Lighting(call.center, call.tileFlash,
                call.tint.value_or(glm::vec3(1)), surface.kind == 1);
            world.Set("survivalTint", lighting.tint);
            world.Set("survivalTile", lighting.tile);
            world.SetDiscs(lighting);
            world.Set("normalMatrix", glm::mat3(call.model));
        } else {
            world.Set("normalMatrix", glm::inverseTranspose(glm::mat3(call.model)));
        }
        world.Set("handedness", reversed ? -1.0f : 1.0f);
        const bool painted = frame.paint && call.tint && surface.kind != 1 && !depthOnly;
        const int paintKind = mapPass ? StageFive::paintMarkerKind : StageFive::paintJellyKind;
        world.Set("surfaceKind", painted ? paintKind : surface.kind);
        world.Set("displacement", surface.displacement);
        world.Set("swellSpeed", surface.swellSpeed);
        world.Set("hasAlbedo", surface.albedo != 0);
        world.Set("alphaClip", surface.clip);
        world.Set("cutoff", surface.cutoff);
        world.Set("uvScale", surface.uvScale);
        world.Set("uvOffset", surface.uvOffset);
        auto base = surface.base, second = surface.second, fresnel = surface.fresnel;
        if (call.tint && !frame.originalColors) {
            base = glm::vec4(painted && !mapPass ? *call.tint : Linear(*call.tint), 1);
            if (surface.kind == 1) {
                second = glm::vec4(Linear(glm::mix(*call.tint, glm::vec3(1), settings.value("playerLightness", 0.6f))), 1);
                fresnel = base;
            }
        }
        world.Set("baseColor", base);
        BindTexture(0, GL_TEXTURE_2D, surface.albedo);
        if (!depthOnly) {
            world.Set("secondColor", second);
            world.Set("fresnelColor", fresnel);
            world.Set("reflectColor", surface.reflect);
            world.Set("emissionColor", surface.lightEmission);
            world.Set("shallowColor", surface.shallow);
            world.Set("deepColor", surface.deep);
            world.Set("receiveShadows", call.receive && surface.receiveShadows);
            world.Set("transparentSurface", surface.blend);
            world.Set("metallic", surface.metallic);
            world.Set("smoothness", surface.smoothness);
            world.Set("normalStrength", surface.normalStrength);
            world.Set("specSmoothnessFromAlpha", surface.smoothnessFromAlpha);
            world.Set("fresnelPower", surface.fresnelPower);
            world.Set("reflectIntensity", surface.reflectIntensity);
            world.Set("reflectionSmoothness", surface.reflectionSmoothness);
            world.Set("reflectionScale", surface.reflectionScale);
            world.Set("textureBrightness", surface.textureBrightness);
            world.Set("colorBrightness", surface.colorBrightness);
            world.Set("waveSpeed", surface.waveSpeed);
            world.Set("liquidDepth", surface.liquidDepth);
            world.Set("edgeDistortion", surface.edgeDistortion);
            world.Set("noiseScale", surface.noiseScale);
            world.Set("liquidTiling", surface.liquidTiling);
            world.Set("liquidSpeed", surface.liquidSpeed);
            world.Set("occlusionStrength", surface.occlusionStrength);
            world.Set("hasNormal", surface.normal != 0);
            world.Set("hasMetal", surface.metal != 0);
            world.Set("hasEmission", surface.emission != 0);
            world.Set("hasOcclusion", surface.occlusion != 0);
            BindTexture(1, GL_TEXTURE_2D, surface.normal);
            BindTexture(2, GL_TEXTURE_2D, surface.metal);
            BindTexture(3, GL_TEXTURE_2D, surface.emission);
            BindTexture(7, GL_TEXTURE_2D, surface.occlusion);
        }
        call.mesh->Draw(call.slot);
    }

    void RenderShadows(const std::vector<Call>& calls, const Camera& camera, const Frame& frame)
    {
        const float distance = settings.at("shadowDistance");
        const glm::vec3 up = std::abs(lightDirection.y) > 0.95f ? glm::vec3(0, 0, 1) : glm::vec3(0, 1, 0);
        const auto inverseView = glm::inverse(camera.view);
        const auto inverseProjection = glm::inverse(camera.projection);
        const auto nearCorner = inverseProjection * glm::vec4(1, 1, -1, 1);
        const auto farCorner = inverseProjection * glm::vec4(1, 1, 1, 1);
        const float nearDistance = -nearCorner.z / nearCorner.w;
        const float farDistance = std::min(distance, -farCorner.z / farCorner.w);
        shadowEnds = glm::vec4(nearDistance) + splitRatios * (farDistance - nearDistance);
        const int tile = shadowCount > 1 ? shadows.width / 2 : shadows.width;
        shadows.Bind();
        glDepthMask(GL_TRUE);
        glEnable(GL_DEPTH_TEST);
        glDepthFunc(GL_LEQUAL);
        glEnable(GL_POLYGON_OFFSET_FILL);
        glPolygonOffset(1, 1);
        glClear(GL_DEPTH_BUFFER_BIT);
        for (int index = 0; index < shadowCount; ++index) {
            const float start = index == 0 ? nearDistance : shadowEnds[index - 1];
            const float end = shadowEnds[index];
            const glm::vec3 center = camera.position + camera.forward * ((start + end) * 0.5f);
            auto corners = glm::vec2(nearCorner) / nearCorner.w;
            if (!camera.orthographic) {
                corners *= end / nearDistance;
            }
            const float halfDepth = (end - start) * 0.5f;
            const float extent = std::ceil(glm::length(glm::vec3(corners, halfDepth)) * 16.0f) / 16.0f;
            const float texel = extent * 2.0f / tile;
            const auto lightSpace = glm::lookAt(glm::vec3(0), -lightDirection, up);
            auto snapped = lightSpace * glm::vec4(center, 1);
            snapped.x = std::round(snapped.x / texel) * texel;
            snapped.y = std::round(snapped.y / texel) * texel;
            const glm::vec3 target(glm::inverse(lightSpace) * snapped);
            const float zSpan = extent * 2.0f + distance;
            const glm::vec3 eye = target + lightDirection * (extent + distance);
            const auto view = glm::lookAt(eye, target, up);
            const auto projection = glm::ortho(-extent, extent, -extent, extent, 0.0f, zSpan);
            lightProjections[index] = projection * view;
            shadowSlopeBias[index] = texel / zSpan;
            glViewport(tile * (index % 2), tile * (index / 2), tile, tile);
            const Camera shadowCamera{view, projection, eye, -lightDirection, {}, camera.mask, 0, camera.fov, true};
            SetCamera(shadowCamera, shadows, frame, true);
            world.Set("casterDepthBias", settings.at("shadowBias").get<float>() * texel);
            world.Set("casterNormalBias", settings.at("shadowNormalBias").get<float>() * texel);
            for (const auto& call : calls) {
                if (call.cast && (camera.mask & (1 << call.layer)) != 0 &&
                    (!call.surface->blend || call.surface->clip || call.surface->needsDepth) &&
                    Visible(*call.mesh, lightProjections[index] * call.model, 0.1f)) {
                    DrawCall(call, frame, true);
                }
            }
        }
        glDisable(GL_POLYGON_OFFSET_FILL);
    }

    void RenderCamera(const Target& target, const Camera& camera, const std::vector<Call>& calls, const Frame& frame)
    {
        target.Bind();
        glDisable(GL_FRAMEBUFFER_SRGB);
        glDepthMask(GL_TRUE);
        glClearColor(camera.clear.r, camera.clear.g, camera.clear.b, camera.clear.a);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        const auto matrix = camera.projection * camera.view;
        if (frame.survival || (camera.clearFlags == 1 && hasSky)) {
            glDisable(GL_DEPTH_TEST);
            glDisable(GL_CULL_FACE);
            glDisable(GL_BLEND);
            sky.Use();
            sky.Set("survival", frame.survival != nullptr);
            if (frame.survival) {
                sky.Set("arena", glm::vec4(1.0f / camera.projection[0][0], 1.0f / camera.projection[1][1],
                    frame.survival->tiles.front().position.y, frame.survival->elapsedMs * 0.001f));
            }
            sky.Set("skyMap", 6);
            sky.Set("invView", glm::inverse(camera.view));
            sky.Set("multiplier", skyMultiplier);
            sky.Set("skyRotation", skyRotation);
            const float tangent = std::tan(glm::radians(camera.fov) * 0.5f);
            sky.Set("skyFov", glm::vec2(tangent * target.width / target.height, tangent));
            BindTexture(6, GL_TEXTURE_CUBE_MAP, skyTexture.handle);
            triangle.Draw();
        }
        std::vector<const Call*> visible;
        visible.reserve(calls.size());
        for (const auto& call : calls) {
            if ((camera.mask & (1 << call.layer)) != 0 &&
                Visible(*call.mesh, matrix * call.model, std::abs(call.surface->displacement))) {
                visible.push_back(&call);
            }
        }
        const auto distance = [&](const Call* call) {
            return camera.orthographic ? glm::dot(call->center - camera.position, camera.forward) :
                glm::dot(call->center - camera.position, call->center - camera.position);
        };
        const auto pass = [](const Surface& surface) { return surface.blend ? 2 : surface.needsDepth ? 1 : 0; };
        std::stable_sort(visible.begin(), visible.end(), [&](const Call* first, const Call* second) {
            const auto& a = *first->surface;
            const auto& b = *second->surface;
            if (pass(a) != pass(b)) {
                return pass(a) < pass(b);
            }
            if (a.queue != b.queue) {
                return a.queue < b.queue;
            }
            return a.blend ? distance(first) > distance(second) : distance(first) < distance(second);
        });
        glEnable(GL_DEPTH_TEST);
        glDepthFunc(GL_LEQUAL);
        SetCamera(camera, target, frame, false);
        bool depthCopied = false;
        for (const auto* call : visible) {
            if (call->surface->needsDepth && !depthCopied) {
                target.CopyDepth();
                depthCopied = true;
            }
            DrawCall(*call, frame, false, &target == &minimap);
        }
        glDepthMask(GL_TRUE);
    }

    GLuint RenderBloom()
    {
        const int count = std::clamp<int>(post.value("bloomIterations", 0), 0, static_cast<int>(pyramid.size()));
        if (count == 0 || post.value("bloomIntensity", 0.0f) == 0) {
            return 0;
        }
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_CULL_FACE);
        glDisable(GL_BLEND);
        bloom.Use();
        bloom.Set("sourceImage", 0);
        bloom.Set("distantImage", 1);
        bloom.Set("threshold", post.at("bloomThreshold").get<float>());
        bloom.Set("scatter", post.at("bloomScatter").get<float>());
        int width = main.width, height = main.height;
        GLuint input = main.color.handle;
        for (int level = 0; level < count; ++level) {
            auto& target = pyramid[level].down;
            target.Bind(std::max(width / 2, 1), std::max(height / 2, 1));
            bloom.Set("pixel", glm::vec2(1.0f / width, 1.0f / height));
            bloom.Set("mode", level == 0 ? 0 : 1);
            BindTexture(0, GL_TEXTURE_2D, input);
            triangle.Draw();
            input = target.color.handle;
            width = target.width;
            height = target.height;
        }
        for (int level = count - 2; level >= 0; --level) {
            const auto& source = pyramid[level].down;
            auto& target = pyramid[level].up;
            target.Bind(source.width, source.height);
            bloom.Set("pixel", glm::vec2(1.0f / source.width, 1.0f / source.height));
            bloom.Set("mode", 2);
            BindTexture(0, GL_TEXTURE_2D, source.color.handle);
            BindTexture(1, GL_TEXTURE_2D, input);
            triangle.Draw();
            input = target.color.handle;
        }
        return input;
    }

    void Composite(const Target& source, int width, int height, bool showMap, bool previewLens, bool applyPost,
        GLuint glow, bool fitMinimapToUi = false)
    {
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        glViewport(0, 0, width, height);
        glEnable(GL_FRAMEBUFFER_SRGB);
        glDisable(GL_DEPTH_TEST);
        glDisable(GL_CULL_FACE);
        glDisable(GL_BLEND);
        compose.Use();
        compose.Set("mainPass", 0);
        compose.Set("minimap", 1);
        BindTexture(0, GL_TEXTURE_2D, source.color.handle);
        BindTexture(1, GL_TEXTURE_2D, minimap.color.handle);
        const auto& lens = settings.at("lens");
        const float intensity = previewLens ? -45.0f : lens.at("intensity").get<float>() * 100.0f;
        const bool lensEnabled = applyPost && (previewLens || lens.at("enabled").get<bool>()) && std::abs(intensity) > 0;
        compose.Set("lensEnabled", lensEnabled);
        if (lensEnabled) {
            const float theta = glm::radians(std::min(160.0f, 1.6f * std::max(std::abs(intensity), 1.0f)));
            const auto axis = glm::max(Vec2(lens.at("axis")), glm::vec2(0.0001f));
            const auto center = Vec2(lens.at("center")) * 2.0f - 1.0f;
            compose.Set("lensOne", glm::vec4(center.x, center.y, axis.x, axis.y));
            compose.Set("lensTwo", glm::vec4(intensity >= 0 ? theta : 1.0f / theta, 2.0f * std::tan(theta * 0.5f),
                1.0f / std::max(0.001f, lens.at("scale").get<float>()), intensity));
        }
        compose.Set("neutralTone", applyPost && post.value("tonemapping", "") == "Neutral");
        compose.Set("bloomIntensity", glow != 0 ? post.at("bloomIntensity").get<float>() : 0.0f);
        compose.Set("bloomImage", 3);
        BindTexture(3, GL_TEXTURE_2D, glow);
        const float vignette = applyPost ? post.value("vignetteIntensity", 0.0f) : 0;
        compose.Set("hasVignette", vignette > 0);
        if (vignette > 0) {
            const auto center = Vec2(post.at("vignetteCenter"));
            const float roundness = post.at("vignetteRounded") ? static_cast<float>(width) / height : 1.0f;
            compose.Set("vignetteParams", glm::vec4(center.x, center.y, vignette * 3.0f,
                post.at("vignetteSmoothness").get<float>() * 5.0f));
            compose.Set("vignetteColor", glm::vec4(glm::vec3(LinearColor(Color(post.at("vignetteColor")))), roundness));
        }
        compose.Set("showMap", showMap);
        if (showMap) {
            const glm::vec2 size(width, height);
            const CanvasViewport full{{}, size};
            const auto canvas = fitMinimapToUi ? CanvasViewport::Fit(full) : full;
            const auto [center, dimensions, dpi] = StageFive::MinimapPlacement::Make(map, canvas.origin, canvas.size);
            const float angle = glm::radians(map.value("uiRotation", 0.0f));
            const auto content = map.contains("contentDimensions") ? Vec2(map.at("contentDimensions")) * dpi : dimensions;
            const auto contentCenter = map.contains("contentCenter") ? Vec2(map.at("contentCenter")) * dpi : glm::vec2(0);
            const auto& uv = map.at("uvRect");
            compose.Set("screenSize", size);
            compose.Set("mapRotation", glm::vec2(std::cos(angle), std::sin(angle)));
            compose.Set("mapPixels", glm::vec4(center.x, center.y, dimensions.x, dimensions.y));
            compose.Set("mapContent", glm::vec4(contentCenter.x, contentCenter.y, content.x, content.y));
            compose.Set("mapUv", glm::vec4(Vec2(uv), uv.at("width").get<float>(), uv.at("height").get<float>()));
            compose.Set("useMask", map.at("useMask").get<bool>());
            compose.Set("minimapMask", 2);
            compose.Set("hasMaskTexture", maskTexture != 0);
            if (maskTexture) {
                const auto& value = map.at("maskUv");
                compose.Set("maskUv", glm::vec4(Vec3(value), value.at("w").get<float>()));
                BindTexture(2, GL_TEXTURE_2D, maskTexture);
            }
        }
        triangle.Draw();
    }

    const Json& settings;
    const Json& map;
    const Json post;
    Catalog catalog;
    IWICImagingFactory* images;
    Program world, sky, bloom, compose;
    Target main, minimap, shadows;
    std::array<BloomLevel, 6> pyramid;
    ScreenTriangle triangle;
    Texture skyTexture;
    glm::vec3 lightDirection, lightColor, ambientSky, ambientGround, skyMultiplier{1};
    glm::mat3 skyRotation{1};
    std::array<glm::mat4, 4> lightProjections{};
    std::array<glm::vec4, 7> probe{};
    glm::vec4 splitRatios{1}, shadowEnds{0}, shadowSlopeBias{0};
    int shadowCount = 1;
    GLuint maskTexture = 0;
    bool hasSky = false, hasAmbientProbe = false;
    std::optional<glm::vec3> mapPosition;
    std::unordered_set<std::string> arrows;
    std::vector<Sprite> icons;
};

Passes::Passes(const fs::path& root, const Json& visual, IWICImagingFactory* images)
    : state(std::make_unique<State>(root, visual, images))
{
}

Passes::~Passes() = default;

void Passes::Render(const std::vector<Item>& items, const Frame& frame, int width, int height)
{
    state->Render(items, frame, width, height);
}

void Passes::CaptureMinimap(const fs::path& path)
{
    state->CaptureMinimap(path);
}

void Passes::AdvanceMinimap(glm::vec3 player, float seconds)
{
    state->AdvanceMinimap(player, seconds);
}

void Passes::ResetCamera()
{
    state->ResetCamera();
}
}
