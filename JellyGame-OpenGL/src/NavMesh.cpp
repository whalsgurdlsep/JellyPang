#include "NavMesh.h"

#include "ProfileScope.h"
#include "UnitySpace.h"

#include <DetourAlloc.h>
#include <DetourNavMesh.h>
#include <DetourNavMeshBuilder.h>
#include <DetourNavMeshQuery.h>
#include <Recast.h>

#include <glm/gtc/type_ptr.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <stdexcept>

namespace StageThree {
namespace {
using namespace StageAsset;

void Check(bool success, const char* step)
{
    if (!success) {
        throw std::runtime_error(std::string("Stage 3 navigation: ") + step);
    }
}

template<typename T, void (*Free)(T*)>
auto Own(T* value)
{
    Check(value != nullptr, "allocation failed");
    return std::unique_ptr<T, decltype(Free)>(value, Free);
}

float Value(const Json& object, const char* key)
{
    return object.at(key).get<float>();
}
}

struct Navigation::Impl {
    explicit Impl(const Json& map)
        : mesh(Own<dtNavMesh, dtFreeNavMesh>(dtAllocNavMesh())), query(nullptr, dtFreeNavMeshQuery)
    {
        const auto& source = map.at("navigation");
        const auto& sourceVertices = source.at("vertices");
        auto indices = source.at("indices").get<std::vector<unsigned int>>();
        const auto areas = source.at("areas").get<std::vector<int>>();
        Check(!sourceVertices.empty() && !areas.empty() && indices.size() == 3 * areas.size(),
            "missing Unity triangulation");
        std::vector<float> vertices;
        vertices.reserve(sourceVertices.size() * 3);
        for (const auto& item : sourceVertices) {
            const auto point = UnitySpace::ConvertVector(Vec3(item));
            vertices.insert(vertices.end(), {point.x, point.y, point.z});
        }
        UnitySpace::ConvertTriangles(indices);
        std::vector<int> triangles;
        triangles.reserve(indices.size());
        for (const auto index : indices) {
            Check(index < sourceVertices.size(), "triangle index outside the Unity vertex buffer");
            triangles.push_back(static_cast<int>(index));
        }
        std::vector<unsigned char> recastAreas;
        unsigned int nextAreaFlag = 1;
        for (const int area : areas) {
            Check(area >= 0 && area < static_cast<int>(flags.size()), "invalid Unity area ID");
            if (flags[area] == 0) {
                Check(nextAreaFlag <= 0x8000, "too many active area IDs");
                flags[area] = static_cast<unsigned short>(nextAreaFlag);
                nextAreaFlag <<= 1;
            }
            recastAreas.push_back(static_cast<unsigned char>(area + 1));
        }
        const auto areaCosts = map.at("areaCosts").get<std::vector<float>>();
        std::copy_n(areaCosts.begin(), std::min(areaCosts.size(), costs.size()), costs.begin());

        rcConfig config{};
        config.cs = 0.2f;
        config.ch = 0.05f;
        config.walkableHeight = static_cast<int>(std::ceil(Value(map, "height") / config.ch));
        config.walkableClimb = static_cast<int>(std::floor(Value(map, "climb") / config.ch));
        config.walkableSlopeAngle = Value(map, "slope");
        config.maxEdgeLen = 60;
        config.maxSimplificationError = 1.1f;
        config.maxVertsPerPoly = DT_VERTS_PER_POLYGON;
        config.detailSampleDist = 0.6f;
        config.detailSampleMaxError = 0.1f;
        const int vertexCount = static_cast<int>(sourceVertices.size());
        rcCalcBounds(vertices.data(), vertexCount, config.bmin, config.bmax);
        config.bmax[1] += Value(map, "height");
        rcCalcGridSize(config.bmin, config.bmax, config.cs, &config.width, &config.height);

        rcContext context(false);
        auto heightfield = Own<rcHeightfield, rcFreeHeightField>(rcAllocHeightfield());
        Check(rcCreateHeightfield(&context, *heightfield, config.width, config.height,
            config.bmin, config.bmax, config.cs, config.ch), "create heightfield failed");
        Check(rcRasterizeTriangles(&context, vertices.data(), vertexCount, triangles.data(),
            recastAreas.data(), static_cast<int>(areas.size()), *heightfield, config.walkableClimb),
            "rasterizing Unity triangles failed");
        auto compact = Own<rcCompactHeightfield, rcFreeCompactHeightfield>(rcAllocCompactHeightfield());
        Check(rcBuildCompactHeightfield(&context, config.walkableHeight, config.walkableClimb, *heightfield, *compact),
            "compact heightfield failed");
        heightfield.reset();
        // Unity's exported surface already incorporates the original bake radius.
        Check(rcBuildDistanceField(&context, *compact) && rcBuildRegions(&context, *compact, 0, 0, 16),
            "region construction failed");
        auto contours = Own<rcContourSet, rcFreeContourSet>(rcAllocContourSet());
        Check(rcBuildContours(&context, *compact, config.maxSimplificationError, config.maxEdgeLen, *contours),
            "contour construction failed");
        auto polygons = Own<rcPolyMesh, rcFreePolyMesh>(rcAllocPolyMesh());
        Check(rcBuildPolyMesh(&context, *contours, config.maxVertsPerPoly, *polygons) && polygons->npolys > 0,
            "no valid polygons");
        auto detail = Own<rcPolyMeshDetail, rcFreePolyMeshDetail>(rcAllocPolyMeshDetail());
        Check(rcBuildPolyMeshDetail(&context, *polygons, *compact, config.detailSampleDist,
            config.detailSampleMaxError, *detail), "detail height mesh failed");
        for (int index = 0; index < polygons->npolys; ++index) {
            const int area = polygons->areas[index] - 1;
            Check(area >= 0 && area < static_cast<int>(flags.size()), "polygon lost its area");
            polygons->areas[index] = static_cast<unsigned char>(area);
            polygons->flags[index] = flags[area];
        }

        dtNavMeshCreateParams params{};
        params.verts = polygons->verts;
        params.vertCount = polygons->nverts;
        params.polys = polygons->polys;
        params.polyAreas = polygons->areas;
        params.polyFlags = polygons->flags;
        params.polyCount = polygons->npolys;
        params.nvp = polygons->nvp;
        params.detailMeshes = detail->meshes;
        params.detailVerts = detail->verts;
        params.detailVertsCount = detail->nverts;
        params.detailTris = detail->tris;
        params.detailTriCount = detail->ntris;
        params.walkableHeight = Value(map, "height");
        params.walkableRadius = Value(map, "radius");
        params.walkableClimb = Value(map, "climb");
        params.cs = config.cs;
        params.ch = config.ch;
        params.buildBvTree = true;
        std::copy_n(polygons->bmin, 3, params.bmin);
        std::copy_n(polygons->bmax, 3, params.bmax);
        unsigned char* packed = nullptr;
        int bytes = 0;
        Check(dtCreateNavMeshData(&params, &packed, &bytes), "Detour data construction failed");
        if (dtStatusFailed(mesh->init(packed, bytes, DT_TILE_FREE_DATA))) {
            dtFree(packed);
            Check(false, "Detour initialization failed");
        }
        ResetQuery();
    }

