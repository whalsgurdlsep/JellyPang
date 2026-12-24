#include "SdlGpuWorldRenderer.h"

#include "AndroidProfiler.h"
#include "AndroidContentSource.h"
#include "MinimapPlacement.h"
#include "PlayerVisualMotion.h"
#include "WorldView.h"
#include "UnitySpace.h"

#include <glm/ext/matrix_clip_space.hpp>
#include <glm/gtc/packing.hpp>
#include <vulkan/vulkan.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstring>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <vector>

namespace {
using namespace StageAsset;

class ProfileRenderPass {
public:
    ProfileRenderPass(ProfilePhase phase, SDL_GPUCommandBuffer* buffer, const char* name)
        : scope(phase)
    {
#if JELLYGAME_PROFILE_DETAILS
        commands = activeProfile ? buffer : nullptr;
        if (commands) {
            SDL_PushGPUDebugGroup(commands, name);
        }
#endif
    }

    ~ProfileRenderPass()
    {
#if JELLYGAME_PROFILE_DETAILS
        if (commands) {
            SDL_PopGPUDebugGroup(commands);
        }
#endif
    }

private:
    ProfileScope scope;
#if JELLYGAME_PROFILE_DETAILS
    SDL_GPUCommandBuffer* commands = nullptr;
#endif
};

constexpr auto textureFormat = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
constexpr auto sceneFormat = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
constexpr auto packedWorldFormat = SDL_GPU_TEXTUREFORMAT_R11G11B10_UFLOAT;
constexpr auto sceneUsage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER;
constexpr auto depthFormat = SDL_GPU_TEXTUREFORMAT_D16_UNORM;
constexpr glm::vec4 fullRect(0, 0, 1, 1);

bool SupportsPackedWorldFormat(SDL_GPUDevice* device, const char* deviceName)
{
    if (!SDL_GPUTextureSupportsFormat(device, packedWorldFormat, SDL_GPU_TEXTURETYPE_2D, sceneUsage)) {
        return false;
    }

    // SDL's color-target check does not test blending. SDL owns its Vulkan instance,
    // so query the physical devices matching its reported device name separately.
    VkInstanceCreateInfo createInfo{};
    createInfo.sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO;
    VkInstance handle = VK_NULL_HANDLE;
    if (vkCreateInstance(&createInfo, nullptr, &handle) != VK_SUCCESS) {
        return false;
    }
    const auto destroy = [](VkInstance instance) { vkDestroyInstance(instance, nullptr); };
    const std::unique_ptr<std::remove_pointer_t<VkInstance>, decltype(destroy)> instance(handle, destroy);
    std::uint32_t count = 0;
    if (vkEnumeratePhysicalDevices(instance.get(), &count, nullptr) != VK_SUCCESS || count == 0) {
        return false;
    }
    std::vector<VkPhysicalDevice> physicalDevices(count);
    if (vkEnumeratePhysicalDevices(instance.get(), &count, physicalDevices.data()) != VK_SUCCESS) {
        return false;
    }
    constexpr VkFormatFeatureFlags required = VK_FORMAT_FEATURE_SAMPLED_IMAGE_BIT |
        VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT | VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BIT |
        VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BLEND_BIT;
    bool found = false;
    for (std::uint32_t index = 0; index < count; ++index) {
        const auto physicalDevice = physicalDevices[index];
        VkPhysicalDeviceProperties properties{};
        vkGetPhysicalDeviceProperties(physicalDevice, &properties);
        if (std::strcmp(properties.deviceName, deviceName) != 0) {
            continue;
        }
        VkFormatProperties formatProperties{};
        vkGetPhysicalDeviceFormatProperties(physicalDevice, VK_FORMAT_B10G11R11_UFLOAT_PACK32, &formatProperties);
        if ((formatProperties.optimalTilingFeatures & required) != required) {
            return false;
        }
        found = true;
    }
    return found;
}

void Require(bool condition, const char* operation)
{
    if (!condition) {
        throw std::runtime_error(std::string(operation) + ": " + SDL_GetError());
    }
}

glm::vec3 Linear(glm::vec3 value)
{
    const auto low = value / 12.92f;
    const auto high = glm::pow((value + 0.055f) / 1.055f, glm::vec3(2.4f));
    return glm::mix(low, high, glm::greaterThan(value, glm::vec3(0.04045f)));
}

glm::vec4 LinearColor(glm::vec4 value)
{
    return {Linear(glm::vec3(value)), value.a};
}

glm::vec4 XYZW(const Json& value)
{
    return {Vec3(value), value.at("w").get<float>()};
}

glm::mat4 Project(bool orthographic, float size, float aspect, float nearPlane, float farPlane, float fov)
{
    return orthographic ? glm::orthoRH_ZO(-size * aspect, size * aspect, -size, size, nearPlane, farPlane) :
        glm::perspectiveRH_ZO(glm::radians(fov), aspect, nearPlane, farPlane);
}

SDL_FColor ClearColor(glm::vec4 color)
{
    return {color.r, color.g, color.b, color.a};
}

SDL_GPUSamplerAddressMode AddressMode(const std::string& value)
{
    if (value == "Repeat") {
        return SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
    }
    if (value == "Mirror" || value == "MirrorOnce") {
        return SDL_GPU_SAMPLERADDRESSMODE_MIRRORED_REPEAT;
    }
    return SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
}

SDL_GPUShader* MakeShader(SDL_GPUDevice* device, const char* path, SDL_GPUShaderStage stage, Uint32 samplers,
    Uint32 uniforms)
{
    const ProfileScope profile(ProfilePhase::CreateShader);
    const auto bytes = LoadProbeFile(path);
    SDL_GPUShaderCreateInfo info{};
    info.code_size = bytes.size();
    info.code = bytes.data();
    info.entrypoint = "main";
    info.format = SDL_GPU_SHADERFORMAT_SPIRV;
    info.stage = stage;
    info.num_samplers = samplers;
    info.num_uniform_buffers = uniforms;
    auto* shader = SDL_CreateGPUShader(device, &info);
    Require(shader != nullptr, path);
    return shader;
}

SDL_GPUGraphicsPipeline* MakePipeline(SDL_GPUDevice* device, SDL_GPUShader* vertex, SDL_GPUShader* fragment,
    SDL_GPUTextureFormat colorFormat, bool mesh, bool depth, bool depthWrite, bool blend,
    SDL_GPUCullMode cull = SDL_GPU_CULLMODE_NONE, SDL_GPUFrontFace front = SDL_GPU_FRONTFACE_COUNTER_CLOCKWISE)
{
    const ProfileScope profile(ProfilePhase::CreatePipeline);
    const SDL_GPUVertexBufferDescription buffer{0, sizeof(Vertex), SDL_GPU_VERTEXINPUTRATE_VERTEX, 0};
    const SDL_GPUVertexAttribute attributes[]{
        {0, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT3, offsetof(Vertex, position)},
        {1, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2, offsetof(Vertex, uv)},
        {2, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT3, offsetof(Vertex, normal)},
        {3, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4, offsetof(Vertex, tangent)}
    };
    SDL_GPUColorTargetDescription target{};
    target.format = colorFormat;
    auto& blending = target.blend_state;
    blending.enable_blend = blend;
    blending.src_color_blendfactor = SDL_GPU_BLENDFACTOR_SRC_ALPHA;
    blending.dst_color_blendfactor = SDL_GPU_BLENDFACTOR_ONE_MINUS_SRC_ALPHA;
    blending.color_blend_op = SDL_GPU_BLENDOP_ADD;
    blending.src_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ONE;
    blending.dst_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ONE_MINUS_SRC_ALPHA;
    blending.alpha_blend_op = SDL_GPU_BLENDOP_ADD;
    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vertex;
    info.fragment_shader = fragment;
    if (mesh) {
        info.vertex_input_state = {&buffer, 1, attributes, 4};
    }
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = cull;
    info.rasterizer_state.front_face = front;
    info.rasterizer_state.enable_depth_clip = true;
    info.depth_stencil_state.compare_op = SDL_GPU_COMPAREOP_LESS_OR_EQUAL;
    info.depth_stencil_state.enable_depth_test = mesh && depth;
    info.depth_stencil_state.enable_depth_write = depthWrite;
    info.target_info.color_target_descriptions = colorFormat != SDL_GPU_TEXTUREFORMAT_INVALID ? &target : nullptr;
    info.target_info.num_color_targets = colorFormat != SDL_GPU_TEXTUREFORMAT_INVALID ? 1 : 0;
    info.target_info.has_depth_stencil_target = depth;
    info.target_info.depth_stencil_format = depth ? depthFormat : SDL_GPU_TEXTUREFORMAT_INVALID;
    auto* pipeline = SDL_CreateGPUGraphicsPipeline(device, &info);
    Require(pipeline != nullptr, "Create graphics pipeline");
    return pipeline;
}

SDL_GPUTexture* MakeTexture(SDL_GPUDevice* device, SDL_GPUTextureFormat format, SDL_GPUTextureUsageFlags usage,
    Uint32 width, Uint32 height, bool cube = false)
{
    SDL_GPUTextureCreateInfo info{};
    info.type = cube ? SDL_GPU_TEXTURETYPE_CUBE : SDL_GPU_TEXTURETYPE_2D;
    info.format = format;
    info.usage = usage;
    info.width = width;
    info.height = height;
    info.layer_count_or_depth = cube ? 6 : 1;
    info.num_levels = 1;
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    auto* texture = SDL_CreateGPUTexture(device, &info);
    Require(texture != nullptr, "Create GPU texture");
    return texture;
}

void WriteUploadBuffer(SDL_GPUDevice* device, SDL_GPUTransferBuffer* transfer, const void* bytes,
    Uint32 size, bool cycle)
{
    auto* mapped = [&] {
        const CpuWorkScope map("cpu_upload_map", cycle);
        return SDL_MapGPUTransferBuffer(device, transfer, cycle);
    }();
    Require(mapped != nullptr, "Map upload transfer buffer");
    {
        const CpuWorkScope copy("cpu_upload_copy", cycle);
        std::memcpy(mapped, bytes, size);
    }
    {
        const CpuWorkScope unmap("cpu_upload_unmap", cycle);
        SDL_UnmapGPUTransferBuffer(device, transfer);
    }
}

class UploadBatch {
public:
    explicit UploadBatch(SDL_GPUDevice* device) : device(device) {}
    ~UploadBatch()
    {
        if (commands) {
            SDL_CancelGPUCommandBuffer(commands);
        }
        for (auto* buffer : transfers) {
            SDL_ReleaseGPUTransferBuffer(device, buffer);
        }
    }

