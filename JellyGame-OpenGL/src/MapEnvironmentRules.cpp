#include "MapEnvironmentRules.h"
#include "GameRandom.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace StageThree {
std::size_t PatrolCursor::Next(std::size_t count)
{
    if (count <= 1) {
        return 0;
    }
    const auto result = index;
    if (index == 0) {
        forward = true;
    } else if (index == count - 1) {
        forward = false;
    }
    if (forward) {
        ++index;
    } else {
        --index;
    }
    return result;
}

float CurveValue(const std::vector<CurveKey>& keys, float time)
{
    if (keys.empty()) {
        return std::clamp(time, 0.0f, 1.0f);
    }
    const auto next = std::upper_bound(keys.begin(), keys.end(), time,
        [](float value, const CurveKey& key) { return value < key.time; });
    if (next == keys.begin()) {
        return keys.front().value;
    }
    if (next == keys.end()) {
        return keys.back().value;
    }
    const auto& lower = *std::prev(next);
    const float length = next->time - lower.time;
    const float x = (time - lower.time) / length;
    const float x2 = x * x, x3 = x2 * x;
    return (2 * x3 - 3 * x2 + 1) * lower.value + (x3 - 2 * x2 + x) * length * lower.outTangent +
        (-2 * x3 + 3 * x2) * next->value + (x3 - x2) * length * next->inTangent;
}

std::size_t WeightedIndex(const std::vector<double>& weights, double chance)
{
    double sum = 0;
    for (const double weight : weights) {
        sum += std::max(0.0, weight);
    }
    if (sum <= 0) {
        throw std::invalid_argument("The machine needs a positive spawn weight.");
    }
    double target = std::clamp(chance, 0.0, std::nextafter(1.0, 0.0)) * sum;
    std::size_t lastPositive = 0;
    for (std::size_t index = 0; index < weights.size(); ++index) {
        if (weights[index] > 0) {
            lastPositive = index;
            if (target < weights[index]) {
                return index;
            }
            target -= weights[index];
        }
    }
    return lastPositive;
}

MachineClock::MachineClock(double clipSeconds, double cooldown)
    : duration(clipSeconds), period(std::max(clipSeconds, cooldown)), next(clipSeconds)
{
    if (duration < 0 || period <= 0) {
        throw std::invalid_argument("Invalid machine cycle.");
    }
}

std::size_t MachineClock::Advance(double seconds)
{
    elapsed += seconds;
    std::size_t spawns = 0;
    while (next <= elapsed + 1e-8) {
        ++spawns;
        next += period;
    }
    return spawns;
}

float MachineClock::Progress() const
{
    if (duration == 0) {
        return 0;
    }
    const double cycleStart = next - duration;
    return static_cast<float>(std::clamp((elapsed - cycleStart) / duration, 0.0, 1.0));
}

bool MilkContact::Advance(double seconds)
{
    if (remaining > 0) {
        remaining -= seconds;
        return remaining <= 0;
    }
    return false;
}

MilkEvent MilkContact::Touch(bool overlaps, bool canShrink, const std::string& id)
{
    overlaps = overlaps && IsVisible();
    if (overlaps == IsStepping(id)) {
        return MilkEvent::None;
    }
    if (!overlaps) {
        stepping.erase(id);
        return MilkEvent::Exited;
    }
    stepping.insert(id);
    if (!canShrink) {
        return MilkEvent::Entered;
    }
    remaining = respawnSeconds;
    return MilkEvent::Consumed;
}

FluidFlow::FluidFlow(double interval, float flowForce, float buoyancy, float waveSpeed, float waveForce, std::mt19937& random)
    : interval(interval), remaining(interval), flowForce(flowForce), buoyancy(buoyancy), waveSpeed(waveSpeed), waveForce(waveForce)
{
    if (interval <= 0) {
        throw std::invalid_argument("Invalid chocolate direction interval.");
    }
    ChangeDirection(random);
}

void FluidFlow::ChangeDirection(std::mt19937& random)
{
#ifdef JELLYGAME_PORTABLE_MAP_RANDOM
    const glm::vec2 value{GameRandom::Range(random, -1, 1), GameRandom::Range(random, -1, 1)};
#else
    std::uniform_real_distribution<float> coordinate(-1, 1);
    const glm::vec2 value(coordinate(random), coordinate(random));
#endif
    if (glm::dot(value, value) > 1e-10f) {
        direction = glm::normalize(value);
    }
}

void FluidFlow::Advance(double seconds, std::mt19937& random)
{
    time += seconds;
    remaining -= seconds;
    while (remaining <= 0) {
        ChangeDirection(random);
        remaining += interval;
    }
}

glm::vec3 FluidFlow::Acceleration(float bodyY, float surfaceY) const
{
    const float wave = static_cast<float>(std::sin(time * waveSpeed)) * waveForce;
    return {direction.x * flowForce, wave + (bodyY < surfaceY ? buoyancy : 0), direction.y * flowForce};
}
}
