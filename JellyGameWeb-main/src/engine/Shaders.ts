export const SCREEN_VERT = `#version 300 es
precision highp float;
out vec2 uv;
void main()
{
    vec2 triangle = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    uv = triangle;
    gl_Position = vec4(triangle * 2.0 - 1.0, 0.0, 1.0);
}`;

export const SKY_VERT = `#version 300 es
precision highp float;
out vec2 uv;
void main()
{
    vec2 triangle = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    uv = triangle;
    gl_Position = vec4(triangle * 2.0 - 1.0, 1.0, 1.0);
}`;

const NOISE_GLSL = `
vec2 noiseDirection(vec2 p)
{
    vec2 q = mod(p, 289.0);
    float x = mod((34.0 * q.x + 1.0) * q.x, 289.0) + q.y;
    x = mod((34.0 * x + 1.0) * x, 289.0);
    x = fract(x / 41.0) * 2.0 - 1.0;
    return normalize(vec2(x - floor(x + 0.5), abs(x) - 0.5));
}
float gradientNoise(vec2 value)
{
    vec2 cell = floor(value), remainder = fract(value);
    vec2 t = remainder * remainder * remainder * (remainder * (remainder * 6.0 - 15.0) + 10.0);
    float bottom = mix(dot(noiseDirection(cell), remainder),
        dot(noiseDirection(cell + vec2(1.0, 0.0)), remainder - vec2(1.0, 0.0)), t.x);
    float top = mix(dot(noiseDirection(cell + vec2(0.0, 1.0)), remainder - vec2(0.0, 1.0)),
        dot(noiseDirection(cell + vec2(1.0)), remainder - vec2(1.0)), t.x);
    return mix(bottom, top, t.y) + 0.5;
}
`;

export const WORLD_VERT = `#version 300 es
precision highp float;
precision highp int;
${NOISE_GLSL}
layout(location=0) in vec3 position;
layout(location=1) in vec2 texcoord;
layout(location=2) in vec3 normal;
layout(location=3) in vec4 tangent;
uniform mat4 model, cameraView, viewProjection;
uniform mat3 normalMatrix;
uniform float handedness, sceneTime, displacement, swellSpeed, casterDepthBias, casterNormalBias;
uniform vec3 lightDirection;
uniform bool shadowPass;
uniform int surfaceKind;
out vec3 worldPosition, worldNormal;
out vec4 worldTangent;
out vec2 meshUv;
out float eyeDistance;
void main()
{
    vec3 local = position;
    if (surfaceKind == 4) {
        local.xz = (model * vec4(position, 1.0)).xz;
        local.y = displacement * gradientNoise(texcoord * 50.0 + vec2(sceneTime * swellSpeed / 100.0));
    }
    vec4 world = model * vec4(local, 1.0);
    meshUv = texcoord;
    worldPosition = world.xyz;
    vec3 rawN = normalMatrix * normal;
    worldNormal = dot(rawN, rawN) > 1e-8 ? normalize(rawN) : vec3(0.0, 1.0, 0.0);
    vec3 rawT = mat3(model) * tangent.xyz;
    worldTangent = vec4(dot(rawT, rawT) > 1e-8 ? normalize(rawT) : vec3(1.0, 0.0, 0.0), tangent.w * handedness);
    eyeDistance = -(cameraView * world).z;
    if (shadowPass) {
        world.xyz -= lightDirection * casterDepthBias +
            worldNormal * casterNormalBias * (1.0 - clamp(dot(worldNormal, lightDirection), 0.0, 1.0));
    }
    gl_Position = viewProjection * world;
}`;

export const WORLD_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DShadow;
${NOISE_GLSL}
in vec3 worldPosition, worldNormal;
in vec4 worldTangent;
in vec2 meshUv;
in float eyeDistance;
out vec4 color;

