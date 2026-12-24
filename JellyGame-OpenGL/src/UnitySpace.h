#pragma once

#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/quaternion.hpp>

#include <algorithm>
#include <vector>

namespace UnitySpace {
// Unity's +Z forward maps to -Z. Reflect both sides of a local-to-world transform.
inline glm::vec3 ConvertVector(const glm::vec3& value)
{
    return {value.x, value.y, -value.z};
}

inline glm::quat ConvertRotation(const glm::quat& rotation)
{
    return {rotation.w, -rotation.x, -rotation.y, rotation.z};
}

inline glm::mat4 ConvertMatrix(const glm::mat4& matrix)
{
    glm::mat4 reflection(1);
    reflection[2][2] = -1;
    return reflection * matrix * reflection;
}

inline glm::vec4 ConvertTangent(const glm::vec4& tangent)
{
    return {ConvertVector(tangent), -tangent.w};
}

inline void ConvertTriangles(std::vector<unsigned int>& indices)
{
    for (std::size_t index = 0; index + 2 < indices.size(); index += 3) {
        std::swap(indices[index + 1], indices[index + 2]);
    }
}

inline glm::mat4 MakeTransform(const glm::vec3& position, const glm::quat& rotation, const glm::vec3& scale)
{
    return glm::translate(glm::mat4(1), position) * glm::mat4_cast(rotation) *
        glm::scale(glm::mat4(1), scale);
}

inline bool ReversesWinding(const glm::mat4& model)
{
    return glm::determinant(glm::mat3(model)) < 0;
}

inline glm::vec3 CameraInput(const glm::quat& unityRotation, const glm::vec2& axes)
{
    const glm::quat rotation = ConvertRotation(unityRotation);
    const auto flatten = [](glm::vec3 direction) {
        direction.y = 0;
        return glm::dot(direction, direction) > 1e-10f ? glm::normalize(direction) : glm::vec3(0);
    };
    // PlayerController independently projects camera.forward and camera.right onto the ground.
    return flatten(rotation * glm::vec3(1, 0, 0)) * axes.x +
        flatten(rotation * glm::vec3(0, 0, -1)) * axes.y;
}
}
