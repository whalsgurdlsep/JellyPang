#version 450
#include "Paint.glsl"
layout(set = 2, binding = 0) uniform sampler2D albedo;
layout(set = 2, binding = 1) uniform sampler2D normalMap;
layout(set = 2, binding = 2) uniform samplerCube skyMap;
layout(set = 2, binding = 3) uniform sampler2D shadowMap;
layout(location = 0) in vec2 uv;
layout(location = 1) in vec3 worldPosition;
layout(location = 2) in vec3 worldNormal;
layout(location = 3) in vec4 worldTangent;
layout(location = 0) out vec4 color;
layout(std140, set = 3, binding = 0) uniform Camera {
    mat4 lightProjection;
    mat4 skyRotation;
    vec4 cameraPosition;
    vec4 cameraForward;
    vec4 lightDirection;
    vec4 lightColor;
    vec4 ambientSky;
    vec4 ambientGround;
    vec4 skyMultiplier;
    vec4 ambientProbe[7];
};
layout(std140, set = 3, binding = 1) uniform Material {
    vec4 base;
    vec4 second;
    vec4 fresnel;
    vec4 reflectColor;
    vec4 emission;
    vec4 uvTransform;
    vec4 shader;
    vec4 reflection;
    vec4 brightness;
    vec4 surface;
};

vec3 ambient(vec3 n)
{
    vec4 d = vec4(n.x, n.y, -n.z, 1.0);
    vec4 quadratic = d.xyzz * d.yzzx;
    vec3 first = vec3(dot(ambientProbe[0], d), dot(ambientProbe[1], d), dot(ambientProbe[2], d));
    vec3 next = vec3(dot(ambientProbe[3], quadratic), dot(ambientProbe[4], quadratic), dot(ambientProbe[5], quadratic));
    return max(vec3(0.0), first + next + ambientProbe[6].rgb * (d.x * d.x - d.y * d.y)) +
        mix(ambientGround.rgb, ambientSky.rgb, n.y * 0.5 + 0.5);
}

float shade(vec3 normal)
{
    if (surface.w == 0.0 || lightDirection.w == 0.0) return 1.0;
    vec4 clip = lightProjection * vec4(worldPosition, 1.0);
    vec3 point = clip.xyz / clip.w;
    vec2 shadowUv = vec2(point.x, -point.y) * 0.5 + 0.5;
    if (any(lessThan(shadowUv, vec2(0))) || any(greaterThan(shadowUv, vec2(1))) ||
        point.z < 0 || point.z > 1) return 1.0;
    float bias = mix(0.0004, 0.0017, 1.0 - abs(dot(normal, lightDirection.xyz)));
    vec2 stepSize = 1.0 / vec2(textureSize(shadowMap, 0));
    float visible = 0;
    for (int x = -1; x <= 1; x++) {
        for (int y = -1; y <= 1; y++) {
            visible += float(point.z - bias <= texture(shadowMap, shadowUv + vec2(x, y) * stepSize).r);
        }
    }
    return mix(1.0, visible / 9.0, lightDirection.w);
}

