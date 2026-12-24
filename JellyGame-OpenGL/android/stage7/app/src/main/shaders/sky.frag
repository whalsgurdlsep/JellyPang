#version 450
layout(set = 2, binding = 0) uniform samplerCube skyMap;
layout(location = 0) in vec2 uv;
layout(location = 0) out vec4 color;
layout(std140, set = 3, binding = 0) uniform Sky {
    mat4 inverseView;
    mat4 rotation;
    vec4 multiplier;
    vec4 projection;
    vec4 arena;
};

#include "Survival.glsl"

void main()
{
    if (projection.z > 0.0) {
        color = vec4(survivalSky(uv, inverseView, arena.xy, arena.z, arena.w), 1.0);
        return;
    }
    vec2 screen = uv * 2.0 - 1.0;
    vec3 ray = normalize((inverseView * vec4(screen * projection.xy, -1.0, 0)).xyz);
    color = vec4(texture(skyMap, (rotation * vec4(ray.x, ray.y, -ray.z, 0)).xyz).rgb * multiplier.rgb, 1.0);
}