uniform sampler2D albedoMap, normalMap, metalMap, emissionMap, cameraDepth, occlusionMap;
uniform sampler2DShadow shadowMap;
uniform samplerCube skyMap;
uniform mat4 invProjection;
uniform int surfaceKind;
uniform bool shadowPass, receiveShadows, softShadows, transparentSurface;
uniform bool hasAlbedo, hasNormal, hasMetal, hasEmission, hasSky, alphaClip, hasOcclusion;
uniform vec2 uvScale, uvOffset, renderSize;
uniform vec4 baseColor, secondColor, fresnelColor, reflectColor, emissionColor;
uniform vec4 shallowColor, deepColor;
uniform float cutoff, normalStrength, metallic, smoothness, sceneTime, specSmoothnessFromAlpha, occlusionStrength;
uniform float fresnelPower, reflectIntensity, reflectionSmoothness, reflectionScale, textureBrightness, colorBrightness;
uniform float waveSpeed, liquidDepth, edgeDistortion, noiseScale, liquidTiling, liquidSpeed;
uniform float shadowStrength, shadowDistance;
uniform int shadowCount;
uniform mat4 lightViewProjection[4];
uniform vec4 shadowEnds, shadowSlopeBias;
uniform int dropShadowCount;
uniform vec4 dropShadows[40];
uniform vec2 dropShadowDirs[40];
uniform vec3 cameraPosition, cameraForward, lightDirection, lightColor, ambientSky, ambientGround, skyMultiplier;
uniform bool orthographicCamera, hasAmbientProbe;
uniform vec4 ambientProbe[7];
uniform float reflectionIntensity;
uniform mat3 skyRotation;

vec3 environment(vec3 ray, float lod)
{
    vec3 answer = mix(ambientGround, ambientSky, clamp(ray.y * 0.5 + 0.5, 0.0, 1.0));
    return hasSky ? textureLod(skyMap, skyRotation * vec3(ray.x, ray.y, -ray.z), lod).rgb * skyMultiplier : answer;
}

vec3 ambient(vec3 n)
{
    if (!hasAmbientProbe) {
        return mix(ambientGround, ambientSky, n.y * 0.5 + 0.5) + environment(n, 5.0) * 0.32;
    }
    vec4 d = vec4(n.x, n.y, -n.z, 1.0);
    vec4 quadratic = d.xyzz * d.yzzx;
    vec3 linear = vec3(dot(ambientProbe[0], d), dot(ambientProbe[1], d), dot(ambientProbe[2], d));
    vec3 second = vec3(dot(ambientProbe[3], quadratic), dot(ambientProbe[4], quadratic), dot(ambientProbe[5], quadratic));
    return max(vec3(0.0), linear + second + ambientProbe[6].rgb * (d.x * d.x - d.y * d.y));
}

float shadow()
{
    if (!receiveShadows || eyeDistance > shadowDistance) return 1.0;
    int split = 0;
    for (int i = 0; i < 3; ++i) {
        if (i < shadowCount - 1 && eyeDistance > shadowEnds[i]) ++split;
    }
    vec4 shadowPosition = lightViewProjection[0] * vec4(worldPosition, 1.0);
    if (split == 1) shadowPosition = lightViewProjection[1] * vec4(worldPosition, 1.0);
    else if (split == 2) shadowPosition = lightViewProjection[2] * vec4(worldPosition, 1.0);
    else if (split == 3) shadowPosition = lightViewProjection[3] * vec4(worldPosition, 1.0);

    vec3 uvz = shadowPosition.xyz / shadowPosition.w * 0.5 + 0.5;
    if (any(lessThan(uvz, vec3(0.0))) || any(greaterThan(uvz, vec3(1.0)))) return 1.0;
    vec2 atlasScale = shadowCount > 1 ? vec2(0.5) : vec2(1.0);
    vec2 atlasOffset = shadowCount > 1 ? vec2(float(split % 2), float(split / 2)) * 0.5 : vec2(0.0);
    vec2 stepSize = 1.0 / vec2(textureSize(shadowMap, 0));
    vec2 safeMin = atlasOffset + stepSize * 1.5, safeMax = atlasOffset + atlasScale - stepSize * 1.5;
    uvz.xy = clamp(uvz.xy * atlasScale + atlasOffset, safeMin, safeMax);
    float alignment = clamp(abs(dot(normalize(worldNormal), lightDirection)), 0.18, 1.0);
    float slopeBias = split == 0 ? shadowSlopeBias[0] : split == 1 ? shadowSlopeBias[1] : split == 2 ? shadowSlopeBias[2] : shadowSlopeBias[3];
    float receiverBias = slopeBias * (0.7 + sqrt(1.0 - alignment * alignment) / alignment);
    uvz.z -= receiverBias;
    float shade = 0.0;
    if (softShadows) {
        for (int x = -1; x <= 1; ++x) {
            for (int y = -1; y <= 1; ++y) {
                shade += texture(shadowMap, vec3(uvz.xy + vec2(float(x), float(y)) * stepSize, uvz.z));
            }
        }
        shade /= 9.0;
    } else {
        shade = texture(shadowMap, uvz);
    }
    return mix(1.0, shade, shadowStrength * (1.0 - smoothstep(shadowDistance * 0.9, shadowDistance, eyeDistance)));
}

