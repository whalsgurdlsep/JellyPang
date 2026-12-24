#include "AndroidProfiler.h"

#include <jni.h>

#if JELLYGAME_DEBUG_PROFILER
#include <SDL3/SDL_log.h>
#include <SDL3/SDL_timer.h>

#include <atomic>
#include <iomanip>
#include <locale>
#include <mutex>
#include <sstream>
#include <string>

namespace {
std::atomic_bool requested{false};
std::mutex snapshotMutex;
std::string snapshot = "Waiting for the first frame";
}

double ProfileNow()
{
    return static_cast<double>(SDL_GetTicksNS()) / 1'000'000'000;
}

void AndroidProfiler::Open(const std::filesystem::path& directory)
{
    csv.imbue(std::locale::classic());
    csv.open(directory / "frame-profile.csv", std::ios::trunc);
    csv << "kind,stage,frame,duration_ms,game_ms,render_cpu_ms,swap_wait_ms,fixed_steps\n"
        << std::fixed << std::setprecision(3);
    onlineCsv.imbue(std::locale::classic());
    onlineCsv.open(directory / "online-profile.csv", std::ios::trunc);
    onlineCsv << "frame,segment,mode,role,route,tick,snapshots,arrival_ms,queue_ms\n"
        << std::fixed << std::setprecision(3);
#if JELLYGAME_PROFILE_DETAILS
    details.imbue(std::locale::classic());
    details.open(directory / "profile-details.csv", std::ios::trunc);
    details << "scenario,frame,phase,calls,duration_ms\n" << std::fixed << std::setprecision(4);
#endif
}

#if JELLYGAME_PROFILE_DETAILS
void AndroidProfiler::WriteDetails(const char* scenario, std::size_t frame, const ProfileMeasurements& measurements)
{
    if (!details) {
        return;
    }
    for (std::size_t index = 0; index < measurements.size(); ++index) {
        const auto& sample = measurements[index];
        if (sample.calls > 0) {
            details << scenario << ',' << frame << ',' << profileNames[index] << ',' << sample.calls << ','
                << sample.milliseconds << '\n';
        }
    }
}
#endif

void AndroidProfiler::StageDetails(const char* scenario, const ProfileMeasurements& measurements)
{
#if JELLYGAME_PROFILE_DETAILS
    WriteDetails(scenario, 0, measurements);
    details.flush();
#endif
}

void AndroidProfiler::Stage(const char* name, double seconds)
{
    if (csv) {
        csv << "load," << name << ",," << seconds * 1000 << ",,,,\n";
        csv.flush();
    }
}

void AndroidProfiler::BeginLoading(double seconds)
{
    loadingSeconds = seconds;
}

void AndroidProfiler::BeginFrame()
{
    const bool enabled = requested.load(std::memory_order_relaxed);
    if (enabled != collecting) {
        ResetFrame();
        recent = {};
        nextPublishSeconds = 0;
        collecting = enabled;
    }
    if (collecting) {
        frameSeconds = ProfileNow();
    }
}

void AndroidProfiler::ResetFrame()
{
    if (previousSeconds > 0 && csv) {
        csv.flush();
        onlineCsv.flush();
#if JELLYGAME_PROFILE_DETAILS
        details.flush();
#endif
    }
    previousSeconds = 0;
    frameSeconds = 0;
}

void AndroidProfiler::Presented(bool playing, double seconds)
{
    // Submission is the earliest app-side confirmation. It precedes display scanout.
    if (firstTitleMs == 0) {
        firstTitleMs = (seconds - startSeconds) * 1000;
        Stage("first_title", seconds - startSeconds);
    }
    if (playing && loadingSeconds > 0) {
        const double duration = seconds - loadingSeconds;
        if (firstGameMs == 0) {
            firstGameMs = duration * 1000;
            Stage("first_game", duration);
        } else {
            retryMs = duration * 1000;
            Stage("retry_game", duration);
        }
        loadingSeconds = 0;
    }
}

