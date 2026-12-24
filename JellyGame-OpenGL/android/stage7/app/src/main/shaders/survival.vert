#version 450
layout(location = 0) in vec3 position;
layout(location = 1) in vec2 texCoord;
layout(location = 2) in vec3 normal;
layout(location = 0) out vec2 uv;
layout(location = 1) out vec3 worldPosition;
layout(location = 2) out vec3 worldNormal;
layout(std140, set = 1, binding = 0) uniform Transform {
    mat4 viewProjection;
    mat4 model;
};

void main()
{
    vec4 world = model * vec4(position, 1.0);
    uv = texCoord;
    worldPosition = world.xyz;
    // Match the web biscuit shading even with the nonuniform tile scale.
    worldNormal = normalize(mat3(model) * normal);
    gl_Position = viewProjection * world;
}