float playerDropShadow(vec3 n)
{
    if (dropShadowCount <= 0 || surfaceKind == 1 || surfaceKind == 2 || surfaceKind == 5) return 0.0;
    float slopeMask = smoothstep(0.18, 0.52, n.y);
    if (slopeMask <= 0.001) return 0.0;

    float darken = 0.0;
    for (int i = 0; i < 40; ++i) {
        if (i >= dropShadowCount) break;
        vec4 c = dropShadows[i];
        float dy = c.y - worldPosition.y;
        float negTol = max(0.55, c.w * 0.55);
        float maxDrop = max(18.0, c.w * 10.0);
        if (dy < -negTol || dy > maxDrop) continue;

        float h = max(0.0, dy - c.w * 0.12);
        float jumpT = clamp(h / max(4.5, c.w * 2.8), 0.0, 1.0);
        float r = c.w * mix(1.0, 0.58, jumpT);
        vec2 d = worldPosition.xz - c.xz;
        vec2 right = dropShadowDirs[i];
        vec2 fwd = vec2(-right.y, right.x);
        vec2 ed = vec2(dot(d, right) / (r * 1.18), dot(d, fwd) / (r * 0.80));
        float distSq = dot(ed, ed);
        if (distSq >= 1.0) continue;

        float dist = sqrt(distSq);
        float radial = 1.0 - smoothstep(0.58, 1.0, dist);
        float heightFade = mix(1.0, 0.62, jumpT) * (1.0 - smoothstep(maxDrop * 0.72, maxDrop, h));
        float underFade = smoothstep(-negTol, 0.06, dy);
        float alpha = radial * heightFade * underFade * slopeMask * 0.64;
        darken = max(darken, alpha);
    }
    return darken;
}

vec3 tangentToWorld(vec3 value, vec3 n)
{
    vec3 tangent = worldTangent.xyz - n * dot(n, worldTangent.xyz);
    if (dot(tangent, tangent) < 1e-6) tangent = cross(n, abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
    tangent = normalize(tangent);
    return normalize(mat3(tangent, cross(n, tangent) * worldTangent.w, n) * value);
}

vec3 unpackNormal(vec3 sampleColor, float strength)
{
    vec2 xy = (sampleColor.xy * 2.0 - 1.0) * strength;
    return normalize(vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.02))));
}

