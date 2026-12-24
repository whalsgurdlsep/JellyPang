#pragma once

#include "MobileGraphics.h"

namespace StageTen {
class AndroidPerformancePolicy {
public:
    GraphicsSettings Applied() const { return applied; }

    void SetPreference(GraphicsSettings settings, bool automaticAdjustment = false)
    {
        automatic = automaticAdjustment;
        preferred = settings;
        applied = settings;
        ResetMeasurements();
    }

    void ApplyThermalStatus(int thermalStatus)
    {
        if (automatic && thermalStatus >= severeThermalStatus) {
            applied = {60, 30};
            ResetMeasurements();
        }
    }

    void ObserveFrame(double seconds, int thermalStatus)
    {
        if (!automatic) {
            return;
        }
        if (thermalStatus >= severeThermalStatus || seconds <= 0 || seconds > 0.25) {
            ResetMeasurements();
            return;
        }
        windowSeconds += seconds;
        ++frames;
        if (windowSeconds < sampleWindowSeconds) {
            return;
        }

        const double measuredFps = frames / windowSeconds;
        if (measuredFps < applied.frameLimit * 0.88) {
            ReduceCost();
            stableSeconds = 0;
        } else if (thermalStatus <= lightThermalStatus && measuredFps >= applied.frameLimit * 0.95) {
            stableSeconds += windowSeconds;
            if (stableSeconds >= recoverySeconds) {
                RestoreQuality();
                stableSeconds = 0;
            }
        } else {
            stableSeconds = 0;
        }
        windowSeconds = 0;
        frames = 0;
    }

    void ResetMeasurements()
    {
        windowSeconds = 0;
        stableSeconds = 0;
        frames = 0;
    }

private:
    void ReduceCost()
    {
        if (applied.frameLimit > 60) {
            applied.frameLimit = 60;
        } else if (applied.scalePercent > 60) {
            applied.scalePercent -= 20;
        } else {
            applied.frameLimit = 30;
        }
    }

    void RestoreQuality()
    {
        if (applied.frameLimit == 30 && preferred.frameLimit > 30) {
            applied.frameLimit = 60;
        } else if (applied.scalePercent < preferred.scalePercent) {
            applied.scalePercent += 20;
        } else {
            applied.frameLimit = preferred.frameLimit;
        }
    }

    // PowerManager.OnThermalStatusChangedListener status codes.
    static constexpr int lightThermalStatus = 1;
    static constexpr int severeThermalStatus = 3;
    static constexpr double sampleWindowSeconds = 2;
    static constexpr double recoverySeconds = 12;
    GraphicsSettings preferred, applied;
    bool automatic = false;
    double windowSeconds = 0, stableSeconds = 0;
    int frames = 0;
};
}