    void ResetQuery()
    {
        auto next = Own<dtNavMeshQuery, dtFreeNavMeshQuery>(dtAllocNavMeshQuery());
        Check(dtStatusSucceed(next->init(mesh.get(), 8192)), "Detour query initialization failed");
        query = std::move(next);
    }

    dtQueryFilter Filter(int mask) const
    {
        dtQueryFilter filter;
        unsigned short allowed = 0;
        for (unsigned int area = 0; area < flags.size(); ++area) {
            if (static_cast<unsigned int>(mask) & (1u << area)) {
                allowed |= flags[area];
            }
            filter.setAreaCost(static_cast<int>(area), costs[area] > 0 ? costs[area] : 1);
        }
        filter.setIncludeFlags(allowed);
        return filter;
    }

    dtPolyRef Nearest(glm::vec3 point, float radius, const dtQueryFilter& filter, glm::vec3& result) const
    {
        const glm::vec3 extents(radius);
        dtPolyRef reference = 0;
        if (dtStatusFailed(query->findNearestPoly(glm::value_ptr(point), glm::value_ptr(extents), &filter,
                &reference, glm::value_ptr(result)))) {
            return 0;
        }
        return reference != 0 && glm::distance(point, result) <= radius + 0.001f ? reference : 0;
    }

