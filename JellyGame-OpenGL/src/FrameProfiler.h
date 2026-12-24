#pragma once

#include <algorithm>
#include <array>
#include <cstddef>

struct FrameSample {
    double frameMs = 0;
    double gameMs = 0;
    double renderCpuMs = 0;
    double swapWaitMs = 0;
    std::size_t fixedSteps = 0;
};

struct FrameStats {
    std::size_t count = 0;
    double fps = 0;
    double averageMs = 0;
    double p95Ms = 0;
    double maxMs = 0;
    double gameMs = 0;
    double renderCpuMs = 0;
    double swapWaitMs = 0;
    double fixedSteps = 0;
    std::size_t slowFrames = 0;
};

class FrameProfiler {
public:
    static constexpr std::size_t capacity = 240;

    void Add(const FrameSample& sample)
    {
        samples[next] = sample;
        next = (next + 1) % capacity;
        count = std::min(count + 1, capacity);
    }

    FrameStats Summarize() const
    {
        FrameStats stats;
        if (count == 0) {
            return stats;
        }
        stats.count = count;
        std::array<double, capacity> frameTimes;
        for (std::size_t index = 0; index < count; ++index) {
            const auto& sample = samples[index];
            frameTimes[index] = sample.frameMs;
            stats.averageMs += sample.frameMs;
            stats.gameMs += sample.gameMs;
            stats.renderCpuMs += sample.renderCpuMs;
            stats.swapWaitMs += sample.swapWaitMs;
            stats.fixedSteps += sample.fixedSteps;
            stats.slowFrames += sample.frameMs > (1000.0 / 30.0);
        }
        std::sort(frameTimes.begin(), frameTimes.begin() + count);
        stats.p95Ms = frameTimes[(95 * count + 99) / 100 - 1];
        stats.maxMs = frameTimes[count - 1];
        stats.averageMs /= count;
        stats.fps = 1000.0 / stats.averageMs;
        stats.gameMs /= count;
        stats.renderCpuMs /= count;
        stats.swapWaitMs /= count;
        stats.fixedSteps /= count;
        return stats;
    }

private:
    std::array<FrameSample, capacity> samples{};
    std::size_t count = 0;
    std::size_t next = 0;
};
