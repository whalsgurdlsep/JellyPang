#version 450
layout(set = 2, binding = 0) uniform sampler2D albedo;
layout(location = 0) in vec2 uv;
layout(location = 1) in vec3 worldPosition;
layout(location = 2) in vec3 worldNormal;
layout(location = 0) out vec4 color;
layout(std140, set = 3, binding = 0) uniform Camera {
    vec4 eye;
    vec4 forward;
    vec4 light;
};
layout(std140, set = 3, binding = 1) uniform Lighting {
    vec4 survivalTint;
    vec4 survivalTile;
    vec4 survivalDiscs[32];
};
#define SURVIVAL_SURFACE
#include "Survival.glsl"

void main()
{
    vec3 sampled = texture(albedo, vec2(uv.x, 1.0 - uv.y)).rgb;
    color = vec4(survivalSurface(sampled, worldPosition, worldNormal, light.xyz, eye.xyz, forward.xyz), 1.0);
}
