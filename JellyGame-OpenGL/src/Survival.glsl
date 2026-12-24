// WebGL lights the original albedo in display space. Both app targets store linear colors.
vec3 survivalLinear(vec3 rgb)
{
    rgb = clamp(rgb, 0.0, 1.0);
    return mix(rgb / 12.92, pow((rgb + 0.055) / 1.055, vec3(2.4)), greaterThan(rgb, vec3(0.04045)));
}

vec3 survivalSky(vec2 uv, mat4 inverseView, vec2 halfExtent, float floorY, float seconds)
{
    vec3 cream = vec3(0.98, 0.93, 0.88);
    vec3 sky = mix(vec3(0.99, 0.82, 0.84), cream, smoothstep(0.0, 0.45, uv.y));
    sky = mix(sky, vec3(0.68, 0.85, 0.98), smoothstep(0.45, 1.0, uv.y));

    // Intersect each orthographic ray with the milk plane below the arena.
    vec3 origin = (inverseView * vec4((uv * 2.0 - 1.0) * halfExtent, 0.0, 1.0)).xyz;
    vec3 ray = -inverseView[2].xyz;
    vec2 xz = origin.xz + ray.xz * ((floorY - 12.5 - origin.y) / ray.y);
    vec2 p = xz * 0.14;
    float a = sin(p.x * 1.4 + seconds * 1.3 + cos(p.y * 1.1 - seconds * 0.9));
    float b = cos(p.y * 1.7 - seconds * 1.1 + sin(p.x * 1.2 + seconds * 0.7));
    float ripple = (a + b) * 0.25 + 0.5;
    vec3 milk = mix(vec3(0.93, 0.95, 0.99), vec3(0.99, 0.97, 0.94), smoothstep(0.25, 0.78, ripple));
    milk = mix(milk, vec3(1.0, 0.995, 0.985), 0.55 * smoothstep(0.75, 0.98, ripple));
    float opacity = 0.96 * (1.0 - smoothstep(0.65, 1.0, length(xz) / 95.0));
    return survivalLinear(mix(sky, milk, opacity));
}

#ifdef SURVIVAL_SURFACE
vec3 survivalSurface(vec3 sampled, vec3 position, vec3 normal, vec3 light, vec3 eye, vec3 forward)
{
    vec3 albedo = mix(sampled * 12.92, 1.055 * pow(sampled, vec3(1.0 / 2.4)) - 0.055,
        greaterThan(sampled, vec3(0.0031308)));
    vec3 n = normalize(normal);
    float hemisphere = n.y * 0.5 + 0.5;
    float diffuse = max(dot(n, light), 0.0);
    if (survivalTint.w == 0.0) {
        vec3 ambient = mix(vec3(0.55, 0.44, 0.36), vec3(0.95, 0.90, 0.84), hemisphere);
        vec3 lit = albedo * (ambient * 0.65 + diffuse * 0.62);
        lit = mix(lit, vec3(1.0, 0.14, 0.16), survivalTile.x);
        // Project the biscuit onto the contact plane so its dimples do not bend a shadow.
        vec2 contact = position.xz + forward.xz * ((survivalTile.z + 0.13 - position.y) / forward.y);
        for (int i = 0; i < int(survivalTile.y); ++i) {
            vec3 disc = survivalDiscs[i].xyz;
            float distance = length(contact - disc.xy) * disc.z;
            float opacity = 0.34 * (1.0 - smoothstep(0.2, 1.0, distance));
            lit = mix(lit, vec3(0.08, 0.04, 0.06), opacity);
        }
        return survivalLinear(lit);
    }
    vec3 base = survivalTint.rgb;
    if (survivalTint.w == 1.0) {
        float detail = dot(1.0 - albedo, vec3(0.333));
        base = mix(base, base * 0.48 + vec3(0.06, 0.03, 0.05), smoothstep(0.18, 0.85, detail));
        base = mix(base, min(vec3(1.0), base * 1.12 + 0.06), 0.25);
    } else {
        base *= mix(vec3(0.35), vec3(1.0), albedo);
    }
    vec3 view = normalize(eye - position);
    float gloss = pow(max(0.0, dot(n, normalize(light + view))), 32.0);
    float rim = pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 2.2);
    vec3 ambient = mix(vec3(0.54, 0.44, 0.48), vec3(0.96, 0.94, 0.98), hemisphere);
    return survivalLinear(base * (ambient * 0.62 + diffuse * 0.68) +
        mix(base, vec3(1.0, 0.96, 0.98), 0.42) * (rim * 0.48) + gloss * 0.58);
}
#endif
