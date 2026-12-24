#pragma once

#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>
#include <nlohmann/json.hpp>

#include <filesystem>
#include <functional>
#include <iosfwd>
#include <memory>
#include <string>
#include <vector>

namespace StageAsset {
using Json = nlohmann::json;

struct Vertex {
    glm::vec3 position;
    glm::vec2 uv;
    glm::vec3 normal{0, 1, 0};
    glm::vec4 tangent{1, 0, 0, 1};
};

struct Submesh {
    unsigned int first, count;
};

struct Geometry {
    std::vector<Vertex> vertices;
    std::vector<unsigned int> indices;
    std::vector<Submesh> submeshes;
};

glm::vec2 Vec2(const Json& value);
glm::vec3 Vec3(const Json& value);
glm::vec4 Color(const Json& value);
glm::quat Rotation(const Json& value);
glm::mat4 ModelMatrix(const Json& value);
Json ReadJson(const std::filesystem::path& path);
Geometry LoadGeometry(const std::filesystem::path& path, const std::string& id);

class ContentSource {
public:
    using Opener = std::function<std::unique_ptr<std::istream>(const std::filesystem::path&)>;

    explicit ContentSource(std::filesystem::path root);
    explicit ContentSource(Opener open);
    std::unique_ptr<std::istream> Open(const std::filesystem::path& relativePath) const;
    Json ReadJson(const std::filesystem::path& relativePath) const;
    Geometry LoadGeometry(const std::filesystem::path& relativePath, const std::string& id) const;

private:
    std::filesystem::path root;
    Opener open;
};
}