void AndroidProfiler::EndFrame(double gameMs, double renderCpuMs, double swapWaitMs, std::size_t steps,
    const ProfileMeasurements& measurements, const char* scenario, const OnlineFrameSample& online)
{
    if (frameSeconds == 0) {
        return;
    }
    // Time the current frame from its loop entry to the next entry. Its CPU phases
    // therefore belong to the previous entry when the next interval becomes known.
    const double frameMs = (frameSeconds - previousSeconds) * 1000;
    if (previousSeconds == 0) {
        ++segment;
        recent = {};
    }
    if (previousSeconds > 0 && frameMs > 0) {
        previousSample.frameMs = frameMs;
        recent.Add(previousSample);
        if (csv) {
            csv << "frame,game," << ++sequence << ',' << frameMs << ',' << previousSample.gameMs << ','
                << previousSample.renderCpuMs << ',' << previousSample.swapWaitMs << ','
                << previousSample.fixedSteps << '\n';
            if (!previousOnline.mode.empty() && onlineCsv) {
                // Keep the tick and receive times aligned with the preceding frame's CPU measurements.
                const auto& receipt = previousOnline.receipt;
                const char* route = receipt.route == StageFive::Route::Direct ? "direct" :
                    receipt.route == StageFive::Route::Relay ? "relay" : "";
                onlineCsv << sequence << ',' << segment << ',' << previousOnline.mode << ','
                    << (previousOnline.host ? "host" : "guest") << ',' << route << ',' << previousOnline.tick
                    << ',' << receipt.count << ',';
                if (receipt.count) {
                    using Milliseconds = std::chrono::duration<double, std::milli>;
                    onlineCsv << Milliseconds(receipt.received.time_since_epoch()).count() << ','
                        << Milliseconds(receipt.queued).count();
                } else {
                    onlineCsv << ',';
                }
                onlineCsv << '\n';
            }
#if JELLYGAME_PROFILE_DETAILS
            WriteDetails(previousScenario, sequence, previousDetails);
#endif
        }
    }
    previousSeconds = frameSeconds;
    previousOnline = online;
    previousSample = {0, gameMs, renderCpuMs, swapWaitMs, steps};
#if JELLYGAME_PROFILE_DETAILS
    previousDetails = measurements;
    previousScenario = scenario;
#endif
}

void AndroidProfiler::Publish(bool playing, double seconds)
{
    if (!collecting || seconds < nextPublishSeconds) {
        return;
    }
    nextPublishSeconds = seconds + 0.25;
    if (csv) {
        csv.flush();
        onlineCsv.flush();
    }
#if JELLYGAME_PROFILE_DETAILS
    details.flush();
#endif
    const auto stats = recent.Summarize();
    std::ostringstream line;
    line.imbue(std::locale::classic());
    line << std::fixed << std::setprecision(1);
    if (playing && stats.count > 0) {
        line << stats.fps << " FPS  |  " << stats.averageMs << " ms/frame\n"
             << "P95 " << stats.p95Ms << "  Max " << stats.maxMs << " ms  (>33.3 ms "
             << stats.slowFrames << '/' << stats.count << ")\n"
             << "Game " << stats.gameMs << "  Render CPU " << stats.renderCpuMs
             << "  Swap wait " << stats.swapWaitMs << " ms\n";
        if (!previousOnline.mode.empty()) {
            line << previousOnline.mode << (previousOnline.host ? " HOST" : " GUEST") << " tick " << previousOnline.tick;
            if (!previousOnline.host) {
                line << " states " << previousOnline.receipt.count;
            }
            line << '\n';
        } else {
            line << "Fixed steps/frame " << stats.fixedSteps << '\n';
        }
    } else {
        line << "Collecting frame timings during gameplay\n";
    }
    const auto loadingTime = [&](const char* label, double milliseconds) {
        line << label << ' ';
        if (milliseconds > 0) {
            line << milliseconds / 1000 << " s";
        } else {
            line << "--";
        }
    };
    loadingTime("Title", firstTitleMs);
    line << "  ";
    loadingTime("First game", firstGameMs);
    line << "  ";
    loadingTime("Retry", retryMs);
    if (!csv) {
        line << "\nCSV unavailable";
    }
    {
        std::lock_guard<std::mutex> lock(snapshotMutex);
        snapshot = line.str();
    }
}
#endif

extern "C" JNIEXPORT jboolean JNICALL Java_com_jellygame_stage7_JellyGameActivity_isProfilerAvailable(JNIEnv*, jclass)
{
    return JELLYGAME_DEBUG_PROFILER ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT void JNICALL Java_com_jellygame_stage7_JellyGameActivity_setProfilerEnabled(
    JNIEnv*, jclass, jboolean enabled)
{
#if JELLYGAME_DEBUG_PROFILER
    requested.store(enabled == JNI_TRUE, std::memory_order_relaxed);
    SDL_Log("STAGE10 profiler enabled=%d", enabled == JNI_TRUE);
#endif
}

extern "C" JNIEXPORT jstring JNICALL Java_com_jellygame_stage7_JellyGameActivity_readProfilerSnapshot(JNIEnv* env, jclass)
{
#if JELLYGAME_DEBUG_PROFILER
    std::lock_guard<std::mutex> lock(snapshotMutex);
    return env->NewStringUTF(snapshot.c_str());
#else
    return env->NewStringUTF("");
#endif
}
