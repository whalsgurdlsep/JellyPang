#pragma once

#include <glm/glm.hpp>

#include <cstddef>
#include <random>
#include <set>
#include <string>
#include <vector>

namespace StageThree {
struct PatrolCursor {
    std::size_t Next(std::size_t count);

private:
    std::size_t index = 0;
    bool forward = true;
};

struct CurveKey {
    float time, value, inTangent, outTangent;
};

float CurveValue(const std::vector<CurveKey>& keys, float time);
std::size_t WeightedIndex(const std::vector<double>& weights, double chance);

class MachineClock {
public:
    MachineClock(double clipSeconds, double cooldown);
    std::size_t Advance(double seconds);
    float Progress() const;
    double Time() const { return elapsed; }

private:
    double duration, period, next, elapsed = 0;
};

enum class MilkEvent { None, Entered, Exited, Consumed };

class MilkContact {
public:
    explicit MilkContact(double respawnSeconds) : respawnSeconds(respawnSeconds) {}
    bool Advance(double seconds);
    MilkEvent Touch(bool overlaps, bool canShrink, const std::string& id = {});
    void Forget(const std::string& id) { stepping.erase(id); }
    bool IsVisible() const { return remaining <= 0; }
    bool IsStepping(const std::string& id = {}) const { return stepping.count(id) != 0; }

private:
    double respawnSeconds, remaining = 0;
    std::set<std::string> stepping;
};

class FluidFlow {
public:
    FluidFlow(double interval, float flowForce, float buoyancy, float waveSpeed, float waveForce, std::mt19937& random);
    void Advance(double seconds, std::mt19937& random);
    glm::vec3 Acceleration(float bodyY, float surfaceY) const;

private:
    void ChangeDirection(std::mt19937& random);

    double interval, remaining, time = 0;
    float flowForce, buoyancy, waveSpeed, waveForce;
    glm::vec2 direction{1, 0};
};
}