    void Buffer(SDL_GPUBuffer* buffer, const void* bytes, Uint32 size)
    {
        AddCpuWorkCount(CpuWorkCounter::OtherUploadBytes, size);
        const SDL_GPUTransferBufferLocation data{Transfer(bytes, size), 0};
        const SDL_GPUBufferRegion region{buffer, 0, size};
        auto* pass = SDL_BeginGPUCopyPass(commands);
        SDL_UploadToGPUBuffer(pass, &data, &region, false);
        SDL_EndGPUCopyPass(pass);
    }

    void Texture(SDL_GPUTexture* texture, const void* bytes, Uint32 rowBytes, Uint32 width, Uint32 height,
        Uint32 layers = 1)
    {
        const Uint32 layerBytes = rowBytes * height;
        AddCpuWorkCount(CpuWorkCounter::OtherUploadBytes, layerBytes * layers);
        auto* staging = Transfer(bytes, layerBytes * layers);
        auto* pass = SDL_BeginGPUCopyPass(commands);
        for (Uint32 layer = 0; layer < layers; ++layer) {
            const SDL_GPUTextureTransferInfo data{staging, layer * layerBytes, width, height};
            const SDL_GPUTextureRegion region{texture, 0, layer, 0, 0, 0, width, height, 1};
            SDL_UploadToGPUTexture(pass, &data, &region, false);
        }
        SDL_EndGPUCopyPass(pass);
    }

    void Submit()
    {
        if (auto* buffer = std::exchange(commands, nullptr)) {
            const ProfileScope profile(ProfilePhase::UploadSubmit);
            const CpuWorkScope submit("cpu_static_upload_submit");
            Require(SDL_SubmitGPUCommandBuffer(buffer), "Submit renderer uploads");
        }
    }

private:
    SDL_GPUTransferBuffer* Transfer(const void* bytes, Uint32 size)
    {
        const ProfileScope profile(ProfilePhase::UploadPrepare);
        if (!commands) {
            commands = SDL_AcquireGPUCommandBuffer(device);
            Require(commands != nullptr, "Acquire upload commands");
        }
        const SDL_GPUTransferBufferCreateInfo info{SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD, size, 0};
        auto* transfer = SDL_CreateGPUTransferBuffer(device, &info);
        Require(transfer != nullptr, "Create upload transfer buffer");
        transfers.push_back(transfer);
        WriteUploadBuffer(device, transfer, bytes, size, false);
        return transfer;
    }

    SDL_GPUDevice* device;
    SDL_GPUCommandBuffer* commands = nullptr;
    std::vector<SDL_GPUTransferBuffer*> transfers;
};

struct Mesh {
    SDL_GPUBuffer* vertices = nullptr;
    SDL_GPUBuffer* indices = nullptr;
    std::vector<Submesh> submeshes;
    glm::vec3 minimum{}, maximum{};
};

struct MaterialData {
    glm::vec4 base{1}, second{1}, fresnel{1}, reflectionColor{1}, emission{0};
    glm::vec4 uv{1, 1, 0, 0};
    glm::vec4 shader{0, -1, 0, 1};
    glm::vec4 reflection{1, 0, 0, 1};
    glm::vec4 brightness{0};
    glm::vec4 surface{0, 0.5f, 0, 1};
};

struct Material {
    MaterialData data;
    SDL_GPUTexture* albedo = nullptr;
    SDL_GPUTexture* normal = nullptr;
    SDL_GPUSampler* sampler = nullptr;
    int queue = 2000;
    int cull = 2;
    bool depthWrite = true;
};

struct Draw {
    Mesh* mesh = nullptr;
    std::vector<const Material*> materials;
    glm::mat4 model{1};
    std::string id, bodyId;
    const Json* motion = nullptr;
    glm::vec3 start{};
    int layer = 0;
    bool cast = false, receive = false, scale = false;
};

struct Instance {
    const Draw* draw;
    const Mesh* mesh;
    glm::mat4 model;
    bool player = false;
    std::optional<glm::vec3> tint;
    float tileFlash = -1;
};

struct Camera {
    glm::mat4 view, projection;
    glm::vec3 position, forward;
    glm::vec4 clear;
    int mask;
    float fov;
    bool orthographic, sky;
    const StageFive::WorldView* survival = nullptr;
};

struct CameraData {
    glm::mat4 lightProjection{1}, skyRotation{1};
    glm::vec4 position{}, forward{}, lightDirection{}, lightColor{}, ambientSky{}, ambientGround{}, skyMultiplier{1};
    std::array<glm::vec4, 7> ambientProbe{};
};

struct OutputPipelines {
    SDL_GPUGraphicsPipeline* composite = nullptr;
    SDL_GPUGraphicsPipeline* sprite = nullptr;
};

struct ScenePipelines {
    SDL_GPUGraphicsPipeline* sky = nullptr;
    SDL_GPUGraphicsPipeline* mesh[4][3][2]{};
};

struct Target {
    SDL_GPUTexture* color = nullptr;
    SDL_GPUTexture* depth = nullptr;
    Uint32 width = 0, height = 0;
};

bool Visible(const Mesh& mesh, const glm::mat4& projection, float padding = 0)
{
    const glm::vec3 lower = mesh.minimum - padding;
    const glm::vec3 upper = mesh.maximum + padding;
    unsigned outside = 63;
    for (int corner = 0; corner < 8; ++corner) {
        const auto clip = projection * glm::vec4(corner & 1 ? upper.x : lower.x,
            corner & 2 ? upper.y : lower.y, corner & 4 ? upper.z : lower.z, 1);
        const unsigned mask = static_cast<unsigned>(clip.x < -clip.w) |
            (static_cast<unsigned>(clip.x > clip.w) << 1) |
            (static_cast<unsigned>(clip.y < -clip.w) << 2) |
            (static_cast<unsigned>(clip.y > clip.w) << 3) |
            (static_cast<unsigned>(clip.z < 0) << 4) |
            (static_cast<unsigned>(clip.z > clip.w) << 5);
        outside &= mask;
    }
    return outside == 0;
}

using StageTwo::MoveMode;


}

class SdlGpuWorldRenderer::State {
public:
    ~State()
    {
        if (!device) {
            return;
        }
        SDL_WaitForGPUIdle(device);
        for (auto* pipeline : pipelines) {
            SDL_ReleaseGPUGraphicsPipeline(device, pipeline);
        }
        for (const auto& [key, sampler] : samplers) {
            SDL_ReleaseGPUSampler(device, sampler);
        }
        for (auto* buffer : buffers) {
            SDL_ReleaseGPUBuffer(device, buffer);
        }
        if (playerTransfer) {
            SDL_ReleaseGPUTransferBuffer(device, playerTransfer);
        }
        for (const auto& [key, texture] : textures) {
            SDL_ReleaseGPUTexture(device, texture);
        }
        for (auto* texture : {white, cube, shadow, bloomTexture, captureTexture}) {
            if (texture) {
                SDL_ReleaseGPUTexture(device, texture);
            }
        }
        ReleaseTarget(mainTarget);
        ReleaseTarget(mapTarget);
        ReleasePresentationSurface();
        SDL_DestroyGPUDevice(device);
    }

    void Initialize(SDL_Window* targetWindow, const ContentSource& exportedContent, const Json& play)
    {
        scene = &play;
        visual = &play.at("visual");
        map = &visual->at("minimap");
        content = exportedContent;
        {
            const ProfileScope profile(ProfilePhase::GraphicsDevice);
#if JELLYGAME_S8_VULKAN_TRIAL
            const auto properties = SDL_CreateProperties();
            Require(properties != 0, "Create Vulkan device properties");
            // The S8 Mali-G71 driver lacks these features. The renderer clips depth
            // and uses ordinary samplers and shaders without clip distances.
            const bool configured =
                SDL_SetStringProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_NAME_STRING, "vulkan") &&
                SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_SHADERS_SPIRV_BOOLEAN, true) &&
                SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_DEBUGMODE_BOOLEAN, false) &&
                SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_FEATURE_DEPTH_CLAMPING_BOOLEAN, false) &&
                SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_FEATURE_CLIP_DISTANCE_BOOLEAN, false) &&
                SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_FEATURE_ANISOTROPY_BOOLEAN, false);
            if (configured) {
                device = SDL_CreateGPUDeviceWithProperties(properties);
            }
            SDL_DestroyProperties(properties);
            Require(configured, "Set Vulkan 1.0 trial properties");
            SDL_Log("STAGE10 Vulkan 1.0 trial depthClamp=0 clipDistance=0 anisotropy=0");
#else
            device = SDL_CreateGPUDevice(SDL_GPU_SHADERFORMAT_SPIRV, false, "vulkan");
