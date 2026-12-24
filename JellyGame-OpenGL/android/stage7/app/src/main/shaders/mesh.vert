#version 450
layout(location = 0) in vec3 position;
layout(location = 1) in vec2 texCoord;
layout(location = 2) in vec3 normal;
layout(location = 3) in vec4 tangent;
layout(location = 0) out vec2 uv;
layout(location = 1) out vec3 worldPosition;
layout(location = 2) out vec3 worldNormal;
layout(location = 3) out vec4 worldTangent;
layout(std140, set = 1, binding = 0) uniform Transform {
    mat4 viewProjection;
    mat4 model;
};

void main()
{
    vec4 world = model * vec4(position, 1.0);
    uv = texCoord;
    worldPosition = world.xyz;
    worldNormal = transpose(inverse(mat3(model))) * normal;
    worldTangent = vec4(mat3(model) * tangent.xyz, determinant(mat3(model)) < 0 ? -tangent.w : tangent.w);
    gl_Position = viewProjection * world;
}
