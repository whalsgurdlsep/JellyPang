#pragma once

#include <cstdint>

namespace StageTen {
struct GraphicsSettings {
    int scalePercent = 80;
    int frameLimit = 60;

    static constexpr GraphicsSettings FromValues(int scalePercent, int frameLimit)
    {
        return {scalePercent == 60 || scalePercent == 100 ? scalePercent : 80,
            frameLimit == 30 || frameLimit == 120 ? frameLimit : 60};
    }

    // Keep the legacy scale/FPS digits and publish all preferences in one atomic update.
    static constexpr int automaticFlag = 1 << 17;

    constexpr int Packed(bool automatic = false) const
    {
        return (scalePercent * 1000 + frameLimit) | (automatic ? automaticFlag : 0);
    }

    static constexpr bool Automatic(int value)
    {
        return (value & automaticFlag) != 0;
    }

    static constexpr GraphicsSettings FromPacked(int value)
    {
        value &= ~automaticFlag;
        return FromValues(value / 1000, value % 1000);
    }
};

class FrameLimiter {
public:
    std::uint64_t Remaining(std::uint64_t now) const
    {
        return deadline > now ? deadline - now : 0;
    }

    void BeginFrame(std::uint64_t now, GraphicsSettings settings)
    {
        const auto framesPerSecond = static_cast<std::uint64_t>(settings.frameLimit);
        const auto framePeriod = (1'000'000'000 + framesPerSecond - 1) / framesPerSecond;
        // Carry the scheduled phase across short wake-up delays. Drop it after a missed period.
        if (period != framePeriod || deadline == 0 || now < deadline || now - deadline >= framePeriod) {
            deadline = now;
            period = framePeriod;
        }
        deadline += framePeriod;
    }

    void Reset() { deadline = 0; }

private:
    std::uint64_t deadline = 0;
    std::uint64_t period = 0;
};
}
