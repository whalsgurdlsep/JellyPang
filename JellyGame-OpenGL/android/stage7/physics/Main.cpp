#include "ProbePhysics.h"

#include <cstdio>
#include <exception>

int main()
{
    try {
        const auto result = VerifyProbePhysics();
        std::printf("STAGE7 physics Jolt x=%.5f stairs=%.5f ramp=%.5f trigger_enter=%d trigger_exit=%d scale_frames=%d\n",
            result.finalX, result.stepHeight, result.rampHeight, result.triggerEnters, result.triggerExits,
            result.scaleContactFrames);
        return result.finalX > 7.0f && result.stepHeight > 0.20f && result.rampHeight > 0.30f &&
            result.triggerEnters == 1 && result.triggerExits == 1 && result.scaleContactFrames > 0 ? 0 : 1;
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
        return 1;
    }
}
