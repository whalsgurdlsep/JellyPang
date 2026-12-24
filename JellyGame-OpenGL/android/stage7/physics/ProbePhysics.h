#pragma once

struct ProbePhysicsResult {
    float finalX;
    float stepHeight;
    float rampHeight;
    int triggerEnters;
    int triggerExits;
    int scaleContactFrames;
};

ProbePhysicsResult VerifyProbePhysics();

