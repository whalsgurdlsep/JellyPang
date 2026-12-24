#version 450
layout(set = 2, binding = 0) uniform sampler2D sceneTexture;
layout(std140, set = 3, binding = 0) uniform BloomSettings {
    vec4 bloom;
};
layout(location = 0) in vec2 uv;
layout(location = 0) out vec4 color;

void main()
{
    vec2 imageUv = vec2(uv.x, 1.0 - uv.y);
    vec2 radius = (2.0 + bloom.z * 6.0) / vec2(textureSize(sceneTexture, 0));
    vec3 glow = vec3(0);
    for (int x = -1; x <= 1; ++x) {
        for (int y = -1; y <= 1; ++y) {
            vec3 texel = texture(sceneTexture, imageUv + vec2(x, y) * radius).rgb;
            float strength = max(max(texel.r, texel.g), texel.b);
            glow += texel * max(0.0, strength - bloom.x) / max(strength, 0.001);
        }
    }
    color = vec4(glow / 9.0, 1.0);
}
