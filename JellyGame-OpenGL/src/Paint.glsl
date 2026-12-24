// Match the web paint overlay in the main HDR pass. Minimap markers use their
// unlit linear owner color so the sky and rim light do not wash out tiny shapes.
const int paintJellyKind = 7;
const int paintMarkerKind = 8;

vec3 paintJelly(vec3 owner, vec3 sampled, vec3 normal, vec3 light, vec3 toEye)
{
    vec3 albedo = mix(sampled * 12.92, 1.055 * pow(sampled, vec3(1.0 / 2.4)) - 0.055,
        greaterThan(sampled, vec3(0.0031308)));
    vec3 base = owner * mix(vec3(0.35), vec3(1.0), albedo);
    vec3 n = normalize(normal);
    vec3 view = normalize(toEye);
    vec3 ambient = mix(vec3(0.52, 0.44, 0.48), vec3(0.95, 0.94, 0.98), n.y * 0.5 + 0.5);
    float diffuse = max(dot(n, light), 0.0);
    float rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.3);
    float gloss = pow(max(dot(n, normalize(light + view)), 0.0), 28.0);
    return clamp(base * (ambient * 0.64 + diffuse * 0.66) +
        mix(base, vec3(1.0), 0.35) * (rim * 0.40) + gloss * 0.48, 0.0, 1.0);
}
