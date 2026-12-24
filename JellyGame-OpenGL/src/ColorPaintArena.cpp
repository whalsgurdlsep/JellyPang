#include "ColorPaintArena.h"

#include "GameRandom.h"
#include "UnitySpace.h"

#include <algorithm>
#include <cmath>

namespace JellyCore {
namespace {
int Cell(double coordinate)
{
    return static_cast<int>(std::floor(coordinate / 8.0));
}

glm::dvec2 Xz(glm::dvec3 point)
{
    return {point.x, point.z};
}

float Rounded(double value)
{
    return static_cast<float>(std::floor(value * 100.0 + 0.5) / 100.0);
}

glm::dvec3 Position(const Json& source)
{
    return UnitySpace::ConvertVector(StageAsset::Vec3(source));
}

bool SpawnHeight(double y, double plazaTop)
{
    return (y >= -31.5 && y <= -27.0) || (y >= -9.5 && y <= plazaTop);
}
}

ColorPaintArena::ColorPaintArena(const Json& scene, std::uint32_t seed) : random(seed)
{
    const auto& nav = scene.at("map").at("navigation");
    std::vector<glm::dvec3> vertices;
    for (const auto& vertex : nav.at("vertices")) {
        vertices.push_back(Position(vertex));
    }
    const auto& indices = nav.at("indices");
    for (std::size_t i = 0; i + 2 < indices.size(); i += 3) {
        const auto& a = vertices.at(indices.at(i).get<std::size_t>());
        const auto& b = vertices.at(indices.at(i + 1).get<std::size_t>());
        const auto& c = vertices.at(indices.at(i + 2).get<std::size_t>());
        const auto low = glm::min(a, glm::min(b, c));
        const auto high = glm::max(a, glm::max(b, c));
        for (int x = Cell(low.x); x <= Cell(high.x); ++x) {
            for (int z = Cell(low.z); z <= Cell(high.z); ++z) {
                cells[{x, z}].push_back(triangles.size());
            }
        }
        triangles.push_back({a, b, c});
    }

    std::vector<glm::dvec3> spawns;
    for (const auto& source : scene.at("jellies")) {
        auto point = Position(source.at("position"));
        if (SpawnHeight(point.y, -5.0)) {
            if (const auto y = Height(Xz(point), point.y - 1.35, 3.5)) {
                point.y = *y;
                spawns.push_back(point);
            }
        }
    }
    const auto stride = std::max<std::size_t>(1, triangles.size() / 260);
    for (std::size_t i = 0; spawns.size() < 44 && i < triangles.size(); i += stride) {
        const auto& triangle = triangles[i];
        const auto center = (triangle.a + triangle.b + triangle.c) / 3.0;
        if (SpawnHeight(center.y, -5.5) && std::none_of(spawns.begin(), spawns.end(), [&](const auto& point) {
            return glm::distance(Xz(point), Xz(center)) < 9.0;
        })) {
            spawns.push_back(center);
        }
    }
    if (spawns.empty()) {
        for (int x = -3; x <= 3; ++x) {
            for (int z = -3; z <= 3; ++z) {
                spawns.emplace_back(-104.8 + x * 8, -18.4, -52.7 + z * 8);
            }
        }
    }
    for (std::size_t i = 0; i < spawns.size(); ++i) {
        const auto& point = spawns[i];
        auto& jelly = jellies.emplace_back();
        jelly.id = "pj-" + std::to_string(i + 1);
        jelly.position = {Rounded(point.x), Rounded(point.y), Rounded(point.z)};
        jelly.visualTemplate = 0;
        jelly.aiEnabled = i % 2 == 0 || i % 5 == 1;
        const auto home = Xz(point);
        const auto target = jelly.aiEnabled ? Target(point, home) : home;
        walkers.push_back({home, target, 3.4 + GameRandom::Unit(random) * 2.2, 200 + GameRandom::Below(random, 1200)});
    }
}

std::optional<double> ColorPaintArena::Height(glm::dvec2 point, double reference, double tolerance) const
{
    const auto cell = cells.find({Cell(point.x), Cell(point.y)});
    if (cell == cells.end()) {
        return {};
    }
    std::optional<double> height;
    for (const auto index : cell->second) {
        const auto& t = triangles[index];
        const auto b = Xz(t.b - t.a), c = Xz(t.c - t.a), p = point - Xz(t.a);
        const auto determinant = b.x * c.y - b.y * c.x;
        if (determinant * determinant < 1e-6) {
            continue;
        }
        const double u = (p.x * c.y - p.y * c.x) / determinant;
        const double v = (b.x * p.y - b.y * p.x) / determinant;
        if (u >= -0.01 && v >= -0.01 && u + v <= 1.01) {
            const double y = t.a.y + u * (t.b.y - t.a.y) + v * (t.c.y - t.a.y);
            const double distance = std::abs(y - reference);
            if (distance <= tolerance && (!height || distance < std::abs(*height - reference))) {
                height = y;
            }
        }
    }
    return height;
}

glm::dvec2 ColorPaintArena::Target(glm::dvec3 position, glm::dvec2 home)
{
    const auto current = Xz(position);
    const bool returning = glm::distance(current, home) > 22.0;
    for (int attempt = 0; attempt < 16; ++attempt) {
        const double angle = GameRandom::Unit(random) * glm::two_pi<double>();
        const double radius = returning ? 3.0 + 8.0 * GameRandom::Unit(random) : 4.5 + 11.0 * GameRandom::Unit(random);
        const auto target = (returning ? home : current) + glm::dvec2(std::cos(angle), std::sin(angle)) * radius;
        if (Height(target, position.y, 4.0)) {
            return target;
        }
    }
    return home;
}

bool ColorPaintArena::Advance(Counter elapsedMs)
{
    const bool changed = elapsedMs >= nextStepMs;
    while (elapsedMs >= nextStepMs) {
        Step(nextStepMs);
        nextStepMs += 50;
    }
    return changed;
}

void ColorPaintArena::Step(Counter nowMs)
{
    for (std::size_t i = 0; i < jellies.size(); ++i) {
        auto& jelly = jellies[i];
        auto& walker = walkers[i];
        jelly.walking = false;
        if (!jelly.aiEnabled || nowMs < walker.waitUntilMs) {
            continue;
        }
        const auto position = Xz(jelly.position);
        const auto distance = glm::distance(position, walker.target);
        if (distance < 0.75) {
            walker.waitUntilMs = nowMs + 600 + GameRandom::Below(random, 1200);
            walker.target = Target(jelly.position, walker.home);
            continue;
        }
        const auto direction = (walker.target - position) / distance;
        const auto next = position + direction * std::min(distance, walker.speed * 0.05);
        const auto height = Height(next, jelly.position.y, 1.6);
        if (!height || !Height(next + direction * 0.7, *height, 1.8)) {
            walker.waitUntilMs = nowMs + 150 + GameRandom::Below(random, 300);
            walker.target = Target(jelly.position, walker.home);
            continue;
        }
        jelly.position = {Rounded(next.x), Rounded(*height), Rounded(next.y)};
        jelly.rotation = glm::quatLookAtRH(glm::vec3(direction.x, 0, direction.y), glm::vec3(0, 1, 0));
        jelly.walking = true;
        jelly.walkTime += 0.05f;
    }
}
}