    std::unique_ptr<dtNavMesh, decltype(&dtFreeNavMesh)> mesh;
    std::unique_ptr<dtNavMeshQuery, decltype(&dtFreeNavMeshQuery)> query;
    std::array<unsigned short, 32> flags{};
    std::array<float, 32> costs{};
};

Navigation::Navigation(const Json& map) : impl(std::make_unique<Impl>(map))
{
}

Navigation::~Navigation() = default;

void Navigation::ResetQuery()
{
    impl->ResetQuery();
}

std::optional<glm::vec3> Navigation::Project(glm::vec3 point, float radius, int areaMask) const
{
    glm::vec3 result(0);
    const auto filter = impl->Filter(areaMask);
    return impl->Nearest(point, radius, filter, result) ? std::optional<glm::vec3>(result) : std::nullopt;
}

NavPath Navigation::FindPath(glm::vec3 from, glm::vec3 to, int areaMask, float sampleRadius) const
{
    const CpuWorkScope cpuWork("cpu_ai_find_path");
    const auto filter = impl->Filter(areaMask);
    glm::vec3 start(0), end(0);
    const auto startRef = impl->Nearest(from, sampleRadius, filter, start);
    const auto endRef = impl->Nearest(to, sampleRadius, filter, end);
    if (!startRef || !endRef) {
        return {};
    }
    std::array<dtPolyRef, 512> polygons{};
    int count = 0;
    if (dtStatusFailed(impl->query->findPath(startRef, endRef, glm::value_ptr(start), glm::value_ptr(end),
            &filter, polygons.data(), &count, static_cast<int>(polygons.size()))) || count == 0) {
        return {};
    }
    const bool complete = polygons[count - 1] == endRef;
    if (!complete && dtStatusFailed(impl->query->closestPointOnPoly(polygons[count - 1],
            glm::value_ptr(end), glm::value_ptr(end), nullptr))) {
        return {};
    }
    std::array<float, 512 * 3> points{};
    int corners = 0;
    if (dtStatusFailed(impl->query->findStraightPath(glm::value_ptr(start), glm::value_ptr(end), polygons.data(),
            count, points.data(), nullptr, nullptr, &corners, static_cast<int>(points.size() / 3)))) {
        return {};
    }
    NavPath result;
    result.complete = complete;
    for (int index = 0; index < corners; ++index) {
        result.corners.emplace_back(points[index * 3], points[index * 3 + 1], points[index * 3 + 2]);
    }
    return result;
}

glm::vec3 Navigation::MoveOnSurface(glm::vec3 from, glm::vec3 to, int areaMask) const
{
    const auto filter = impl->Filter(areaMask);
    glm::vec3 start(0), final(0);
    const auto startRef = impl->Nearest(from, 0.7f, filter, start);
    if (!startRef) {
        return from;
    }
    std::array<dtPolyRef, 16> visited{};
    int count = 0;
    if (dtStatusFailed(impl->query->moveAlongSurface(startRef, glm::value_ptr(start), glm::value_ptr(to),
            &filter, glm::value_ptr(final), visited.data(), &count, static_cast<int>(visited.size()))) || count == 0) {
        return from;
    }
    if (dtStatusFailed(impl->query->getPolyHeight(visited[count - 1], glm::value_ptr(final), &final.y))) {
        final.y = start.y;
    }
    return final;
}
}
