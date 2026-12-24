#version 450
layout(location = 0) out vec2 uv;
layout(std140, set = 1, binding = 0) uniform ScreenRect {
    vec4 rect;
};
const vec2 corners[6] = vec2[6](
    vec2(0, 1), vec2(0, 0), vec2(1, 1), vec2(1, 1), vec2(0, 0), vec2(1, 0)
);

void main()
{
    vec2 point = corners[gl_VertexIndex];
    uv = point;
    gl_Position = vec4((rect.xy + point * rect.zw) * 2.0 - 1.0, 0, 1);
}
