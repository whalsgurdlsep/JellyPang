#pragma once

#include <cstddef>

#if JELLYGAME_PROFILE_DETAILS
#include <android/trace.h>

#include <array>
#include <chrono>
#include <cstdint>
#endif

enum class ProfilePhase {
    WorldRelease,
    WorldCreate,
    SessionReset,
    LoadColliders,
    ReadCollisionMesh,
    CookCollisionMesh,
    CreateBody,
    LoadMap,
    BuildNavigation,
    SpawnJellies,
    OptimizeBroadPhase,
    GraphicsDevice,
    CreateShader,
    CreatePipeline,
    ReadVisualMesh,
    ReadTexture,
    UploadPrepare,
    UploadSubmit,
    PhysicsPrepare,
    PhysicsStep,
    PhysicsContacts,
    GameMap,
    UiPrepare,
    RenderPrepare,
    RenderShadow,
    RenderWorld,
    RenderMinimap,
    RenderComposite,
    RenderSprites,
    RenderSubmit,
    OnlineUpdate,
    Count
};

#if JELLYGAME_PROFILE_DETAILS
inline constexpr const char* profileNames[]{
    "world_release", "world_create", "session_reset", "load_colliders", "read_collision_mesh",
    "cook_collision_mesh", "create_body", "load_map", "build_navigation", "spawn_jellies",
    "optimize_broad_phase", "graphics_device", "create_shader", "create_pipeline", "read_visual_mesh",
    "read_texture", "upload_prepare", "upload_submit", "physics_prepare", "physics_step", "physics_contacts",
    "game_map", "ui_prepare", "render_prepare", "render_shadow", "render_world",
    "render_minimap", "render_composite", "render_sprites", "render_submit", "online_update"
};
static_assert(sizeof(profileNames) / sizeof(profileNames[0]) == static_cast<std::size_t>(ProfilePhase::Count));

struct ProfileMeasurement {
    double milliseconds = 0;
    std::size_t calls = 0;
};

using ProfileMeasurements = std::array<ProfileMeasurement, static_cast<std::size_t>(ProfilePhase::Count)>;
inline thread_local ProfileMeasurements* activeProfile = nullptr;
inline thread_local bool traceProfile = false;

class ProfileCapture {
public:
    explicit ProfileCapture(bool enabled = true, ProfileMeasurements* destination = nullptr)
        : previous(activeProfile), previousTrace(traceProfile)
    {
        activeProfile = destination ? destination : &measurements;
        if (!enabled) {
            activeProfile = nullptr;
        }
        traceProfile = enabled && ATrace_isEnabled();
    }

    ~ProfileCapture()
    {
        activeProfile = previous;
        traceProfile = previousTrace;
    }

    ProfileCapture(const ProfileCapture&) = delete;
    ProfileCapture& operator=(const ProfileCapture&) = delete;
    ProfileMeasurements measurements{};

private:
    ProfileMeasurements* previous;
    bool previousTrace;
};

class ProfileScope {
public:
    explicit ProfileScope(ProfilePhase phase)
    {
        if (activeProfile) {
            const auto index = static_cast<std::size_t>(phase);
            measurement = &(*activeProfile)[index];
            trace = traceProfile;
            if (trace) {
                ATrace_beginSection(profileNames[index]);
            }
            start = Clock::now();
        }
    }

    ~ProfileScope()
    {
        if (measurement) {
            measurement->milliseconds += std::chrono::duration<double, std::milli>(Clock::now() - start).count();
            ++measurement->calls;
            if (trace) {
                ATrace_endSection();
            }
        }
    }

    ProfileScope(const ProfileScope&) = delete;
    ProfileScope& operator=(const ProfileScope&) = delete;

private:
    using Clock = std::chrono::steady_clock;
    Clock::time_point start{};
    ProfileMeasurement* measurement = nullptr;
    bool trace = false;
};
#else
struct ProfileMeasurements {};

struct ProfileCapture {
    explicit ProfileCapture(bool = true, ProfileMeasurements* = nullptr) {}
    ProfileMeasurements measurements;
};

struct ProfileScope {
    explicit ProfileScope(ProfilePhase) {}
};
#endif

enum class CpuWorkCounter {
    PoseVertices,
    ClothVertices,
    DynamicUploadBytes,
    OtherUploadBytes,
    JellyAiUpdates,
    JellyNeighborChecks,
    FixedSteps,
    ActiveRigidBodies,
    PlayerContacts,
    Count
};

#if JELLYGAME_PROFILE_DETAILS
inline constexpr const char* cpuWorkCounterNames[]{
    "cpu_pose_vertices", "cpu_cloth_vertices", "cpu_dynamic_upload_bytes", "cpu_other_upload_bytes",
    "cpu_jelly_ai_updates", "cpu_jelly_neighbor_checks", "cpu_fixed_steps", "cpu_active_rigid_bodies",
    "cpu_player_contacts"
};
static_assert(sizeof(cpuWorkCounterNames) / sizeof(cpuWorkCounterNames[0]) ==
    static_cast<std::size_t>(CpuWorkCounter::Count));

using CpuWorkCounters = std::array<std::int64_t, static_cast<std::size_t>(CpuWorkCounter::Count)>;
inline thread_local CpuWorkCounters* activeCpuWork = nullptr;

class CpuWorkFrame {
public:
    explicit CpuWorkFrame(bool enabled) : active(enabled && ATrace_isEnabled())
    {
        if (active) {
            activeCpuWork = &counters;
            ATrace_beginSection("cpu_work_frame");
        }
    }

    ~CpuWorkFrame()
    {
        if (active) {
            for (std::size_t index = 0; index < counters.size(); ++index) {
                ATrace_setCounter(cpuWorkCounterNames[index], counters[index]);
            }
            ATrace_endSection();
            activeCpuWork = nullptr;
        }
    }

    CpuWorkFrame(const CpuWorkFrame&) = delete;
    CpuWorkFrame& operator=(const CpuWorkFrame&) = delete;

private:
    bool active;
    CpuWorkCounters counters{};
};

class CpuWorkScope {
public:
    explicit CpuWorkScope(const char* name, bool enabled = true)
        : active(enabled && activeCpuWork != nullptr)
    {
        if (active) {
            ATrace_beginSection(name);
        }
    }

    ~CpuWorkScope()
    {
        if (active) {
            ATrace_endSection();
        }
    }

    CpuWorkScope(const CpuWorkScope&) = delete;
    CpuWorkScope& operator=(const CpuWorkScope&) = delete;

private:
    bool active;
};

inline void AddCpuWorkCount(CpuWorkCounter counter, std::size_t value = 1)
{
    if (activeCpuWork) {
        (*activeCpuWork)[static_cast<std::size_t>(counter)] += static_cast<std::int64_t>(value);
    }
}
#else
struct CpuWorkFrame {
    explicit CpuWorkFrame(bool) {}
};

struct CpuWorkScope {
    explicit CpuWorkScope(const char*, bool = true) {}
};

inline void AddCpuWorkCount(CpuWorkCounter, std::size_t = 1) {}
#endif
