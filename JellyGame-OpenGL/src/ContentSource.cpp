#include "ContentSource.h"
#include "UnitySpace.h"

#include <algorithm>
#include <cstdint>
#include <fstream>
#include <stdexcept>
#include <utility>

namespace StageAsset {
namespace fs = std::filesystem;

glm::vec2 Vec2(const Json& value)
{
    return {value.at("x").get<float>(), value.at("y").get<float>()};
}

glm::vec3 Vec3(const Json& value)
{
    return {Vec2(value), value.at("z").get<float>()};
}

glm::vec4 Color(const Json& value)
{
    return {value.at("r").get<float>(), value.at("g").get<float>(),
        value.at("b").get<float>(), value.at("a").get<float>()};
}

glm::quat Rotation(const Json& value)
{
    return {value.at("w").get<float>(), Vec3(value)};
}

glm::mat4 ModelMatrix(const Json& value)
{
    glm::mat4 matrix(1);
    for (int column = 0; column < 4; ++column) {
        matrix[column] = {Vec3(value.at(column)), value.at(column).at("w").get<float>()};
    }
    return UnitySpace::ConvertMatrix(matrix);
}

Json ParseJson(std::istream& stream, const fs::path& path)
{
    try {
        return Json::parse(stream);
    } catch (const Json::parse_error& error) {
        throw std::runtime_error(path.u8string() + ": " + error.what());
    }
}

template<typename T>
T ReadBinary(std::istream& stream)
{
    T value{};
    stream.read(reinterpret_cast<char*>(&value), sizeof(value));
    return value;
}

std::uint32_t ReadCount(std::istream& stream, std::uint32_t maximum)
{
    const auto count = ReadBinary<std::uint32_t>(stream);
    if (count > maximum) {
        throw std::runtime_error("Invalid JGM1 array size.");
    }
    return count;
}

Geometry ParseGeometry(std::istream& stream, const fs::path& path, const std::string& id)
{
    try {
        stream.exceptions(std::ios::failbit | std::ios::badbit);
        if (ReadBinary<std::uint32_t>(stream) != 0x314D474A) {
            throw std::runtime_error("Expected JGM1 geometry.");
        }
        Geometry geometry;
        const auto vertexCount = ReadCount(stream, 10'000'000);
        geometry.vertices.resize(vertexCount);
        for (auto& vertex : geometry.vertices) {
            const float x = ReadBinary<float>(stream);
            const float y = ReadBinary<float>(stream);
            const float z = ReadBinary<float>(stream);
            vertex.position = UnitySpace::ConvertVector({x, y, z});
        }
        const auto normalCount = ReadCount(stream, vertexCount);
        for (unsigned int index = 0; index < normalCount; ++index) {
            const float x = ReadBinary<float>(stream), y = ReadBinary<float>(stream), z = ReadBinary<float>(stream);
            geometry.vertices[index].normal = UnitySpace::ConvertVector({x, y, z});
        }
        const auto tangentCount = ReadCount(stream, vertexCount);
        for (unsigned int index = 0; index < tangentCount; ++index) {
            const float x = ReadBinary<float>(stream), y = ReadBinary<float>(stream);
            const float z = ReadBinary<float>(stream), w = ReadBinary<float>(stream);
            geometry.vertices[index].tangent = UnitySpace::ConvertTangent({x, y, z, w});
        }
        for (int channel = 0; channel < 8; ++channel) {
            const auto size = ReadCount(stream, vertexCount);
            if (channel == 0) {
                for (unsigned int index = 0; index < size; ++index) {
                    geometry.vertices[index].uv.x = ReadBinary<float>(stream);
                    geometry.vertices[index].uv.y = ReadBinary<float>(stream);
                    stream.seekg(8, std::ios::cur);
                }
            } else {
                stream.seekg(static_cast<std::streamoff>(size) * 16, std::ios::cur);
            }
        }
        stream.seekg(static_cast<std::streamoff>(ReadCount(stream, vertexCount)) * 16, std::ios::cur);
        const auto submeshCount = ReadCount(stream, 1024);
        for (unsigned int submesh = 0; submesh < submeshCount; ++submesh) {
            if (ReadBinary<std::uint32_t>(stream) != 0) {
                throw std::runtime_error("Sample rendering and collision expect triangles.");
            }
            const auto count = ReadCount(stream, 30'000'000);
            if (count % 3 != 0) {
                throw std::runtime_error("Incomplete triangle in index buffer.");
            }
            std::vector<unsigned int> indices(count);
            for (auto& index : indices) {
                index = ReadBinary<std::uint32_t>(stream);
                if (index >= vertexCount) {
                    throw std::runtime_error("Mesh index outside vertex buffer.");
                }
            }
            UnitySpace::ConvertTriangles(indices);
            geometry.submeshes.push_back({static_cast<unsigned int>(geometry.indices.size()), count});
            geometry.indices.insert(geometry.indices.end(), indices.begin(), indices.end());
        }
        return geometry;
    } catch (const std::exception& error) {
        throw std::runtime_error(path.u8string() + " (" + id + "): " + error.what());
    }
}

Json ReadJson(const fs::path& path)
{
    std::ifstream file(path, std::ios::binary);
    if (!file) {
        throw std::runtime_error("Cannot read " + path.u8string());
    }
    return ParseJson(file, path);
}

Geometry LoadGeometry(const fs::path& path, const std::string& id)
{
    std::ifstream file(path, std::ios::binary);
    return ParseGeometry(file, path, id);
}

ContentSource::ContentSource(fs::path root) : root(std::move(root)) {}
ContentSource::ContentSource(Opener open) : open(std::move(open)) {}

std::unique_ptr<std::istream> ContentSource::Open(const fs::path& relativePath) const
{
    if (relativePath.empty() || relativePath.has_root_path() ||
        std::find(relativePath.begin(), relativePath.end(), fs::path("..")) != relativePath.end()) {
        throw std::runtime_error("Invalid relative asset path: " + relativePath.u8string());
    }
    auto file = open ? open(relativePath) : std::make_unique<std::ifstream>(root / relativePath, std::ios::binary);
    if (!file || !*file) {
        throw std::runtime_error("Cannot read " + (root / relativePath).u8string());
    }
    return file;
}

Json ContentSource::ReadJson(const fs::path& relativePath) const
{
    return ParseJson(*Open(relativePath), root / relativePath);
}

Geometry ContentSource::LoadGeometry(const fs::path& relativePath, const std::string& id) const
{
    std::unique_ptr<std::istream> file;
    try {
        file = Open(relativePath);
    } catch (const std::exception& error) {
        throw std::runtime_error((root / relativePath).u8string() + " (" + id + "): " + error.what());
    }
    return ParseGeometry(*file, root / relativePath, id);
}
}
