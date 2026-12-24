#pragma once

#include "ProfileScope.h"
#include "OnlineMatch.h"

#include <cstddef>
#include <filesystem>
#include <string>

#if JELLYGAME_DEBUG_PROFILER
#include "FrameProfiler.h"

#include <fstream>
#endif

struct OnlineFrameSample {
    std::string mode;
    StageFive::Counter tick = 0;
    bool host = false;
    StageFive::SnapshotReceipt receipt;
};

class AndroidProfiler {
public:
#if JELLYGAME_DEBUG_PROFILER
    explicit AndroidProfiler(double startSeconds) : startSeconds(startSeconds) {}
    void Open(const std::filesystem::path& directory);
    void Stage(const char* name, double seconds);
    void BeginLoading(double seconds);
    void BeginFrame();
    void ResetFrame();
    void Presented(bool playing, double seconds);
    void EndFrame(double gameMs, double renderCpuMs, double swapWaitMs, std::size_t steps,
        const ProfileMeasurements& measurements, const char* scenario, const OnlineFrameSample& online);
    void StageDetails(const char* scenario, const ProfileMeasurements& measurements);
    void Publish(bool playing, double seconds);
    bool Collecting() const { return collecting; }

private:
    FrameProfiler recent;
    FrameSample previousSample;
    OnlineFrameSample previousOnline;
    std::ofstream csv;
    std::ofstream onlineCsv;
    std::size_t segment = 0;
    double startSeconds;
    double firstTitleMs = 0;
    double loadingSeconds = 0;
    double firstGameMs = 0;
    double retryMs = 0;
    double frameSeconds = 0;
    double previousSeconds = 0;
    double nextPublishSeconds = 0;
    std::size_t sequence = 0;
    bool collecting = false;
#if JELLYGAME_PROFILE_DETAILS
    void WriteDetails(const char* scenario, std::size_t frame, const ProfileMeasurements& measurements);
    std::ofstream details;
    ProfileMeasurements previousDetails{};
    const char* previousScenario = nullptr;
#endif
#else
    explicit AndroidProfiler(double) {}
    void Open(const std::filesystem::path&) {}
    void Stage(const char*, double) {}
    void BeginLoading(double) {}
    void BeginFrame() {}
    void ResetFrame() {}
    void Presented(bool, double) {}
    void EndFrame(double, double, double, std::size_t, const ProfileMeasurements&, const char*, const OnlineFrameSample&) {}
    void StageDetails(const char*, const ProfileMeasurements&) {}
    void Publish(bool, double) {}
    constexpr bool Collecting() const { return false; }
#endif
};

#if JELLYGAME_DEBUG_PROFILER
double ProfileNow();
#else
inline constexpr double ProfileNow() { return 0; }
#endif
