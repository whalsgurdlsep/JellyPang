#version 450
layout(set = 2, binding = 0) uniform sampler2D image;
layout(location = 0) in vec2 uv;
layout(location = 0) out vec4 color;
layout(std140, set = 3, binding = 0) uniform Sprite {
    vec4 tint;
    vec4 params;
    vec4 artworkRect;
};

vec3 linearize(vec3 value)
{
    return mix(value / 12.92, pow((value + 0.055) / 1.055, vec3(2.4)), greaterThan(value, vec3(0.04045)));
}

void main()
{
    float alpha = 1.0;
    float radius = length(uv - 0.5);
    int kind = int(params.x);
    if (kind == 4) {
        vec2 glyphUv = artworkRect.xy + uv * artworkRect.zw;
        float distanceValue = texture(image, vec2(glyphUv.x, 1.0 - glyphUv.y)).a;
        float edge = max(fwidth(distanceValue) * 0.5, 0.006);
        color = vec4(tint.rgb, tint.a * smoothstep(0.5 - edge, 0.5 + edge, distanceValue));
        return;
    }
    if (kind == 1 || kind == 2) {
        float edge = max(fwidth(radius), 0.001);
        alpha = 1.0 - smoothstep(0.5 - edge, 0.5, radius);
        if (kind == 2) alpha *= smoothstep(0.42 - edge, 0.42, radius);
    } else if (kind == 3) {
        vec2 point = uv - 0.5;
        vec2 direction = artworkRect.xy;
        float x = abs(dot(point, vec2(direction.y, -direction.x)));
        float y = dot(point, direction) + 0.5;
        alpha = float((y >= 0.0 && y < 0.5 && x < 0.14) || (y >= 0.5 && x <= (1.0 - y) * 0.95));
        color = vec4(params.y > 0 ? linearize(tint.rgb) : tint.rgb, tint.a * alpha);
        return;
    }
    vec2 artworkUv = (uv - artworkRect.xy) / artworkRect.zw;
    if (params.z > 0.0) {
        vec2 inset = vec2(params.z) / vec2(textureSize(image, 0));
        artworkUv = clamp(artworkUv, inset, 1.0 - inset);
    }
    vec4 source = texture(image, vec2(artworkUv.x, 1.0 - artworkUv.y)) * tint;
    color = vec4(params.y > 0 ? linearize(source.rgb) : source.rgb, source.a * alpha);
}
