#include "ClothSimulation.h"
#include "ProfileScope.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <numeric>
#include <set>
#include <stdexcept>

namespace StageFour {
Cloth::Cloth(const StageAsset::Geometry& rest, const std::vector<float>& limits, float damping,
    float stretching, float bending, int rebuildFrames)
    : indices(rest.indices), damping(std::clamp(damping, 0.0f, 1.0f)), rebuild(rebuildFrames)
{
    if (rest.vertices.size() != limits.size()) {
        throw std::runtime_error("Cloth coefficient count does not match the player mesh.");
    }
    std::map<std::array<long, 3>, std::size_t> welded;
    for (std::size_t index = 0; index < limits.size(); ++index) {
        const auto position = rest.vertices[index].position;
        const std::array<long, 3> key{std::lround(position.x * 100000), std::lround(position.y * 100000),
            std::lround(position.z * 100000)};
        const auto result = welded.emplace(key, points.size());
        if (result.second) {
            points.push_back({index, limits[index]});
        } else {
            auto& point = points[result.first->second];
            point.limit = std::min(point.limit, limits[index]);
        }
        groups.push_back(result.first->second);
    }
    std::map<std::pair<std::size_t, std::size_t>, std::size_t> triangleEdges;
    std::set<std::pair<std::size_t, std::size_t>> bendEdges;
    for (std::size_t index = 0; index + 2 < indices.size(); index += 3) {
        for (std::size_t corner = 0; corner < 3; ++corner) {
            const auto a = groups.at(indices.at(index + corner));
            const auto b = groups.at(indices.at(index + (corner + 1) % 3));
            const auto other = groups.at(indices.at(index + (corner + 2) % 3));
            if (a == b) {
                continue;
            }
            const auto inserted = triangleEdges.emplace(std::make_pair(std::min(a, b), std::max(a, b)), other);
            if (inserted.second) {
                edges.push_back({a, b, stretching});
            } else {
                const auto opposite = inserted.first->second;
                if (opposite != other && bendEdges.emplace(std::min(opposite, other), std::max(opposite, other)).second) {
                    edges.push_back({opposite, other, bending});
                }
            }
        }
    }

    std::vector<std::size_t> parents(points.size());
    std::iota(parents.begin(), parents.end(), std::size_t{0});
    const auto root = [&](std::size_t index) {
        while (parents[index] != index) {
            parents[index] = parents[parents[index]];
            index = parents[index];
        }
        return index;
    };
    for (const auto& edge : edges) {
        parents[root(edge.first)] = root(edge.second);
    }
    std::vector<bool> hasPin(points.size());
    for (std::size_t index = 0; index < points.size(); ++index) {
        if (points[index].limit <= 0) {
            hasPin[root(index)] = true;
        }
    }
    std::map<std::size_t, std::vector<std::size_t>> islands;
    for (std::size_t index = 0; index < points.size(); ++index) {
        const auto component = root(index);
        if (!hasPin[component]) {
            islands[component].push_back(index);
        }
    }
    for (auto& island : islands) {
        unpinnedIslands.push_back(std::move(island.second));
    }
    // Keep pinned edges in the topology above. They cannot move either endpoint in the solver.
    edges.erase(std::remove_if(edges.begin(), edges.end(), [&](const Edge& edge) {
        return !(points[edge.first].limit > 0 || points[edge.second].limit > 0);
    }), edges.end());
}

void Cloth::AnchorUnpinnedIslands()
{
    // Edge distances do not prevent a disconnected piece from falling as a whole.
    // Keep its center attached to the sampled bones while preserving relative deformation.
    for (const auto& island : unpinnedIslands) {
        glm::vec3 centerOffset(0);
        for (const auto index : island) {
            centerOffset += points[index].offset;
        }
        centerOffset /= static_cast<float>(island.size());
        float rangeScale = 1;
        for (const auto index : island) {
            auto& point = points[index];
            point.offset -= centerOffset;
            const float distance = glm::length(point.offset);
            if (distance > point.limit) {
                rangeScale = std::min(rangeScale, point.limit / distance);
            }
        }
        if (rangeScale < 1) {
            for (const auto index : island) {
                points[index].offset *= rangeScale;
            }
        }
    }
}

void Cloth::ClearMotion()
{
    for (auto& point : points) {
        point.offset = point.previous = glm::vec3(0);
    }
}

void Cloth::Reset()
{
    wasScaling = wasFailed = false;
    remaining = 0;
    ClearMotion();
}

std::vector<StageAsset::Vertex> Cloth::Update(const std::vector<StageAsset::Vertex>& pose,
    float seconds, glm::vec3 acceleration, bool scaling, bool failed)
{
    const CpuWorkScope cpuWork("cpu_cloth");
    if (scaling || failed) {
        wasScaling = scaling;
        wasFailed = failed;
        remaining = 0;
        ClearMotion();
        return pose;
    }
    if (wasScaling) {
        wasScaling = false;
        remaining = rebuild;
        ClearMotion();
        return pose;
    }
    if (remaining > 0) {
        --remaining;
        if (remaining > 0) {
            return pose;
        }
    }
    const float delta = std::clamp(seconds, 0.0f, 1.0f / 30);
    for (auto& point : points) {
        point.target = pose.at(point.vertex).position;
        if (point.limit > 0 && delta > 0) {
            const auto velocity = (point.offset - point.previous) * (1 - damping);
            point.previous = point.offset;
            point.offset += velocity + acceleration * delta * delta;
        }
    }
    {
        const CpuWorkScope constraints("cpu_cloth_constraints");
        // The sampled pose is fixed while the three passes update the offsets.
        for (auto& edge : edges) {
            edge.targetLength = glm::distance(points[edge.second].target, points[edge.first].target);
        }
        for (int iteration = 0; iteration < 3; ++iteration) {
            for (const auto& edge : edges) {
                auto& first = points[edge.first];
                auto& second = points[edge.second];
                const float weight = static_cast<float>(first.limit > 0) + static_cast<float>(second.limit > 0);
                const auto difference = (second.target + second.offset) - (first.target + first.offset);
                const float current = glm::length(difference);
                if (current <= 1e-7f) {
                    continue;
                }
                const auto correction = difference * ((current - edge.targetLength) / (current * weight) * edge.stiffness);
                if (first.limit > 0) {
                    first.offset += correction;
                }
                if (second.limit > 0) {
                    second.offset -= correction;
                }
            }
            for (auto& point : points) {
                const float distance = glm::length(point.offset);
                if (distance > point.limit) {
                    point.offset *= point.limit / distance;
                }
            }
            AnchorUnpinnedIslands();
        }
    }
    auto result = pose;
    for (std::size_t index = 0; index < result.size(); ++index) {
        result[index].position += points[groups[index]].offset;
    }
    {
        const CpuWorkScope normals("cpu_cloth_normals");
        AddCpuWorkCount(CpuWorkCounter::ClothVertices, result.size());
        std::vector<glm::vec3> normalSums(points.size(), glm::vec3(0));
        for (std::size_t index = 0; index + 2 < indices.size(); index += 3) {
            const auto a = indices[index], b = indices[index + 1], c = indices[index + 2];
            const auto normal = glm::cross(result[b].position - result[a].position, result[c].position - result[a].position);
            normalSums[groups[a]] += normal;
            normalSums[groups[b]] += normal;
            normalSums[groups[c]] += normal;
        }
        for (std::size_t index = 0; index < result.size(); ++index) {
            const auto normal = normalSums[groups[index]];
            if (glm::dot(normal, normal) > 1e-10f) {
                result[index].normal = glm::normalize(glm::dot(normal, pose[index].normal) < 0 ? -normal : normal);
            }
        }
    }
    return result;
}
}