void main()
{
    vec2 uv = meshUv * uvScale + uvOffset;
    vec4 texel = hasAlbedo ? texture(albedoMap, uv) : vec4(1.0);
    vec4 surface = texel * baseColor;
    if (alphaClip && surface.a < cutoff) discard;
    if (shadowPass) {
        color = vec4(1.0);
        return;
    }
    vec3 n = normalize(worldNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 viewDirection = orthographicCamera ? -cameraForward : normalize(cameraPosition - worldPosition);
    if (surfaceKind == 5) {
        color = vec4(surface.rgb, transparentSurface ? surface.a : 1.0);
        return;
    }
    vec3 graphEmission = vec3(0.0);
    if (surfaceKind == 1 || surfaceKind == 2) {
        vec3 inverseTexture = 1.0 - texel.rgb;
        vec3 mainC = surfaceKind == 1 ? mix(baseColor.rgb, secondColor.rgb * inverseTexture,
            inverseTexture - colorBrightness) : texel.rgb * baseColor.rgb;
        float rim = pow(1.0 - clamp(dot(n, viewDirection), 0.0, 1.0), max(0.001, fresnelPower));
        float highlight = clamp((dot(reflect(viewDirection, n), lightDirection) - reflectionScale + reflectionSmoothness)
            * reflectIntensity, 0.0, 1.0);
        vec3 jelly = mix(mix(mainC, fresnelColor.rgb, rim), reflectColor.rgb * highlight, highlight);
        if (surfaceKind == 1) {
            color = vec4(jelly, 1.0);
            return;
        }
        surface.rgb = jelly;
        graphEmission = jelly * textureBrightness;
    }

    if (surfaceKind == 3) {
        vec2 coords = (meshUv * liquidTiling + vec2(sceneTime * liquidSpeed)) * noiseScale;
        float height = gradientNoise(coords);
        vec3 pX = dFdx(worldPosition), pY = dFdy(worldPosition);
        vec3 rX = cross(pY, n), rY = cross(n, pX);
        float determinant = dot(pX, rX);
        vec3 gradient = sign(determinant) * (dFdx(height) * rX + dFdy(height) * rY);
        n = normalize(max(abs(determinant), 1e-7) * n - normalStrength * gradient);
    } else if (surfaceKind == 4) {
        vec2 screen = gl_FragCoord.xy / renderSize;
        float depth = texture(cameraDepth, screen).r;
        vec4 original = invProjection * vec4(screen * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        float thickness = max(0.0, -original.z / original.w - (orthographicCamera ? 1.0 : eyeDistance));
        surface = mix(shallowColor, deepColor, clamp(thickness / max(liquidDepth, 1e-4), 0.0, 1.0));
        if (hasNormal) {
            float offset = sceneTime * waveSpeed / 100.0;
            vec3 wave = unpackNormal(texture(normalMap, meshUv * 50.0 + vec2(offset)).rgb, 1.0) +
                unpackNormal(texture(normalMap, meshUv * 100.0 - vec2(offset * 0.5)).rgb, 1.0);
            float fade = edgeDistortion > 0.0 ? clamp(thickness / edgeDistortion, 0.0, 1.0) : 1.0;
            float strength = normalStrength * fade;
            n = tangentToWorld(normalize(vec3(wave.xy * strength, mix(1.0, wave.z, clamp(strength, 0.0, 1.0)))), n);
        }
    } else if (hasNormal) {
        n = tangentToWorld(unpackNormal(texture(normalMap, uv).rgb, normalStrength), n);
    }

    float nl = max(dot(n, lightDirection), 0.0);
    vec3 halfVector = normalize(viewDirection + lightDirection);
    float nh = max(dot(n, halfVector), 0.0);
    float lh = max(dot(lightDirection, halfVector), 0.0);
    vec4 metalTexel = hasMetal ? texture(metalMap, uv) : vec4(metallic, 1.0, 1.0, 1.0);
    float metal = clamp(surfaceKind == 6 ? metalTexel.r * metallic : metalTexel.r, 0.0, 1.0);
    float gloss = clamp(smoothness * (specSmoothnessFromAlpha > 0.5 ? texel.a : metalTexel.a), 0.0, 1.0);
    float roughness = max(0.0078125, (1.0 - gloss) * (1.0 - gloss));
    float rough2 = roughness * roughness;
    float denominator = nh * nh * (rough2 - 1.0) + 1.00001;
    float specular = min(1000.0, rough2 / (denominator * denominator * max(0.1, lh * lh) * (roughness * 4.0 + 2.0)));
    vec3 specColor = mix(vec3(0.04), surface.rgb, metal);
    vec3 diffuse = surface.rgb * (1.0 - metal) * 0.96;
    vec3 indirect = diffuse * ambient(n);
    float grazing = clamp(gloss + 1.0 - (1.0 - metal) * 0.96, 0.0, 1.0);
    float fresnel = pow(1.0 - clamp(dot(n, viewDirection), 0.0, 1.0), 4.0);
    indirect += reflectionIntensity * environment(reflect(-viewDirection, n), (1.0 - gloss) * 6.0) *
        mix(specColor, vec3(grazing), fresnel) / (1.0 + rough2);
    float occlusion = hasOcclusion ? mix(1.0, texture(occlusionMap, uv).g, occlusionStrength) : 1.0;
    vec3 lit = (diffuse + specColor * specular) * lightColor * nl * shadow() + indirect * occlusion;
    lit *= (1.0 - playerDropShadow(n));
    lit += graphEmission + emissionColor.rgb * (hasEmission ? texture(emissionMap, uv).rgb : vec3(1.0));
    if (surfaceKind == 6) {
        lit += fresnelColor.rgb * pow(1.0 - clamp(dot(n, viewDirection), 0.0, 1.0), max(0.001, fresnelPower));
    }
    color = vec4(lit, transparentSurface ? surface.a : 1.0);
}`;

export const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform samplerCube skyMap;
uniform mat4 invView;
uniform vec3 multiplier;
uniform mat3 skyRotation;
uniform vec2 skyFov;
void main()
{
    vec3 ray = normalize(mat3(invView) * vec3((uv * 2.0 - 1.0) * skyFov, -1.0));
    color = vec4(texture(skyMap, skyRotation * vec3(ray.x, ray.y, -ray.z)).rgb * multiplier, 1.0);
}`;

export const BLOOM_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 color;
uniform sampler2D sourceImage, distantImage;
uniform vec2 pixel;
uniform int mode;
uniform float threshold, scatter;

void main()
{
    vec3 result = texture(sourceImage, uv).rgb * 4.0;
    result += texture(sourceImage, uv + pixel * vec2(-1.0, -1.0)).rgb;
    result += texture(sourceImage, uv + pixel * vec2(-1.0,  1.0)).rgb;
    result += texture(sourceImage, uv + pixel * vec2( 1.0, -1.0)).rgb;
    result += texture(sourceImage, uv + pixel * vec2( 1.0,  1.0)).rgb;
    result *= 0.125;
    if (mode == 0) {
        float brightness = max(result.r, max(result.g, result.b));
        float knee = threshold * 0.5;
        float ramp = clamp(brightness - threshold + knee, 0.0, 2.0 * knee);
        float weight = max(brightness - threshold, ramp * ramp / max(4.0 * knee, 1e-4));
        result *= weight / max(brightness, 1e-4);
    } else if (mode == 2) {
        result = mix(result, texture(distantImage, uv).rgb, scatter);
    }
    color = vec4(result, 1.0);
}`;

export const COMPOSE_FRAG = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D mainPass, minimap, minimapMask, bloomImage;
uniform vec2 screenSize;
uniform vec4 mapPixels, mapUv, maskUv, mapContent, lensOne, lensTwo;
uniform vec2 mapRotation;
uniform bool lensEnabled, showMap, useMask, hasMaskTexture;
uniform float bloomIntensity;
uniform bool neutralTone, hasVignette, encodeSrgb;
uniform vec4 vignetteParams, vignetteColor;

vec3 linearToSrgb(vec3 value)
{
    value = max(vec3(0.0), value);
    return mix(value * 12.92, 1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055, greaterThan(value, vec3(0.0031308)));
}
vec3 neutralCurve(vec3 value)
{
    return (value * (0.2 * value + 0.24 * 0.29) + 0.272 * 0.02) /
        (value * (0.2 * value + 0.29) + 0.272 * 0.3) - 0.02 / 0.3;
}
vec2 distortion(vec2 sampleUv)
{
    if (!lensEnabled) return sampleUv;
    sampleUv = (sampleUv - 0.5) * lensTwo.z + 0.5;
    vec2 ray = lensOne.zw * (sampleUv - 0.5 - lensOne.xy);
    float radius = length(ray);
    if (radius < 1e-6) return sampleUv;
    float factor = lensTwo.w > 0.0 ? tan(radius * lensTwo.x) / (radius * lensTwo.y + 0.000061)
        : lensTwo.x * atan(radius * lensTwo.y) / radius;
    return sampleUv + ray * (factor - 1.0);
}
void main()
{
    vec2 sampleUv = distortion(uv);
    vec3 scene = texture(mainPass, sampleUv).rgb;
    if (bloomIntensity > 0.0) {
        scene += texture(bloomImage, sampleUv).rgb * bloomIntensity;
    }
    if (hasVignette) {
        vec2 fromCenter = abs(sampleUv - vignetteParams.xy) * vignetteParams.z;
        fromCenter.x *= vignetteColor.w;
        float factor = pow(clamp(1.0 - dot(fromCenter, fromCenter), 0.0, 1.0), vignetteParams.w);
        scene *= mix(vignetteColor.rgb, vec3(1.0), factor);
    }
    if (neutralTone) {
        vec3 whiteScale = 1.0 / neutralCurve(vec3(5.3));
        scene = neutralCurve(max(scene, vec3(0.0)) * whiteScale) * whiteScale;
    }
    if (showMap) {
        vec2 screenOffset = uv * screenSize - mapPixels.xy;
        vec2 rotated = vec2(dot(screenOffset, mapRotation), dot(screenOffset, vec2(-mapRotation.y, mapRotation.x)));
        vec2 local = rotated / mapPixels.zw + 0.5;
        if (all(greaterThanEqual(local, vec2(0.0))) && all(lessThanEqual(local, vec2(1.0)))) {
            float mask = !useMask ? 1.0 : hasMaskTexture ?
                step(0.001, texture(minimapMask, mix(maskUv.xy, maskUv.zw, local)).a) :
                1.0 - smoothstep(0.491, 0.5, length(local - 0.5));
            vec2 content = (rotated - mapContent.xy) / mapContent.zw + 0.5;
            if (all(greaterThanEqual(content, vec2(0.0))) && all(lessThanEqual(content, vec2(1.0)))) {
                scene = mix(scene, texture(minimap, mapUv.xy + content * mapUv.zw).rgb, mask);
            }
        }
    }
    vec3 outRgb = encodeSrgb ? linearToSrgb(scene) : max(scene, vec3(0.0));
    color = vec4(outRgb, 1.0);
}`;

export const SPRITE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 position;
layout(location = 1) in vec2 uv;
uniform mat4 mvp;
uniform vec2 uvScale, uvOffset;
out vec2 textureUv;
void main()
{
    textureUv = uv * uvScale + uvOffset;
    gl_Position = mvp * vec4(position, 1.0);
}`;

export const SPRITE_FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D image;
uniform vec4 tint;
uniform int mode;
in vec2 textureUv;
out vec4 color;
vec3 linearToSrgb(vec3 value)
{
    value = max(vec3(0.0), value);
    return mix(value * 12.92, 1.055 * pow(value, vec3(1.0 / 2.4)) - 0.055, greaterThan(value, vec3(0.0031308)));
}
void main()
{
    if (mode == 0) {
        color = vec4(linearToSrgb(tint.rgb), tint.a);
    } else {
        vec4 s = texture(image, textureUv) * tint;
        color = vec4(linearToSrgb(s.rgb), s.a);
    }
}`;

export const SHADOW_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=2) in vec3 normal;
uniform mat4 model, viewProjection;
uniform mat3 normalMatrix;
uniform vec3 lightDirection;
uniform float casterDepthBias, casterNormalBias;
void main()
{
    vec4 world = model * vec4(position, 1.0);
    vec3 rawN = normalMatrix * normal;
    vec3 worldNormal = dot(rawN, rawN) > 1e-8 ? normalize(rawN) : vec3(0.0, 1.0, 0.0);
    world.xyz -= lightDirection * casterDepthBias +
        worldNormal * casterNormalBias * (1.0 - clamp(dot(worldNormal, lightDirection), 0.0, 1.0));
    gl_Position = viewProjection * world;
}`;

export const SHADOW_FRAG = `#version 300 es
precision highp float;
void main() {}`;

export const WORLD_VERT_LOW = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec3 position;
layout(location=1) in vec2 texcoord;
layout(location=2) in vec3 normal;
uniform mat4 model, cameraView, viewProjection;
uniform mat3 normalMatrix;
uniform float casterDepthBias, casterNormalBias;
uniform vec3 lightDirection;
uniform bool shadowPass;
out highp vec3 worldPosition;
out mediump vec3 worldNormal;
out mediump vec2 meshUv;
out highp float eyeDistance;
void main()
{
    vec4 world = model * vec4(position, 1.0);
    meshUv = texcoord;
    worldPosition = world.xyz;
    vec3 rawN = normalMatrix * normal;
    vec3 n = dot(rawN, rawN) > 1e-8 ? normalize(rawN) : vec3(0.0, 1.0, 0.0);
    worldNormal = n;
    eyeDistance = -(cameraView * world).z;
    if (shadowPass) {
        world.xyz -= lightDirection * casterDepthBias +
            n * casterNormalBias * (1.0 - clamp(dot(n, lightDirection), 0.0, 1.0));
    }
    gl_Position = viewProjection * world;
}`;

export const WORLD_FRAG_LOW = `#version 300 es
precision mediump float;
precision mediump int;
precision highp sampler2DShadow;
in highp vec3 worldPosition;
in mediump vec3 worldNormal;
in mediump vec2 meshUv;
in highp float eyeDistance;
out vec4 color;

uniform sampler2D albedoMap, emissionMap;
uniform sampler2DShadow shadowMap;
uniform int surfaceKind, dropShadowCount;
uniform bool shadowPass, receiveShadows, transparentSurface, hasAlbedo, hasEmission, alphaClip, orthographicCamera;
uniform vec2 uvScale, uvOffset;
uniform vec4 baseColor, secondColor, fresnelColor, reflectColor, emissionColor, shallowColor, deepColor;
uniform float cutoff, metallic, smoothness, reflectIntensity, reflectionSmoothness, reflectionScale, textureBrightness, colorBrightness;
uniform float shadowStrength, shadowDistance;
uniform highp mat4 lightViewProjection[4];
uniform highp vec4 shadowSlopeBias;
uniform highp vec4 dropShadows[40];
uniform highp vec2 dropShadowDirs[40];
uniform highp vec3 cameraPosition, lightDirection;
uniform vec3 cameraForward, lightColor, ambientSky, ambientGround;

vec3 neutralCurve(vec3 value)
{
    return (value * (0.2 * value + 0.24 * 0.29) + 0.272 * 0.02) /
        (value * (0.2 * value + 0.29) + 0.272 * 0.3) - 0.02 / 0.3;
}

vec3 applyNeutralTone(vec3 value)
{
    const float whiteScale = 1.31339;
    return clamp(neutralCurve(max(value, vec3(0.0)) * whiteScale) * whiteScale, 0.0, 1.0);
}

float shadowLow()
{
    if (!receiveShadows || shadowStrength <= 0.001 || eyeDistance > shadowDistance) return 1.0;
    highp vec4 sp = lightViewProjection[0] * vec4(worldPosition, 1.0);
    highp vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;
    if (any(lessThan(uvz, vec3(0.0))) || any(greaterThan(uvz, vec3(1.0)))) return 1.0;
    uvz.xy = clamp(uvz.xy, vec2(0.002), vec2(0.998));
    uvz.z -= shadowSlopeBias.x * 1.5;
    float shade = texture(shadowMap, uvz);
    return mix(1.0, shade, shadowStrength);
}

float playerDropShadowLow(mediump vec3 n)
{
    if (dropShadowCount <= 0 || surfaceKind == 1 || surfaceKind == 2 || surfaceKind == 5 || n.y < 0.2) return 0.0;
    float darken = 0.0;
    for (int i = 0; i < 16; ++i) {
        if (i >= dropShadowCount) break;
        highp vec4 c = dropShadows[i];
        highp float dy = c.y - worldPosition.y;
        highp float negTol = max(0.55, c.w * 0.55);
        highp float maxDrop = max(18.0, c.w * 10.0);
        if (dy < -negTol || dy > maxDrop) continue;
        highp float h = max(0.0, dy - c.w * 0.12);
        highp float jumpT = clamp(h / max(4.5, c.w * 2.8), 0.0, 1.0);
        highp float r = c.w * mix(1.0, 0.58, jumpT);
        highp vec2 d = worldPosition.xz - c.xz;
        highp vec2 right = dropShadowDirs[i];
        highp vec2 fwd = vec2(-right.y, right.x);
        highp vec2 ed = vec2(dot(d, right) / (r * 1.18), dot(d, fwd) / (r * 0.80));
        highp float distSq = dot(ed, ed);
        if (distSq >= 1.0) continue;
        float dist = sqrt(distSq);
        float radial = 1.0 - smoothstep(0.58, 1.0, dist);
        float heightFade = mix(1.0, 0.62, jumpT) * clamp(1.0 - h / maxDrop, 0.0, 1.0);
        float underFade = smoothstep(-negTol, 0.06, dy);
        darken = max(darken, radial * heightFade * underFade * 0.60);
    }
    return darken;
}

void main()
{
    vec2 uv = meshUv * uvScale + uvOffset;
    vec4 texel = hasAlbedo ? texture(albedoMap, uv) : vec4(1.0);
    vec4 surface = texel * baseColor;
    if (alphaClip && surface.a < cutoff) discard;
    if (shadowPass) {
        color = vec4(1.0);
        return;
    }
    mediump vec3 n = normalize(worldNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 viewDirection = orthographicCamera ? -cameraForward : normalize(cameraPosition - worldPosition);
    if (surfaceKind == 5) {
        color = vec4(clamp(surface.rgb, 0.0, 1.0), transparentSurface ? surface.a : 1.0);
        return;
    }
    vec3 graphEmission = vec3(0.0);
    if (surfaceKind == 1 || surfaceKind == 2) {
        vec3 inverseTexture = 1.0 - texel.rgb;
        vec3 mainC = surfaceKind == 1
            ? mix(baseColor.rgb, secondColor.rgb * inverseTexture, inverseTexture - colorBrightness)
            : texel.rgb * baseColor.rgb;
        float ndv = 1.0 - clamp(dot(n, viewDirection), 0.0, 1.0);
        float rim = ndv * ndv;
        float highlight = clamp((dot(reflect(viewDirection, n), lightDirection) - reflectionScale + reflectionSmoothness)
            * reflectIntensity, 0.0, 1.0);
        vec3 jelly = mix(mix(mainC, fresnelColor.rgb, rim), reflectColor.rgb * highlight, highlight);
        if (surfaceKind == 1) {
            color = vec4(applyNeutralTone(jelly), 1.0);
            return;
        }
        surface.rgb = jelly;
        graphEmission = jelly * textureBrightness;
    }
    if (surfaceKind == 4) {
        surface = mix(shallowColor, deepColor, 0.45);
    }

    float nl = max(dot(n, lightDirection), 0.0);
    vec3 halfVec = normalize(viewDirection + lightDirection);
    float nh = max(dot(n, halfVec), 0.0);
    float nh2 = nh * nh;
    float nh4 = nh2 * nh2;
    float spec = nh4 * nh4 * smoothness * 0.35;
    float metal = clamp(metallic, 0.0, 1.0);
    vec3 specColor = mix(vec3(0.04), surface.rgb, metal);
    vec3 diffuse = surface.rgb * (1.0 - metal * 0.7) * 0.96;
    vec3 indirect = diffuse * mix(ambientGround, ambientSky, n.y * 0.5 + 0.5);
    vec3 lit = (diffuse + specColor * spec) * lightColor * nl * shadowLow() + indirect;
    lit *= (1.0 - playerDropShadowLow(n));
    lit += graphEmission + emissionColor.rgb * (hasEmission ? texture(emissionMap, uv).rgb : vec3(1.0));
    color = vec4(applyNeutralTone(lit), transparentSurface ? surface.a : 1.0);
}`;

export const COMPOSE_FRAG_LOW = `#version 300 es
precision mediump float;
in vec2 uv;
out vec4 color;
uniform sampler2D mainPass, minimap, minimapMask, bloomImage;
uniform vec2 screenSize;
uniform vec4 mapPixels, mapUv, maskUv, mapContent, lensOne, lensTwo;
uniform vec2 mapRotation;
uniform bool lensEnabled, showMap, useMask, hasMaskTexture;
uniform float bloomIntensity;
uniform bool neutralTone, hasVignette, encodeSrgb;
uniform vec4 vignetteParams, vignetteColor;

vec3 fastLinearToSrgb(vec3 value)
{
    vec3 v = clamp(value, 0.0, 1.0);
    vec3 approx = 1.138 * sqrt(v) - 0.138 * v;
    return mix(v * 12.92, approx, greaterThan(v, vec3(0.0031308)));
}
vec2 distortion(vec2 sampleUv)
{
    if (!lensEnabled) return sampleUv;
    sampleUv = (sampleUv - 0.5) * lensTwo.z + 0.5;
    vec2 ray = lensOne.zw * (sampleUv - 0.5 - lensOne.xy);
    float radius = length(ray);
    if (radius < 1e-6) return sampleUv;
    float factor = lensTwo.w > 0.0 ? tan(radius * lensTwo.x) / (radius * lensTwo.y + 0.000061)
        : lensTwo.x * atan(radius * lensTwo.y) / radius;
    return sampleUv + ray * (factor - 1.0);
}
void main()
{
    vec2 sampleUv = lensEnabled ? distortion(uv) : uv;
    vec3 scene = texture(mainPass, sampleUv).rgb;
    if (bloomIntensity > 0.0) {
        scene += texture(bloomImage, sampleUv).rgb * bloomIntensity;
    }
    if (showMap) {
        vec2 screenOffset = uv * screenSize - mapPixels.xy;
        vec2 rotated = vec2(dot(screenOffset, mapRotation), dot(screenOffset, vec2(-mapRotation.y, mapRotation.x)));
        vec2 local = rotated / mapPixels.zw + 0.5;
        if (all(greaterThanEqual(local, vec2(0.0))) && all(lessThanEqual(local, vec2(1.0)))) {
            float mask = !useMask ? 1.0 : hasMaskTexture ?
                step(0.001, texture(minimapMask, mix(maskUv.xy, maskUv.zw, local)).a) :
                1.0 - smoothstep(0.491, 0.5, length(local - 0.5));
            vec2 content = (rotated - mapContent.xy) / mapContent.zw + 0.5;
            if (all(greaterThanEqual(content, vec2(0.0))) && all(lessThanEqual(content, vec2(1.0)))) {
                scene = mix(scene, texture(minimap, mapUv.xy + content * mapUv.zw).rgb, mask);
            }
        }
    }
    vec3 outRgb = encodeSrgb ? fastLinearToSrgb(scene) : clamp(scene, 0.0, 1.0);
    color = vec4(outRgb, 1.0);
}`;

export const SPRITE_FRAG_LOW = `#version 300 es
precision mediump float;
precision mediump int;
uniform sampler2D image;
uniform vec4 tint;
uniform int mode;
in vec2 textureUv;
out vec4 color;
vec3 fastLinearToSrgb(vec3 value)
{
    vec3 v = clamp(value, 0.0, 1.0);
    vec3 approx = 1.138 * sqrt(v) - 0.138 * v;
    return mix(v * 12.92, approx, greaterThan(v, vec3(0.0031308)));
}
void main()
{
    if (mode == 0) {
        color = vec4(fastLinearToSrgb(tint.rgb), tint.a);
    } else {
        vec4 s = texture(image, textureUv) * tint;
        color = vec4(fastLinearToSrgb(s.rgb), s.a);
    }
}`;
