#version 450
layout(set = 2, binding = 0) uniform sampler2D albedo;
layout(location = 0) in vec2 uv;
layout(std140, set = 3, binding = 0) uniform ShadowMaterial {
    vec4 uvTransform;
    vec4 alpha;
};

void main()
{
    vec2 point = uv * uvTransform.xy + uvTransform.zw;
    if (alpha.x >= 0 && texture(albedo, vec2(point.x, 1.0 - point.y)).a * alpha.y < alpha.x) discard;
}
