#pragma once

#include <cstdint>
#include <random>

namespace GameRandom {
// Spell out the Windows reference sequence so STL distribution differences cannot change a saved seed.
inline std::uint32_t Below(std::mt19937& random, std::uint32_t count)
{
    const auto threshold = (std::uint32_t{0} - count) % count;
    std::uint64_t product;
    do {
        product = static_cast<std::uint64_t>(random()) * count;
    } while (static_cast<std::uint32_t>(product) < threshold);
    return static_cast<std::uint32_t>(product >> 32);
}

inline double Unit(std::mt19937& random)
{
    return static_cast<double>(random()) * 0x1p-32;
}

inline float Range(std::mt19937& random, float minimum, float maximum)
{
    const auto unit = static_cast<float>(random() >> 8) * 0x1p-24f;
    return unit * (maximum - minimum) + minimum;
}
}