#endif
            Require(device != nullptr, "Vulkan device");
            window = targetWindow;
            ClaimPresentationSurface();
            outputFormat = SDL_GetGPUSwapchainTextureFormat(device, window);
        }
        output = CreateOutput(outputFormat);

        const auto properties = SDL_GetGPUDeviceProperties(device);
        const auto* deviceName = SDL_GetStringProperty(properties, SDL_PROP_GPU_DEVICE_NAME_STRING, "unknown");
        SDL_Log("STAGE10 graphics driver=%s device=%s", SDL_GetGPUDeviceDriver(device), deviceName);
        worldFormat = SupportsPackedWorldFormat(device, deviceName) ? packedWorldFormat : sceneFormat;
        clampSampler = Sampler("", "", "");
        UploadBatch upload(device);
        white = MakeTexture(device, textureFormat, SDL_GPU_TEXTUREUSAGE_SAMPLER, 1, 1);
        constexpr std::array<Uint8, 4> whitePixel{255, 255, 255, 255};
        upload.Texture(white, whitePixel.data(), 4, 1, 1);
        upload.Submit();
    }

    void PrepareWorld()
    {
        if (worldReady) {
            return;
        }
        const auto& play = *scene;
        const auto& post = visual->at("post");
        bloomSettings = {post.value("bloomThreshold", 0.f), post.value("bloomIntensity", 0.f),
            post.value("bloomScatter", 0.f), 0.f};
        const auto release = [this](SDL_GPUShader* shader) { SDL_ReleaseGPUShader(device, shader); };
        const std::unique_ptr<SDL_GPUShader, decltype(release)> vertex(
            MakeShader(device, "shaders/mesh.vert.spv", SDL_GPU_SHADERSTAGE_VERTEX, 0, 1), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> fragment(
            MakeShader(device, "shaders/texture.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 4, 2), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> shadowFragment(
            MakeShader(device, "shaders/shadow.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 1, 1), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> screenVertex(
            MakeShader(device, "shaders/screen.vert.spv", SDL_GPU_SHADERSTAGE_VERTEX, 0, 1), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> skyFragment(
            MakeShader(device, "shaders/sky.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 1, 1), release);
        const auto makeScenePipelines = [&](ScenePipelines& pipelines, SDL_GPUTextureFormat format) {
            for (int style = 0; style < 4; ++style) {
                for (int cull = 0; cull < 3; ++cull) {
                    for (int mirrored = 0; mirrored < 2; ++mirrored) {
                        const auto front = mirrored ? SDL_GPU_FRONTFACE_CLOCKWISE : SDL_GPU_FRONTFACE_COUNTER_CLOCKWISE;
                        const auto cullMode = cull == 0 ? SDL_GPU_CULLMODE_NONE :
                            cull == 1 ? SDL_GPU_CULLMODE_FRONT : SDL_GPU_CULLMODE_BACK;
                        pipelines.mesh[style][cull][mirrored] = TrackPipeline(MakePipeline(device, vertex.get(),
                            fragment.get(), format, true, true, (style & 1) != 0, (style & 2) != 0, cullMode, front));
                    }
                }
            }
            pipelines.sky = TrackPipeline(MakePipeline(device, screenVertex.get(), skyFragment.get(), format,
                false, true, false, false));
        };
        makeScenePipelines(mainPipelines, worldFormat);
        makeScenePipelines(mapPipelines, textureFormat);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> survivalVertex(
            MakeShader(device, "shaders/survival.vert.spv", SDL_GPU_SHADERSTAGE_VERTEX, 0, 1), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> survivalFragment(
            MakeShader(device, "shaders/survival.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 1, 2), release);
        for (int mirrored = 0; mirrored < 2; ++mirrored) {
            const auto front = mirrored ? SDL_GPU_FRONTFACE_CLOCKWISE : SDL_GPU_FRONTFACE_COUNTER_CLOCKWISE;
            survivalPipelines[mirrored] = TrackPipeline(MakePipeline(device, survivalVertex.get(), survivalFragment.get(),
                worldFormat, true, true, true, false, SDL_GPU_CULLMODE_BACK, front));
        }
        if (bloomSettings.y > 0.0f) {
            const std::unique_ptr<SDL_GPUShader, decltype(release)> bloomFragment(
                MakeShader(device, "shaders/bloom.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 1, 1), release);
            bloomPipeline = TrackPipeline(MakePipeline(device, screenVertex.get(), bloomFragment.get(),
                worldFormat, false, false, false, false));
        }
        shadowPipeline = TrackPipeline(MakePipeline(device, vertex.get(), shadowFragment.get(),
            SDL_GPU_TEXTUREFORMAT_INVALID, true, true, true, false));
        shadowSampler = Sampler("Point", "", "");
        ResizeTarget(mapTarget, textureFormat, map->at("width"), map->at("height"));
        SDL_Log("STAGE10 minimap target=%ux%u format=RGBA8_UNORM hz=20",
            mapTarget.width, mapTarget.height);

        UploadBatch upload(device);
        LoadSky(upload);

        const auto catalog = content->ReadJson("map-assets.json");
        for (const auto& asset : catalog.at("assets")) {
            assets.emplace(asset.at("id"), asset);
        }
        const auto& playerSource = play.at("player");
        player = LoadDraw(playerSource, upload);
        auto rest = ReadMesh(playerSource.at("meshFile").get<std::string>(), "player");
        playerMesh = MakeMesh(rest, upload);
        playerVertexBytes = static_cast<Uint32>(rest.vertices.size() * sizeof(Vertex));
        const SDL_GPUTransferBufferCreateInfo transferInfo{SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD, playerVertexBytes, 0};
        playerTransfer = SDL_CreateGPUTransferBuffer(device, &transferInfo);
        Require(playerTransfer != nullptr, "Create player upload transfer buffer");
        playerVisual.emplace(*content, playerSource, *visual);
        childModel = glm::inverse(UnitySpace::MakeTransform(UnitySpace::ConvertVector(Vec3(play.at("spawn"))),
            UnitySpace::ConvertRotation(Rotation(play.at("playerRotation"))),
            glm::vec3(play.at("playerScale").get<float>()))) * player.model;
        gravity = UnitySpace::ConvertVector(Vec3(play.at("gravity")));
        terrain.reserve(play.at("world").size());
        for (const auto& entry : play.at("world")) {
            auto item = LoadDraw(entry.at("draw"), upload);
            item.scale = entry.value("scale", false);
            item.bodyId = entry.value("bodyId", "");
            terrain.push_back(std::move(item));
        }
        for (const auto& entry : play.at("jellies")) {
            jellies.push_back(LoadJelly(entry, upload));
        }
        for (const auto& entry : play.at("map").at("templates")) {
            spawned.push_back(LoadJelly(entry, upload));
        }
        for (const auto& entry : play.at("map").at("pudding")) {
            pudding.emplace(entry.at("rendererId"), &entry.at("motion"));
        }
        for (const auto& entry : map->at("arrowIds")) {
            arrowIds.push_back(entry.get<std::string>());
        }
        for (const auto& icon : map->at("icons")) {
            LoadIcon(icon, upload);
        }
        maskTexture = Texture(map->value("maskTexture", ""), false, upload);
        upload.Submit();
        worldReady = true;
        SDL_Log("STAGE10 renderer loaded renderers=%zu meshes=%zu materials=%zu textures=%zu jellies=%zu templates=%zu",
            terrain.size(), meshes.size() + 1, materials.size(), textures.size(), jellies.size(), spawned.size());
    }

    glm::mat4 ViewProjection(const StageFive::WorldView& game, float aspect) const
    {
        const auto camera = MainCamera(game, aspect);
        return camera.projection * camera.view;
    }

    void ReleasePresentationSurface()
    {
        if (windowClaimed) {
            SDL_ReleaseWindowFromGPUDevice(device, window);
            windowClaimed = false;
        }
    }

    bool Render(const StageFive::WorldView* game, const std::vector<StageTen::Sprite>& sprites,
        const StageTen::ScreenLayout& layout, bool showMinimap, float frameSeconds,
        double* swapWaitMs, int worldScalePercent)
    {
        if (!windowClaimed) {
            ClaimPresentationSurface();
            Require(SDL_GetGPUSwapchainTextureFormat(device, window) == outputFormat, "Restored swapchain format");
            SDL_Log("STAGE10 presentation surface restored");
        }
        const bool survival = game && !game->tiles.empty();
        showMinimap = showMinimap && !survival;
        UploadBatch upload(device);
        bool pendingPlayerUpload = false;
        std::vector<Instance> instances;
        std::vector<SDL_GPUTexture*> spriteTextures;
        {
            const ProfileScope profile(ProfilePhase::RenderPrepare);
            if (game) {
                PrepareWorld();
                instances = MakeInstances(*game, frameSeconds, upload, pendingPlayerUpload);
                if (!survival) {
                    ResizeShadow(worldScalePercent);
                }
            }
            spriteTextures.reserve(sprites.size());
            for (const auto& sprite : sprites) {
                spriteTextures.push_back(Texture(sprite.file, false, upload));
            }
            upload.Submit();
        }

        auto* commands = SDL_AcquireGPUCommandBuffer(device);
        Require(commands != nullptr, "Acquire render commands");
        if (pendingPlayerUpload) {
            const CpuWorkScope cpuWork("cpu_dynamic_upload_buffer");
            const CpuWorkScope encode("cpu_upload_encode");
            // Record the copy before the shadow and world passes bind this vertex buffer.
            auto* copy = SDL_BeginGPUCopyPass(commands);
            if (!copy) {
                SDL_CancelGPUCommandBuffer(commands);
                Require(false, "Begin player upload copy pass");
            }
            const SDL_GPUTransferBufferLocation source{playerTransfer, 0};
            const SDL_GPUBufferRegion destination{playerMesh.vertices, 0, playerVertexBytes};
            SDL_UploadToGPUBuffer(copy, &source, &destination, true);
            SDL_EndGPUCopyPass(copy);
        }
        SDL_GPUTexture* swapchain = nullptr;
        Uint32 width = 0, height = 0;
        const double waitStart = swapWaitMs ? ProfileNow() : 0;
        if (!SDL_WaitAndAcquireGPUSwapchainTexture(commands, window, &swapchain, &width, &height)) {
            SDL_CancelGPUCommandBuffer(commands);
            Require(false, "Acquire swapchain image");
        }
        if (swapWaitMs) {
            *swapWaitMs = (ProfileNow() - waitStart) * 1000;
        }
        if (!swapchain) {
            Require(SDL_SubmitGPUCommandBuffer(commands), "Submit empty frame");
            return false;
        }

        const glm::vec2 outputSize(width, height);
        const auto pixelScale = outputSize / layout.surfaceSize;
        const auto uiOrigin = layout.ui.origin * pixelScale;
        const auto uiSize = layout.ui.size * pixelScale;
        const SDL_GPUViewport fullViewport{0, 0, outputSize.x, outputSize.y, 0, 1};
        const SDL_GPUViewport uiViewport{uiOrigin.x, uiOrigin.y, uiSize.x, uiSize.y, 0, 1};
        if (!game || !showMinimap || worldScalePercent != minimapScale) {
            minimapAge = 0;
            minimapReady = false;
            minimapScale = worldScalePercent;
        }
        if (game) {
            const auto worldSize = StageTen::ScreenLayout::WorldRenderSize({width, height}, worldScalePercent);
            if (mainTarget.width != worldSize.x || mainTarget.height != worldSize.y) {
                ResizeTarget(mainTarget, worldFormat, worldSize.x, worldSize.y);
                if (bloomPipeline) {
                    if (bloomTexture) {
                        SDL_ReleaseGPUTexture(device, std::exchange(bloomTexture, nullptr));
                    }
                    const auto bloomWidth = (worldSize.x + 1) / 2;
                    const auto bloomHeight = (worldSize.y + 1) / 2;
                    bloomTexture = MakeTexture(device, worldFormat, sceneUsage, bloomWidth, bloomHeight);
                    SDL_Log("STAGE10 bloom target=%ux%u",
                        bloomWidth, bloomHeight);
                }
                SDL_Log("STAGE10 world target=%ux%u output=%ux%u format=%s",
                    worldSize.x, worldSize.y, width, height,
                    worldFormat == packedWorldFormat ? "B10G11R11_UFLOAT_PACK32" : "R16G16B16A16_SFLOAT");
            }
            const auto mainCamera = MainCamera(*game, layout.WorldAspect());
            const bool paint = game->mode == "color_paint";
            const auto& status = game->player.status;
            const auto playerColor = glm::vec3(status.renderedColor) / 255.0f;
            const auto lightMatrix = [&] {
                if (survival) {
                    return glm::mat4(1);
                }
                const ProfileRenderPass profile(ProfilePhase::RenderShadow, commands, "Shadow");
                return DrawShadow(commands, mainCamera, *game, instances);
            }();
            {
                const ProfileRenderPass profile(ProfilePhase::RenderWorld, commands, "Main world");
                DrawWorld(commands, mainTarget, mainPipelines, mainCamera, lightMatrix, instances, playerColor, paint);
            }
            minimapAge += std::max(0.0f, frameSeconds);
            constexpr float minimapPeriod = 1.0f / 20;
            if (showMinimap && (!minimapReady || minimapAge >= minimapPeriod ||
                    !capturePath.empty())) {
                const ProfileRenderPass profile(ProfilePhase::RenderMinimap, commands, "Minimap");
                DrawWorld(commands, mapTarget, mapPipelines, MapCamera(), lightMatrix, instances, playerColor, paint);
                minimapAge = minimapReady ? std::fmod(minimapAge, minimapPeriod) : 0.0f;
                minimapReady = true;
            }
            if (bloomTexture && !survival) {
                DrawBloom(commands);
            }
        }

        const bool capturing = !capturePath.empty();
        if (capturing && (!captureTexture || captureDimensions != glm::uvec2(width, height))) {
            if (captureTexture) {
                SDL_ReleaseGPUTexture(device, std::exchange(captureTexture, nullptr));
            }
            captureTexture = MakeTexture(device, outputFormat,
                SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER, width, height);
            captureDimensions = {width, height};
        }
        SDL_GPUColorTargetInfo color{};
        color.texture = capturing ? captureTexture : swapchain;
        color.clear_color = {0, 0, 0, 1};
        color.load_op = SDL_GPU_LOADOP_CLEAR;
        color.store_op = SDL_GPU_STOREOP_STORE;
        auto* pass = SDL_BeginGPURenderPass(commands, &color, 1, nullptr);
        SDL_SetGPUViewport(pass, &fullViewport);
        if (game) {
            const ProfileRenderPass profile(ProfilePhase::RenderComposite, commands, "Composite");
            DrawComposite(commands, pass, outputSize, layout, showMinimap, survival);
        }
        {
            const ProfileRenderPass profile(ProfilePhase::RenderSprites, commands, "Sprites");
            DrawSprites(commands, pass, sprites, spriteTextures, fullViewport, uiViewport, layout);
        }
        SDL_EndGPURenderPass(pass);

        if (capturing) {
            SDL_GPUBlitInfo blit{};
            blit.source = {captureTexture, 0, 0, 0, 0, width, height};
            blit.destination = {swapchain, 0, 0, 0, 0, width, height};
            blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
            blit.filter = SDL_GPU_FILTER_NEAREST;
            SDL_BlitGPUTexture(commands, &blit);
            SaveCapture(commands, width, height);
        } else {
            const ProfileScope profile(ProfilePhase::RenderSubmit);
            const CpuWorkScope submit("cpu_frame_submit");
            Require(SDL_SubmitGPUCommandBuffer(commands), "Present game frame");
        }
        return true;
    }

    std::filesystem::path capturePath;

private:
    SDL_GPUGraphicsPipeline* TrackPipeline(SDL_GPUGraphicsPipeline* pipeline)
    {
        pipelines.push_back(pipeline);
        return pipeline;
    }

    OutputPipelines CreateOutput(SDL_GPUTextureFormat format)
    {
        const auto release = [this](SDL_GPUShader* shader) { SDL_ReleaseGPUShader(device, shader); };
        const std::unique_ptr<SDL_GPUShader, decltype(release)> vertex(
            MakeShader(device, "shaders/screen.vert.spv", SDL_GPU_SHADERSTAGE_VERTEX, 0, 1), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> composite(
            MakeShader(device, "shaders/composite.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 4, 1), release);
        const std::unique_ptr<SDL_GPUShader, decltype(release)> sprite(
            MakeShader(device, "shaders/sprite.frag.spv", SDL_GPU_SHADERSTAGE_FRAGMENT, 1, 1), release);
        return {
            TrackPipeline(MakePipeline(device, vertex.get(), composite.get(), format, false, false, false, false)),
            TrackPipeline(MakePipeline(device, vertex.get(), sprite.get(), format, false, false, false, true))
        };
    }

    SDL_GPUBuffer* MakeBuffer(SDL_GPUBufferUsageFlags usage, Uint32 size)
    {
        const SDL_GPUBufferCreateInfo info{usage, size, 0};
        auto* buffer = SDL_CreateGPUBuffer(device, &info);
        Require(buffer != nullptr, "Create mesh buffer");
        buffers.push_back(buffer);
        return buffer;
    }

    Mesh MakeMesh(const Geometry& geometry, UploadBatch& upload)
    {
        Mesh mesh;
        if (geometry.vertices.empty() || geometry.indices.empty()) {
            throw std::runtime_error("Empty exported render geometry");
        }
        mesh.minimum = mesh.maximum = geometry.vertices.front().position;
        for (const auto& vertex : geometry.vertices) {
            mesh.minimum = glm::min(mesh.minimum, vertex.position);
            mesh.maximum = glm::max(mesh.maximum, vertex.position);
        }
        mesh.submeshes = geometry.submeshes;
        const auto vertexBytes = static_cast<Uint32>(geometry.vertices.size() * sizeof(Vertex));
        const auto indexBytes = static_cast<Uint32>(geometry.indices.size() * sizeof(unsigned int));
        mesh.vertices = MakeBuffer(SDL_GPU_BUFFERUSAGE_VERTEX, vertexBytes);
        mesh.indices = MakeBuffer(SDL_GPU_BUFFERUSAGE_INDEX, indexBytes);
        upload.Buffer(mesh.vertices, geometry.vertices.data(), vertexBytes);
        upload.Buffer(mesh.indices, geometry.indices.data(), indexBytes);
        return mesh;
    }

    Geometry ReadMesh(const std::string& file, const std::string& id)
    {
        const ProfileScope profile(ProfilePhase::ReadVisualMesh);
        return content->LoadGeometry(std::filesystem::u8path(file), id);
    }

    Mesh& GetMesh(const std::string& file, const std::string& id, UploadBatch& upload)
    {
        const auto found = meshes.find(file);
        if (found != meshes.end()) {
            return found->second;
        }
        return meshes.emplace(file, MakeMesh(ReadMesh(file, id), upload)).first->second;
    }

    SDL_GPUSampler* Sampler(const std::string& filter, const std::string& wrapU, const std::string& wrapV)
    {
        const auto key = std::make_tuple(filter == "Point", AddressMode(wrapU), AddressMode(wrapV));
        auto& sampler = samplers[key];
        if (!sampler) {
            SDL_GPUSamplerCreateInfo info{};
            info.min_filter = info.mag_filter = std::get<0>(key) ? SDL_GPU_FILTER_NEAREST : SDL_GPU_FILTER_LINEAR;
            info.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
            info.address_mode_u = std::get<1>(key);
            info.address_mode_v = std::get<2>(key);
            info.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
            sampler = SDL_CreateGPUSampler(device, &info);
            Require(sampler != nullptr, "Create sampler");
        }
        return sampler;
    }

    SDL_GPUTexture* Texture(const std::string& file, bool srgb, UploadBatch& upload)
    {
        if (file.empty()) {
            return white;
        }
        const auto key = std::make_pair(file, srgb);
        auto& texture = textures[key];
        if (texture) {
            return texture;
        }
        const auto surface = [&] {
            const ProfileScope profile(ProfilePhase::ReadTexture);
            const SurfacePtr png(SDL_LoadPNG(file.c_str()), SDL_DestroySurface);
            Require(png != nullptr, file.c_str());
            return SurfacePtr(SDL_ConvertSurface(png.get(), SDL_PIXELFORMAT_RGBA32), SDL_DestroySurface);
        }();
        Require(surface != nullptr, "Convert exported PNG to RGBA");
        const auto width = static_cast<Uint32>(surface->w);
        const auto height = static_cast<Uint32>(surface->h);
        const Uint32 rowBytes = width * 4;
        std::vector<Uint8> packed(rowBytes * height);
        const auto* pixels = static_cast<const Uint8*>(surface->pixels);
        for (Uint32 row = 0; row < height; ++row) {
            std::memcpy(packed.data() + row * rowBytes, pixels + row * surface->pitch, rowBytes);
        }
        texture = MakeTexture(device, srgb ? SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB : textureFormat,
            SDL_GPU_TEXTUREUSAGE_SAMPLER, width, height);
        upload.Texture(texture, packed.data(), rowBytes, width, height);
        return texture;
    }

    SDL_GPUTexture* NormalTexture(const std::string& id, UploadBatch& upload)
    {
        const auto asset = assets.find(id);
        if (asset == assets.end() || asset->second.value("type", "") != "Texture2D") {
            return nullptr;
        }
        auto path = asset->second.value("originalFile", "");
        if (!path.empty() && std::filesystem::u8path(path).extension() == ".png") {
            return Texture(path, false, upload);
        }
        return nullptr;
    }

    const Material& GetMaterial(const Json& item, UploadBatch& upload)
    {
        const std::string id = item.at("id");
        const auto cached = materials.find(id);
        if (cached != materials.end()) {
            return cached->second;
        }
        Material material;
        auto& result = material.data;
        result.base = LinearColor(Color(item.at("color")));
        result.uv = {Vec2(item.at("scale")), Vec2(item.at("offset"))};
        material.albedo = Texture(item.value("textureFile", ""), item.value("srgb", false), upload);
        material.sampler = Sampler(item.value("filter", ""), item.value("wrapU", ""), item.value("wrapV", ""));
        const auto asset = assets.find(id);
        if (asset == assets.end() || asset->second.value("dataFile", "").empty()) {
            return materials.emplace(id, material).first->second;
        }

        const auto descriptor = content->ReadJson(std::filesystem::u8path(asset->second.at("dataFile").get<std::string>()));
        const auto shader = assets.find(descriptor.value("shaderId", ""));
        const auto name = shader == assets.end() ? std::string() : shader->second.value("name", "");
        std::unordered_map<std::string, const Json*> properties;
        for (const auto& property : descriptor.at("properties")) {
            properties.emplace(property.at("name"), &property);
        }
        const auto value = [&](const char* key, glm::vec4 fallback) {
            const auto found = properties.find(key);
            return found == properties.end() ? fallback : XYZW(found->second->at("value"));
        };
        const auto number = [&](const char* key, float fallback) { return value(key, glm::vec4(fallback)).x; };
        const auto color = [&](const char* key, glm::vec4 fallback) { return LinearColor(value(key, fallback)); };
        const auto hasName = [&](const char* key) { return name.find(key) != std::string::npos; };
        const bool heart = hasName("Unlit_Heartbear");
        const bool enemy = hasName("Unlit_EnemyBear");
        const bool liquid = hasName("ChocolateShaderGraph");
        const bool water = hasName("WaterShaderGraph");
        const bool litJelly = hasName("BearJellyShader");
        const bool unlit = hasName("Unlit") || hasName("TextMeshPro");
        material.queue = descriptor.value("renderQueue", 2000);
        material.cull = std::clamp(static_cast<int>(number("_Cull", number("_CullMode", 2))), 0, 2);
        const bool transparent = material.queue >= 2501 || number("_Surface", 0) > 0 || water;
        material.depthWrite = number("_ZWrite", transparent ? 0.0f : 1.0f) > 0;
        const auto& keywords = descriptor.at("keywords");
        const bool alphaClip = number("_AlphaClip", 0) > 0 ||
            std::find(keywords.begin(), keywords.end(), "_ALPHATEST_ON") != keywords.end();
        result.base = color(heart ? "_BaseColor_01" : "_BaseColor", value("_Color", glm::vec4(1)));
        result.second = color("_BaseColor_02", glm::vec4(1));
        result.fresnel = color(enemy ? "_Fresnel_Color" : "_FresnelColor", glm::vec4(1));
        result.reflectionColor = color(enemy ? "_Color" : "_ReflectColor", glm::vec4(1));
        result.emission = color(litJelly ? "_Emission" : "_EmissionColor", glm::vec4(0));
        result.shader = {heart ? 1.f : enemy ? 2.f : liquid ? 3.f : water ? 4.f : unlit ? 5.f : litJelly ? 6.f : 0.f,
            alphaClip ? number("_Cutoff", 0.5f) : -1.0f, transparent ? 1.f : 0.f,
            number(enemy ? "_Fresnel" : "_FresnelPower", 1)};
        result.reflection = {number("_Scale", 1), number("_ReflectionSmoothness", 0), number("_ReflectIntensity", 0),
            number("_Normal_Strength", number("_BumpScale", 1))};
        result.brightness = {number("_TextureBrightness", 0), number("_ColorBrightness", 0),
            number("_Noise_Scale", 1) * number("_Tiling", 1), number("_Speed", number("_WaveSpeed", 1))};
        result.surface = {number("_Metallic", number("_Metalic", 0)), number("_Smoothness", 0.5f), 0,
            number("_ReceiveShadows", 1)};
        const auto normal = properties.find(properties.count("_NormalMap") ? "_NormalMap" : "_BumpMap");
        if (normal != properties.end()) {
            material.normal = NormalTexture(normal->second->value("textureId", ""), upload);
            result.surface.z = material.normal ? 1.f : 0.f;
        }
        if (water) {
            result.base = color("_ShallowWaterColor", {0.2f, 0.6f, 0.9f, 0.5f});
            result.second = color("_DeepWaterColor", {0.1f, 0.3f, 0.7f, 0.8f});
        }
        return materials.emplace(id, material).first->second;
    }

    Draw LoadDraw(const Json& item, UploadBatch& upload)
    {
        Draw draw;
        draw.id = item.at("id");
        draw.layer = item.value("layer", 0);
        draw.cast = item.value("castShadows", true);
        draw.receive = item.value("receiveShadows", true);
        draw.mesh = &GetMesh(item.at("meshFile"), item.at("meshId"), upload);
        draw.model = ModelMatrix(item.at("localToWorld"));
        for (const auto& material : item.at("materials")) {
            draw.materials.push_back(&GetMaterial(material, upload));
        }
        return draw;
    }

    Draw LoadJelly(const Json& item, UploadBatch& upload)
    {
        auto draw = LoadDraw(item.at("draw"), upload);
        draw.start = UnitySpace::ConvertVector(Vec3(item.at("position")));
        const auto& agent = item.at("agent");
        if (agent.is_object() && agent.contains("motion") && agent.at("motion").is_object()) {
            draw.motion = &agent.at("motion");
        }
        return draw;
    }

    void LoadIcon(const Json& item, UploadBatch& upload)
    {
        Geometry geometry;
        const auto& vertices = item.at("vertices");
        for (std::size_t index = 0; index < vertices.size(); ++index) {
            geometry.vertices.push_back({glm::vec3(Vec2(vertices.at(index)), 0), Vec2(item.at("uv").at(index)),
                {0, 0, -1}});
        }
        geometry.indices = item.at("triangles").get<std::vector<unsigned int>>();
        UnitySpace::ConvertTriangles(geometry.indices);
        geometry.submeshes.push_back({0, static_cast<unsigned int>(geometry.indices.size())});
        const std::string id = item.at("id");
        Material material;
        material.albedo = Texture(item.at("texture"), item.value("srgb", true), upload);
        material.sampler = clampSampler;
        material.queue = 3000;
        material.cull = 0;
        material.depthWrite = false;
        material.data.base = LinearColor(Color(item.at("color")));
        material.data.shader = {5, -1, 1, 1};
        auto& icon = icons.emplace_back();
        icon.id = id;
        icon.layer = item.at("layer");
        icon.model = ModelMatrix(item.at("localToWorld"));
        icon.mesh = &meshes.emplace(id, MakeMesh(geometry, upload)).first->second;
        icon.materials.push_back(&materials.emplace(id, material).first->second);
    }

    void LoadSky(UploadBatch& upload)
    {
        environment.lightDirection = {glm::normalize(UnitySpace::ConvertVector(Vec3(visual->at("lightDirection")))),
            visual->value("shadowStrength", 1.f)};
        environment.lightColor = Color(visual->at("lightColor")) * visual->at("lightIntensity").get<float>();
        environment.ambientSky = Color(visual->at("ambientSky"));
        environment.ambientGround = Color(visual->at("ambientGround"));
        const auto& probe = visual->at("ambientProbe");
        for (std::size_t entry = 0; entry < std::min(probe.size(), environment.ambientProbe.size()); ++entry) {
            environment.ambientProbe[entry] = XYZW(probe.at(entry));
        }
        const auto& settings = visual->at("sky");
        const Uint32 size = settings.at("size");
        if (size == 0 || size > 4096) {
            throw std::runtime_error("Invalid exported sky cubemap size");
        }
        const auto path = settings.at("file").get<std::string>();
        const auto pixels = LoadProbeFile(path.c_str());
        const auto channelCount = static_cast<std::size_t>(size) * size * 6 * 4;
        if (pixels.size() != channelCount * sizeof(float)) {
            throw std::runtime_error("Invalid exported sky cubemap size in bytes");
        }
        // Keep HDR but use a format that supports linear filtering on Android GPUs.
        std::vector<Uint16> half(channelCount);
        for (std::size_t index = 0; index < channelCount; ++index) {
            float value;
            std::memcpy(&value, pixels.data() + index * sizeof(value), sizeof(value));
            half[index] = glm::packHalf1x16(value);
        }
        cube = MakeTexture(device, sceneFormat, SDL_GPU_TEXTUREUSAGE_SAMPLER, size, size, true);
        upload.Texture(cube, half.data(), size * 4 * sizeof(Uint16), size, size, 6);
        environment.skyMultiplier = LinearColor(Color(settings.at("tint"))) *
            (settings.at("exposure").get<float>() / Linear(glm::vec3(0.5f)).r);
        environment.skyRotation = glm::rotate(glm::mat4(1), glm::radians(settings.at("rotation").get<float>()),
            glm::vec3(0, 1, 0));
    }

    Mesh* SampleMesh(const Json& animation, float time, bool loop, UploadBatch& upload)
    {
        const auto& frames = animation.at("frames");
        if (frames.empty()) {
            return nullptr;
        }
        const float duration = animation.value("seconds", 0.0f);
        const float frequency = animation.value("frequency", animation.value("samplesPerSecond", 0.0f));
        const float elapsed = loop && duration > 0 ? std::fmod(time, duration) : time;
        const auto index = std::min(frames.size() - 1, static_cast<std::size_t>(std::max(0.0f, elapsed) * frequency));
        return &GetMesh(frames.at(index), animation.at("clipId"), upload);
    }

    Camera MainCamera(const StageFive::WorldView& game, float aspect) const
    {
        const auto rotation = UnitySpace::ConvertRotation(game.cameraRotation);
        const auto position = game.camera;
        const bool orthographic = visual->value("orthographic", true);
        const float fov = visual->at("perspectiveFov");
        return {glm::inverse(UnitySpace::MakeTransform(position, rotation, glm::vec3(1))),
            Project(orthographic, game.CameraSize(), aspect,
                scene->at("cameraNear"), scene->at("cameraFar"), fov),
            position, rotation * glm::vec3(0, 0, -1),
            LinearColor(Color(visual->at("clearColor"))), visual->at("cameraMask"), fov, orthographic,
            visual->value("clearFlags", 0) == 1, game.tiles.empty() ? nullptr : &game};
    }

    Camera MapCamera() const
    {
        const auto rotation = UnitySpace::ConvertRotation(Rotation(map->at("rotation")));
        const bool orthographic = map->at("orthographic");
        const float fov = map->at("fov");
        return {glm::inverse(UnitySpace::MakeTransform(mapPosition, rotation, glm::vec3(1))),
            Project(orthographic, map->at("size"), static_cast<float>(mapTarget.width) / mapTarget.height,
                map->at("near"), map->at("far"), fov),
            mapPosition, rotation * glm::vec3(0, 0, -1), LinearColor(Color(map->at("clear"))),
            map->at("mask"), fov, orthographic, map->value("clearFlags", 0) == 1};
    }

    std::vector<Instance> MakeInstances(const StageFive::WorldView& game, float frameSeconds, UploadBatch& upload,
        bool& pendingPlayerUpload)
    {
        const auto step = game.tick;
        if (!worldSeen || step < lastStep) {
            mapPosition = UnitySpace::ConvertVector(Vec3(map->at("initialPosition")));
            playerVisual->Reset();
            sceneTime = 0;
            worldSeen = true;
        }
        lastStep = step;
        const auto& status = game.player.status;
        const bool failed = status.outcome == StageTwo::Outcome::Failing || status.outcome == StageTwo::Outcome::Failure;
        const float delta = game.paused || status.outcome != StageTwo::Outcome::Playing ? 0 :
            std::clamp(frameSeconds, 0.0f, 1.0f / 15);
        const auto position = game.player.position;
        const auto rotation = game.player.rotation;
        sceneTime += delta;
        const auto destination = position + UnitySpace::ConvertVector(Vec3(map->at("offset")));
        mapPosition = glm::mix(mapPosition, destination, std::clamp(delta * map->at("smooth").get<float>(), 0.0f, 1.0f));
        const auto arrow = StageFive::MinimapArrowTransform(*map, position, rotation);
        std::vector<Instance> instances;
        instances.reserve(terrain.size() + game.Jellies().size() + icons.size() + 1);
        if (!game.tiles.empty()) {
            if (!tileVisual) {
                tileVisual.emplace(*content, *scene);
            }
            const auto& draw = terrain.at(tileVisual->index);
            for (const auto& tile : game.tiles) {
                if (const auto instance = tileVisual->Sample(tile, game.elapsedMs)) {
                    instances.push_back({&draw, draw.mesh, instance->model, false, {}, instance->flash});
                }
            }
        }
        for (const auto& draw : terrain) {
            if (!game.tiles.empty()) {
                break;
            }
            if (game.RendererHidden(draw.id)) {
                continue;
            }
            auto model = draw.model;
            auto* mesh = draw.mesh;
            if (!draw.bodyId.empty()) {
                model = game.BodyTransform(draw.bodyId) * model;
            }
            if (draw.scale) {
                model[3].y -= status.scaleDepth;
            }
            if (const auto elapsed = game.PuddingTime(draw.id)) {
                if (const auto motion = pudding.find(draw.id); motion != pudding.end()) {
                    if (auto* animated = SampleMesh(*motion->second, *elapsed, false, upload)) {
                        mesh = animated;
                    }
                }
            }
            model = game.RotorTransform(draw.id) * model;
            if (std::find(arrowIds.begin(), arrowIds.end(), draw.id) != arrowIds.end()) {
                model = arrow * model;
            }
            instances.push_back({&draw, mesh, model});
        }
        const auto& active = game.Jellies();
        for (std::size_t index = 0; index < active.size(); ++index) {
            const auto& jelly = active[index];
            if (jelly.IsConsumed()) {
                continue;
            }
            const auto& draw = jelly.visualTemplate >= 0 ? spawned.at(jelly.visualTemplate) : jellies.at(index);
            auto* mesh = draw.mesh;
            if (jelly.walking && draw.motion) {
                if (auto* animated = SampleMesh(*draw.motion, jelly.walkTime, true, upload)) {
                    mesh = animated;
                }
            }
            const auto pose = UnitySpace::MakeTransform(jelly.position, jelly.rotation, glm::vec3(1));
            const auto model = game.JellyModel(pose, draw.start, draw.model, mesh->minimum, mesh->maximum);
            instances.push_back({&draw, mesh, model, false, game.JellyTint(jelly)});
        }
        for (const auto& icon : icons) {
            if (!game.tiles.empty()) {
                break;
            }
            const auto model = std::find(arrowIds.begin(), arrowIds.end(), icon.id) != arrowIds.end() ?
                arrow * icon.model : icon.model;
            instances.push_back({&icon, icon.mesh, model});
        }
        const auto model = UnitySpace::MakeTransform(position, rotation, glm::vec3(status.modelScale)) * childModel;
        if (game.player.alive && failed) {
            auto* failureMesh = SampleMesh(scene->at("failure"), status.failAnimationTime, false, upload);
            playerVisual->DisableCloth();
            instances.push_back({&player, failureMesh ? failureMesh : player.mesh, model, true});
        } else if (game.player.alive) {
            const auto& vertices = playerVisual->Update(game.player.motion, delta, model, gravity,
                game.player.scaleBlending, game.paused);
            {
                const CpuWorkScope cpuWork("cpu_dynamic_upload_buffer");
                const ProfileScope profile(ProfilePhase::UploadPrepare);
                Require(vertices.size() * sizeof(Vertex) == playerVertexBytes, "Update player vertex buffer topology");
                AddCpuWorkCount(CpuWorkCounter::DynamicUploadBytes, playerVertexBytes);
                // Cycle the staging memory if a queued frame still references it.
                WriteUploadBuffer(device, playerTransfer, vertices.data(), playerVertexBytes, true);
            }
            pendingPlayerUpload = true;
            instances.push_back({&player, &playerMesh, model, true});
        }
        for (const auto& other : game.others) {
            if (!other.alive) {
                continue;
            }
            const auto pose = UnitySpace::MakeTransform(other.displayPosition, other.rotation,
                glm::vec3(other.status.modelScale)) * childModel;
            instances.push_back({&player, player.mesh, pose, true, glm::vec3(other.status.renderedColor) / 255.0f});
        }
        return instances;
    }

    void ReleaseTarget(Target& target)
    {
        if (target.color) {
            SDL_ReleaseGPUTexture(device, target.color);
        }
        if (target.depth) {
            SDL_ReleaseGPUTexture(device, target.depth);
        }
        target = {};
    }

    void ResizeTarget(Target& target, SDL_GPUTextureFormat format, Uint32 width, Uint32 height)
    {
        if (target.width == width && target.height == height) {
            return;
        }
        ReleaseTarget(target);
        target.color = MakeTexture(device, format, sceneUsage, width, height);
        target.depth = MakeTexture(device, depthFormat, SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET, width, height);
        target.width = width;
        target.height = height;
    }

    void ResizeShadow(int worldScalePercent)
    {
        const auto authoredSize = std::clamp(visual->value("shadowResolution", 1024), 256, 1024);
        const auto size = static_cast<Uint32>(worldScalePercent <= 60 ? std::min(authoredSize, 512) : authoredSize);
        if (shadowSize == size) {
            return;
        }
        if (shadow) {
            SDL_ReleaseGPUTexture(device, std::exchange(shadow, nullptr));
        }
        shadow = MakeTexture(device, depthFormat, SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET |
            SDL_GPU_TEXTUREUSAGE_SAMPLER, size, size);
        shadowSize = size;
        SDL_Log("STAGE10 shadow target=%ux%u format=D16_UNORM", size, size);
    }

    static void BindMesh(SDL_GPURenderPass* pass, const Mesh& mesh)
    {
        const SDL_GPUBufferBinding vertex{mesh.vertices, 0};
        const SDL_GPUBufferBinding index{mesh.indices, 0};
        SDL_BindGPUVertexBuffers(pass, 0, &vertex, 1);
        SDL_BindGPUIndexBuffer(pass, &index, SDL_GPU_INDEXELEMENTSIZE_32BIT);
    }

    glm::mat4 DrawShadow(SDL_GPUCommandBuffer* commands, const Camera& camera, const StageFive::WorldView& game,
        const std::vector<Instance>& instances)
    {
        const auto& status = game.player.status;
        const auto player = game.player.position;
        const float range = std::max(50.0f, status.cameraSize * 2.4f);
        const auto direction = glm::vec3(environment.lightDirection);
        const auto view = glm::lookAtRH(player + direction * 130.0f, player, glm::vec3(0, 1, 0));
        const auto light = glm::orthoRH_ZO(-range, range, -range, range, 1.0f, 270.0f) * view;
        SDL_GPUDepthStencilTargetInfo target{};
        target.texture = shadow;
        target.clear_depth = 1;
        target.load_op = SDL_GPU_LOADOP_CLEAR;
        target.store_op = SDL_GPU_STOREOP_STORE;
        target.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
        target.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
        auto* pass = SDL_BeginGPURenderPass(commands, nullptr, 0, &target);
        SDL_BindGPUGraphicsPipeline(pass, shadowPipeline);
        for (const auto& instance : instances) {
            if (!instance.draw->cast || (camera.mask & (1 << instance.draw->layer)) == 0 ||
                !Visible(*instance.mesh, light * instance.model, instance.player ? 1.0f : 0.0f)) {
                continue;
            }
            const std::array<glm::mat4, 2> transform{light, instance.model};
            SDL_PushGPUVertexUniformData(commands, 0, transform.data(), sizeof(transform));
            BindMesh(pass, *instance.mesh);
            const auto count = std::min(instance.mesh->submeshes.size(), instance.draw->materials.size());
            for (std::size_t index = 0; index < count; ++index) {
                const auto& material = *instance.draw->materials[index];
                if (material.data.shader.z > 0) {
                    continue;
                }
                const auto& part = instance.mesh->submeshes[index];
                const SDL_GPUTextureSamplerBinding binding{material.albedo, material.sampler};
                SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
                const std::array<glm::vec4, 2> data{material.data.uv,
                    glm::vec4(material.data.shader.y, material.data.base.a, 0, 0)};
                SDL_PushGPUFragmentUniformData(commands, 0, data.data(), sizeof(data));
                SDL_DrawGPUIndexedPrimitives(pass, part.count, 1, part.first, 0, 0);
            }
        }
        SDL_EndGPURenderPass(pass);
        return light;
    }

    void DrawWorld(SDL_GPUCommandBuffer* commands, const Target& target, const ScenePipelines& pipelines,
        const Camera& camera, glm::mat4 lightMatrix, const std::vector<Instance>& instances, glm::vec3 playerColor, bool paint)
    {
        SDL_GPUColorTargetInfo color{};
        color.texture = target.color;
        color.clear_color = ClearColor(camera.clear);
        color.load_op = SDL_GPU_LOADOP_CLEAR;
        color.store_op = SDL_GPU_STOREOP_STORE;
        SDL_GPUDepthStencilTargetInfo depth{};
        depth.texture = target.depth;
        depth.clear_depth = 1;
        depth.load_op = SDL_GPU_LOADOP_CLEAR;
        depth.store_op = SDL_GPU_STOREOP_DONT_CARE;
        depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
        depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
        auto* pass = SDL_BeginGPURenderPass(commands, &color, 1, &depth);
        if (camera.sky || camera.survival) {
            SDL_BindGPUGraphicsPipeline(pass, pipelines.sky);
            SDL_PushGPUVertexUniformData(commands, 0, &fullRect, sizeof(fullRect));
            const SDL_GPUTextureSamplerBinding binding{cube, clampSampler};
            SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
            const auto vertical = std::tan(glm::radians(camera.fov) * 0.5f);
            const auto aspect = static_cast<float>(target.width) / target.height;
            struct SkyData {
                glm::mat4 view, rotation;
                glm::vec4 multiplier, projection, arena;
            };
            SkyData skyData{glm::inverse(camera.view), environment.skyRotation, environment.skyMultiplier,
                {vertical * aspect, vertical, 0, 0}, {}};
            if (camera.survival) {
                skyData.projection.z = 1.0f;
                skyData.arena = {1.0f / camera.projection[0][0], 1.0f / camera.projection[1][1],
                    camera.survival->tiles.front().position.y, camera.survival->elapsedMs * 0.001f};
            }
            SDL_PushGPUFragmentUniformData(commands, 0, &skyData, sizeof(skyData));
            SDL_DrawGPUPrimitives(pass, 6, 1, 0, 0);
        }

        struct Call {
            const Instance* instance;
            const Material* material;
            const Submesh* part;
            float distance;
        };
        const auto matrix = camera.projection * camera.view;
        std::vector<Call> calls;
        for (const auto& instance : instances) {
            if ((camera.mask & (1 << instance.draw->layer)) == 0 ||
                !Visible(*instance.mesh, matrix * instance.model, instance.player ? 1.0f : 0.0f)) {
                continue;
            }
            const auto delta = glm::vec3(instance.model *
                glm::vec4((instance.mesh->maximum + instance.mesh->minimum) * 0.5f, 1)) - camera.position;
            const float distance = camera.orthographic ? glm::dot(delta, camera.forward) : glm::dot(delta, delta);
            const auto count = std::min(instance.mesh->submeshes.size(), instance.draw->materials.size());
            for (std::size_t index = 0; index < count; ++index) {
                calls.push_back({&instance, instance.draw->materials[index], &instance.mesh->submeshes[index], distance});
            }
        }
        std::stable_sort(calls.begin(), calls.end(), [](const Call& left, const Call& right) {
            if (left.material->queue != right.material->queue) {
                return left.material->queue < right.material->queue;
            }
            const bool leftBlends = left.material->data.shader.z > 0;
            const bool rightBlends = right.material->data.shader.z > 0;
            if (leftBlends != rightBlends) {
                return !leftBlends;
            }
            return leftBlends ? left.distance > right.distance : left.distance < right.distance;
        });
        auto cameraData = environment;
        cameraData.lightProjection = lightMatrix;
        cameraData.position = {camera.position, camera.orthographic ? 1.0f : 0.0f};
        cameraData.forward = {camera.forward, 0};
        if (camera.survival) {
            const std::array<glm::vec4, 3> arena{cameraData.position, cameraData.forward, cameraData.lightDirection};
            SDL_PushGPUFragmentUniformData(commands, 0, arena.data(), sizeof(arena));
        } else {
            SDL_PushGPUFragmentUniformData(commands, 0, &cameraData, sizeof(cameraData));
        }
        SDL_GPUGraphicsPipeline* currentPipeline = nullptr;
        for (const auto& call : calls) {
            const auto& instance = *call.instance;
            const auto& material = *call.material;
            const int style = (material.depthWrite ? 1 : 0) | (material.data.shader.z > 0 ? 2 : 0);
            const bool mirrored = UnitySpace::ReversesWinding(instance.model);
            auto* pipeline = camera.survival ? survivalPipelines[mirrored] : pipelines.mesh[style][material.cull][mirrored];
            if (pipeline != currentPipeline) {
                SDL_BindGPUGraphicsPipeline(pass, pipeline);
                currentPipeline = pipeline;
            }
            if (camera.survival) {
                const auto lighting = camera.survival->Lighting(glm::vec3(instance.model[3]), instance.tileFlash,
                    instance.tint.value_or(playerColor), instance.draw == &player);
                const SDL_GPUTextureSamplerBinding binding{material.albedo, material.sampler};
                SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
                SDL_PushGPUFragmentUniformData(commands, 1, &lighting, sizeof(lighting));
            } else {
                BindMaterial(commands, pass, material, instance, playerColor, paint, &target == &mapTarget);
            }
            const std::array<glm::mat4, 2> transform{matrix, instance.model};
            SDL_PushGPUVertexUniformData(commands, 0, transform.data(), sizeof(transform));
            BindMesh(pass, *instance.mesh);
            SDL_DrawGPUIndexedPrimitives(pass, call.part->count, 1, call.part->first, 0, 0);
        }
        SDL_EndGPURenderPass(pass);
    }

    void BindMaterial(SDL_GPUCommandBuffer* commands, SDL_GPURenderPass* pass, const Material& material,
        const Instance& instance, glm::vec3 playerColor, bool paint, bool mapPass)
    {
        auto data = material.data;
        if (paint && !instance.player && instance.tint) {
            data.shader.x = mapPass ? StageFive::paintMarkerKind : StageFive::paintJellyKind;
            data.base = glm::vec4(mapPass ? Linear(*instance.tint) : *instance.tint, 1);
        } else if (instance.player || instance.tint) {
            const auto tint = instance.tint.value_or(playerColor);
            data.base = glm::vec4(Linear(tint), 1);
            if (paint && instance.player) {
                data.fresnel = data.base;
            }
            data.second = glm::vec4(Linear(glm::mix(tint, glm::vec3(1),
                visual->value("playerLightness", 0.6f))), 1);
        }
        data.surface.w *= instance.draw->receive ? 1 : 0;
        data.brightness.w *= sceneTime;
        const SDL_GPUTextureSamplerBinding bindings[]{
            {material.albedo, material.sampler}, {material.normal ? material.normal : white, material.sampler},
            {cube, clampSampler}, {shadow, shadowSampler}
        };
        SDL_BindGPUFragmentSamplers(pass, 0, bindings, 4);
        SDL_PushGPUFragmentUniformData(commands, 1, &data, sizeof(data));
    }

    bool OutputIsSrgb() const
    {
        return outputFormat == SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB ||
            outputFormat == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM_SRGB;
    }

    void DrawBloom(SDL_GPUCommandBuffer* commands)
    {
        SDL_GPUColorTargetInfo color{};
        color.texture = bloomTexture;
        color.load_op = SDL_GPU_LOADOP_DONT_CARE;
        color.store_op = SDL_GPU_STOREOP_STORE;
        auto* pass = SDL_BeginGPURenderPass(commands, &color, 1, nullptr);
        SDL_BindGPUGraphicsPipeline(pass, bloomPipeline);
        SDL_PushGPUVertexUniformData(commands, 0, &fullRect, sizeof(fullRect));
        SDL_PushGPUFragmentUniformData(commands, 0, &bloomSettings, sizeof(bloomSettings));
        const SDL_GPUTextureSamplerBinding sceneBinding{mainTarget.color, clampSampler};
        SDL_BindGPUFragmentSamplers(pass, 0, &sceneBinding, 1);
        SDL_DrawGPUPrimitives(pass, 6, 1, 0, 0);
        SDL_EndGPURenderPass(pass);
    }

    void DrawComposite(SDL_GPUCommandBuffer* commands, SDL_GPURenderPass* pass, glm::vec2 size,
        const StageTen::ScreenLayout& layout, bool showMinimap, bool survival)
    {
        const auto uiRect = layout.UiRect();
        const auto uiSize = size * glm::vec2(uiRect.z, uiRect.w);
        const auto origin = size * glm::vec2(uiRect) + uiSize * layout.HudOffset(StageTen::HudAnchor::TopRight);
        const auto [center, dimensions, dpi] = StageFive::MinimapPlacement::Make(*map, origin, uiSize);
        const float angle = glm::radians(map->value("uiRotation", 0.0f));
        const auto& uv = map->at("uvRect");
        const auto& post = visual->at("post");
        const std::array<glm::vec4, 9> data{{
            {size, !survival && post.value("tonemapping", "") == "Neutral" ? 1.f : 0.f, OutputIsSrgb() ? 0.f : 1.f},
            {center, dimensions},
            {Vec2(map->at("contentCenter")) * dpi, Vec2(map->at("contentDimensions")) * dpi},
            {Vec2(uv), uv.at("width"), uv.at("height")},
            XYZW(map->at("maskUv")),
            {std::cos(angle), std::sin(angle), showMinimap ? 1.f : 0.f, map->at("useMask").get<bool>() ? 1.f : 0.f},
            {Vec2(post.at("vignetteCenter")), survival ? 0.f : post.value("vignetteIntensity", 0.f) * 3.f,
                post.value("vignetteSmoothness", 0.f) * 5.f},
            {glm::vec3(LinearColor(Color(post.at("vignetteColor")))),
                post.value("vignetteRounded", false) ? size.x / size.y : 1.f},
            survival ? glm::vec4(0) : bloomSettings
        }};
        SDL_BindGPUGraphicsPipeline(pass, output.composite);
        SDL_PushGPUVertexUniformData(commands, 0, &fullRect, sizeof(fullRect));
        SDL_PushGPUFragmentUniformData(commands, 0, data.data(), sizeof(data));
        const SDL_GPUTextureSamplerBinding bindings[]{{mainTarget.color, clampSampler},
            {showMinimap ? mapTarget.color : white, clampSampler}, {maskTexture, clampSampler},
            {bloomTexture && !survival ? bloomTexture : white, clampSampler}};
        SDL_BindGPUFragmentSamplers(pass, 0, bindings, 4);
        SDL_DrawGPUPrimitives(pass, 6, 1, 0, 0);
    }

    void DrawSprites(SDL_GPUCommandBuffer* commands, SDL_GPURenderPass* pass,
        const std::vector<StageTen::Sprite>& sprites, const std::vector<SDL_GPUTexture*>& images,
        const SDL_GPUViewport& fullViewport, const SDL_GPUViewport& uiViewport, const StageTen::ScreenLayout& layout)
    {
        SDL_BindGPUGraphicsPipeline(pass, output.sprite);
        const auto uiRect = layout.UiRect();
        const glm::vec2 uiScale(uiRect.z, uiRect.w);
        const auto coverRect = layout.CoverRect();
        bool fillsScreen = true;
        for (std::size_t index = 0; index < sprites.size(); ++index) {
            const auto& sprite = sprites[index];
            if (sprite.size.x <= 0 || sprite.size.y <= 0 || sprite.tint.a <= 0) {
                continue;
            }
            const bool anchored = sprite.hudAnchor != StageTen::HudAnchor::None;
            const bool background = sprite.backgroundFill != StageTen::BackgroundFill::None;
            const bool useFullViewport = anchored || background;
            if (fillsScreen != useFullViewport) {
                fillsScreen = useFullViewport;
                SDL_SetGPUViewport(pass, fillsScreen ? &fullViewport : &uiViewport);
            }
            auto origin = sprite.origin;
            auto size = sprite.size;
            if (anchored) {
                origin = glm::vec2(uiRect) + (origin + layout.HudOffset(sprite.hudAnchor)) * uiScale;
                size *= uiScale;
            }
            const glm::vec4 rect{origin, size};
            auto artworkRect = sprite.uvRect;
            if (sprite.primitive == StageTen::Primitive::Arrow) {
                artworkRect = glm::vec4(sprite.arrowDirection, 0, 0);
            }
            float edgeInsetTexels = 0;
            if (sprite.backgroundFill == StageTen::BackgroundFill::Cover) {
                artworkRect = coverRect;
            } else if (background) {
                artworkRect = uiRect;
                // The exported menu and help overlays have a three-texel antialiased rim.
                // Extend the first uniform texel center without moving the buttons or their hit boxes.
                if (!sprite.file.empty()) {
                    edgeInsetTexels = 3.5f;
                }
            }
            const std::array<glm::vec4, 3> data{sprite.tint,
                glm::vec4(static_cast<float>(sprite.primitive), OutputIsSrgb() ? 1.f : 0.f, edgeInsetTexels, 0),
                artworkRect};
            const SDL_GPUTextureSamplerBinding binding{images[index], clampSampler};
            SDL_PushGPUVertexUniformData(commands, 0, &rect, sizeof(rect));
            SDL_PushGPUFragmentUniformData(commands, 0, data.data(), sizeof(data));
            SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
            SDL_DrawGPUPrimitives(pass, 6, 1, 0, 0);
        }
    }

    void SaveCapture(SDL_GPUCommandBuffer* commands, Uint32 width, Uint32 height)
    {
        constexpr Uint32 bytesPerPixel = 4;
        const SDL_GPUTransferBufferCreateInfo info{SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD, width * height * bytesPerPixel, 0};
        const auto release = [this](SDL_GPUTransferBuffer* buffer) { SDL_ReleaseGPUTransferBuffer(device, buffer); };
        const std::unique_ptr<SDL_GPUTransferBuffer, decltype(release)> transfer(
            SDL_CreateGPUTransferBuffer(device, &info), release);
        if (!transfer) {
            SDL_SubmitGPUCommandBuffer(commands);
            Require(false, "Create capture transfer buffer");
        }
        const SDL_GPUTextureRegion source{captureTexture, 0, 0, 0, 0, 0, width, height, 1};
        const SDL_GPUTextureTransferInfo target{transfer.get(), 0, width, height};
        auto* copy = SDL_BeginGPUCopyPass(commands);
        SDL_DownloadFromGPUTexture(copy, &source, &target);
        SDL_EndGPUCopyPass(copy);
        const auto releaseFence = [this](SDL_GPUFence* fence) { SDL_ReleaseGPUFence(device, fence); };
        const std::unique_ptr<SDL_GPUFence, decltype(releaseFence)> fence(
            SDL_SubmitGPUCommandBufferAndAcquireFence(commands), releaseFence);
        auto* fenceHandle = fence.get();
        Require(fenceHandle != nullptr && SDL_WaitForGPUFences(device, true, &fenceHandle, 1), "Wait for capture");
        auto* pixels = SDL_MapGPUTransferBuffer(device, transfer.get(), false);
        Require(pixels != nullptr, "Map capture transfer buffer");
        const bool bgra = outputFormat == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM ||
            outputFormat == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM_SRGB;
        const auto path = std::exchange(capturePath, {}).u8string();
        const SurfacePtr surface(SDL_CreateSurfaceFrom(width, height, bgra ? SDL_PIXELFORMAT_BGRA32 : SDL_PIXELFORMAT_RGBA32,
            pixels, width * bytesPerPixel), SDL_DestroySurface);
        const bool saved = surface && SDL_SavePNG(surface.get(), path.c_str());
        SDL_UnmapGPUTransferBuffer(device, transfer.get());
        Require(saved, "Save renderer capture PNG");
        SDL_Log("STAGE10 capture %s %ux%u", path.c_str(), width, height);
    }

    const Json* scene = nullptr;
    const Json* visual = nullptr;
    const Json* map = nullptr;
    std::optional<ContentSource> content;
    std::unordered_map<std::string, Json> assets;
    std::unordered_map<std::string, Material> materials;
    std::unordered_map<std::string, Mesh> meshes;
    std::unordered_map<std::string, const Json*> pudding;
    std::optional<StageFive::TileVisual> tileVisual;
    std::vector<Draw> terrain, jellies, spawned, icons;
    std::vector<std::string> arrowIds;
    std::map<std::pair<std::string, bool>, SDL_GPUTexture*> textures;
    std::map<std::tuple<bool, SDL_GPUSamplerAddressMode, SDL_GPUSamplerAddressMode>, SDL_GPUSampler*> samplers;
    std::vector<SDL_GPUGraphicsPipeline*> pipelines;
    std::vector<SDL_GPUBuffer*> buffers;
    void ClaimPresentationSurface()
    {
        Require(SDL_ClaimWindowForGPUDevice(device, window), "Vulkan swapchain");
        windowClaimed = true;
    }

    SDL_Window* window = nullptr;
    bool windowClaimed = false;
    SDL_GPUDevice* device = nullptr;
    SDL_GPUSampler* clampSampler = nullptr;
    SDL_GPUSampler* shadowSampler = nullptr;
    SDL_GPUTexture* white = nullptr;
    SDL_GPUTexture* cube = nullptr;
    SDL_GPUTexture* shadow = nullptr;
    SDL_GPUTexture* bloomTexture = nullptr;
    SDL_GPUTexture* maskTexture = nullptr;
    SDL_GPUTexture* captureTexture = nullptr;
    glm::uvec2 captureDimensions{};
    SDL_GPUGraphicsPipeline* shadowPipeline = nullptr;
    SDL_GPUGraphicsPipeline* bloomPipeline = nullptr;
    glm::vec4 bloomSettings{};
    ScenePipelines mainPipelines, mapPipelines;
    SDL_GPUGraphicsPipeline* survivalPipelines[2]{};
    SDL_GPUTextureFormat worldFormat = sceneFormat;
    SDL_GPUTextureFormat outputFormat = SDL_GPU_TEXTUREFORMAT_INVALID;
    OutputPipelines output;
    Target mainTarget, mapTarget;
    CameraData environment;
    Mesh playerMesh;
    SDL_GPUTransferBuffer* playerTransfer = nullptr;
    Uint32 playerVertexBytes = 0;
    Draw player;
    std::optional<StageFour::PlayerVisualMotion> playerVisual;
    glm::mat4 childModel{1};
    glm::vec3 gravity{}, mapPosition{};
    std::size_t lastStep = 0;
    bool worldSeen = false;
    bool worldReady = false, minimapReady = false;
    int minimapScale = 0;
    Uint32 shadowSize = 0;
    float minimapAge = 0;
    float sceneTime = 0;
};

SdlGpuWorldRenderer::SdlGpuWorldRenderer() = default;
SdlGpuWorldRenderer::~SdlGpuWorldRenderer() = default;

void SdlGpuWorldRenderer::Initialize(SDL_Window* window, const StageAsset::ContentSource& content,
    const StageAsset::Json& play)
{
    auto renderer = std::make_unique<State>();
    renderer->Initialize(window, content, play);
    state = std::move(renderer);
}

void SdlGpuWorldRenderer::PrepareWorld()
{
    state->PrepareWorld();
}

void SdlGpuWorldRenderer::ReleasePresentationSurface()
{
    state->ReleasePresentationSurface();
}

glm::mat4 SdlGpuWorldRenderer::ViewProjection(const StageFive::WorldView& game, float aspect) const
{
    return state->ViewProjection(game, aspect);
}

bool SdlGpuWorldRenderer::Render(const StageFive::WorldView* game, const std::vector<StageTen::Sprite>& sprites,
    const StageTen::ScreenLayout& layout, bool showMinimap, float frameSeconds, double* swapWaitMs,
    int worldScalePercent)
{
    return state->Render(game, sprites, layout, showMinimap, frameSeconds, swapWaitMs, worldScalePercent);
}

void SdlGpuWorldRenderer::RequestCapture(std::filesystem::path path)
{
    state->capturePath = std::move(path);
}