void main()
{
    vec2 sampleUv = uv * uvTransform.xy + uvTransform.zw;
    vec2 imageUv = vec2(sampleUv.x, 1.0 - sampleUv.y);
    vec4 texel = texture(albedo, imageUv);
    vec4 source = texel * base;
    if (shader.y >= 0.0 && source.a < shader.y) discard;
    int kind = int(shader.x);
    if (kind == paintMarkerKind) {
        color = vec4(base.rgb, 1.0);
        return;
    }
    if (kind == paintJellyKind) {
        color = vec4(paintJelly(base.rgb, texel.rgb, worldNormal, lightDirection.xyz,
            cameraPosition.xyz - worldPosition), 1.0);
        return;
    }
    if (kind == 5) {
        color = vec4(source.rgb, shader.z > 0 ? source.a : 1.0);
        return;
    }
    vec3 n = normalize(worldNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 viewDirection = cameraPosition.w > 0 ? -cameraForward.xyz : normalize(cameraPosition.xyz - worldPosition);
    vec3 graphEmission = vec3(0);
    if (kind == 1 || kind == 2) {
        vec3 inverseTexture = 1.0 - texel.rgb;
        vec3 main = kind == 1 ? mix(base.rgb, second.rgb * inverseTexture, inverseTexture - brightness.y) : source.rgb;
        float rim = pow(1.0 - clamp(dot(n, viewDirection), 0.0, 1.0), max(0.001, shader.w));
        float highlight = clamp((dot(reflect(viewDirection, n), lightDirection.xyz) - reflection.x + reflection.y)
            * reflection.z, 0.0, 1.0);
        vec3 jelly = mix(mix(main, fresnel.rgb, rim), reflectColor.rgb * highlight, highlight);
        if (kind == 1) {
            color = vec4(jelly, 1.0);
            return;
        }
        source.rgb = jelly;
        graphEmission = jelly * brightness.x;
    }
    if (kind == 3 || kind == 4) {
        vec2 wave = uv * max(abs(brightness.z), 1.0) * 24.0 + brightness.w * vec2(1.1, -1.3);
        vec3 ripple = vec3(cos(wave.x + sin(wave.y)), 0, sin(wave.y + cos(wave.x)));
        n = normalize(n + ripple * clamp(reflection.w, 0.025, 1.0) * 0.10);
        if (kind == 4) {
            source = mix(base, second, 0.55 + 0.12 * sin(wave.x) * cos(wave.y));
        }
    } else if (surface.z != 0.0) {
        vec2 xy = (texture(normalMap, imageUv).xy * 2.0 - 1.0) * reflection.w;
        vec3 tangent = worldTangent.xyz - n * dot(n, worldTangent.xyz);
        if (dot(tangent, tangent) > 1e-7) {
            tangent = normalize(tangent);
            n = normalize(mat3(tangent, cross(n, tangent) * worldTangent.w, n) *
                vec3(xy, sqrt(max(0.02, 1.0 - dot(xy, xy)))));
        }
    }
    float metal = clamp(surface.x, 0.0, 1.0);
    float gloss = clamp(surface.y, 0.0, 1.0);
    float roughness = max(0.015, (1.0 - gloss) * (1.0 - gloss));
    float rough2 = roughness * roughness;
    vec3 halfVector = normalize(viewDirection + lightDirection.xyz);
    float nl = max(dot(n, lightDirection.xyz), 0.0);
    float nh = max(dot(n, halfVector), 0.0);
    float lh = max(dot(lightDirection.xyz, halfVector), 0.0);
    float denominator = nh * nh * (rough2 - 1.0) + 1.00001;
    float specular = min(30.0, rough2 / (denominator * denominator * max(0.1, lh * lh) * (roughness * 4.0 + 2.0)));
    vec3 spec = mix(vec3(0.04), source.rgb, metal);
    vec3 diffuse = source.rgb * (1.0 - metal) * 0.96;
    vec3 ray = reflect(-viewDirection, n);
    vec3 environment = texture(skyMap, (skyRotation * vec4(ray.x, ray.y, -ray.z, 0)).xyz).rgb * skyMultiplier.rgb;
    float rim = pow(1.0 - clamp(dot(n, viewDirection), 0.0, 1.0), 4.0);
    vec3 indirect = diffuse * ambient(n) + environment * mix(spec, vec3(gloss + metal * 0.96 + 0.04), rim) / (1.0 + rough2);
    vec3 lit = (diffuse + spec * specular) * lightColor.rgb * nl * shade(n) + indirect + graphEmission + emission.rgb;
    if (kind == 6) {
        lit += fresnel.rgb * pow(1.0 - clamp(dot(n, viewDirection), 0.0, 1.0), max(0.001, shader.w));
    }
    color = vec4(lit, shader.z > 0 ? source.a : 1.0);
}
