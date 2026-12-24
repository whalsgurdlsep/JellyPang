#version 450
layout(set = 2, binding = 0) uniform sampler2D sceneTexture;
layout(set = 2, binding = 1) uniform sampler2D minimapTexture;
layout(set = 2, binding = 2) uniform sampler2D maskTexture;
layout(set = 2, binding = 3) uniform sampler2D bloomTexture;
layout(location = 0) in vec2 uv;
layout(location = 0) out vec4 color;
layout(std140, set = 3, binding = 0) uniform Composite {
    vec4 screenSettings;
    vec4 mapPixels;
    vec4 mapContent;
    vec4 mapUv;
    vec4 maskUv;
    vec4 mapRotation;
    vec4 vignette;
    vec4 vignetteColor;
    vec4 bloom;
};

vec3 neutralCurve(vec3 value)
{
    return (value * (0.2 * value + 0.24 * 0.29) + 0.272 * 0.02) /
        (value * (0.2 * value + 0.29) + 0.272 * 0.3) - 0.02 / 0.3;
}

vec3 encode(vec3 value)
{
    value = max(vec3(0.0), value);
    return mix(value * 12.92, 1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055, greaterThan(value, vec3(0.0031308)));
}

void main()
{
    vec2 imageUv = vec2(uv.x, 1.0 - uv.y);
    vec3 scene = texture(sceneTexture, imageUv).rgb;
    if (bloom.y > 0.0) {
        scene += texture(bloomTexture, imageUv).rgb * bloom.y;
    }
    if (vignette.z > 0.0) {
        vec2 offset = abs(uv - vignette.xy) * vignette.z;
        offset.x *= vignetteColor.w;
        scene *= mix(vignetteColor.rgb, vec3(1), pow(clamp(1.0 - dot(offset, offset), 0.0, 1.0), vignette.w));
    }
    if (screenSettings.z > 0.0) {
        vec3 whiteScale = 1.0 / neutralCurve(vec3(5.3));
        scene = neutralCurve(max(scene, vec3(0)) * whiteScale) * whiteScale;
    }
    if (mapRotation.z > 0.0) {
        vec2 offset = uv * screenSettings.xy - mapPixels.xy;
        vec2 rotated = vec2(dot(offset, mapRotation.xy), dot(offset, vec2(-mapRotation.y, mapRotation.x)));
        vec2 local = rotated / mapPixels.zw + 0.5;
        vec2 content = (rotated - mapContent.xy) / mapContent.zw + 0.5;
        if (all(greaterThanEqual(local, vec2(0))) && all(lessThanEqual(local, vec2(1))) &&
            all(greaterThanEqual(content, vec2(0))) && all(lessThanEqual(content, vec2(1)))) {
            vec2 maskPoint = mix(maskUv.xy, maskUv.zw, local);
            float mask = mapRotation.w > 0.0 ? step(0.001, texture(maskTexture, vec2(maskPoint.x, 1.0 - maskPoint.y)).a) : 1.0;
            vec2 mapPoint = mapUv.xy + content * mapUv.zw;
            scene = mix(scene, texture(minimapTexture, vec2(mapPoint.x, 1.0 - mapPoint.y)).rgb, mask);
        }
    }
    color = vec4(screenSettings.w > 0.0 ? encode(scene) : max(scene, vec3(0.0)), 1.0);
}

