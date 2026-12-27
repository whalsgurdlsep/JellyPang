#pragma once

#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

// Timings in milliseconds, measured from the room clock (JellyPang df08f80).
namespace JellyCore::RoomFlow {
inline constexpr int readyMs = 5000, voteMs = 10000, finalVoteMs = 1500;
inline constexpr int rouletteMs = 4500, spinMs = 3400, countdownMs = 3400, resultsMs = 5000;
inline constexpr std::size_t nicknameLimit = 14;
// How long a player who lost the connection during a match keeps the place in it.
inline constexpr int rejoinMs = 60000;

inline std::size_t RequiredReady(std::size_t players)
{
    return std::max<std::size_t>(2, players / 2 + 1);
}

struct Ticket {
    std::string playerId, playerName, modeId;
};

// Keep duplicate mode votes. Only the authority draws a single index from this list.
inline std::vector<Ticket> Tickets(const std::vector<Ticket>& roster, const std::vector<std::string>& modes)
{
    std::vector<Ticket> tickets;
    for (const auto& vote : roster) {
        if (std::find(modes.begin(), modes.end(), vote.modeId) != modes.end()) {
            tickets.push_back(vote);
        }
    }
    if (tickets.empty()) {
        for (const auto& mode : modes) {
            tickets.push_back({"system", "DEFAULT", mode});
        }
    }
    return tickets;
}

inline int LandingIndex(int count, int winner)
{
    if (count < 1 || winner < 0 || winner >= count) {
        return -1;
    }
    const int repeats = std::max(6, (32 + count - 1) / count);
    return (repeats - 2) * count + winner;
}

inline float RouletteCenter(int remainingMs, int landing)
{
    const float t = std::clamp((rouletteMs - remainingMs) / float(spinMs), 0.0f, 1.0f);
    const float tail = (1 - t) * (1 - t);
    // Five cards fit on the native canvas, with the third under the pointer at rest.
    return landing - (landing - 2) * tail * tail;
}

inline const char* Countdown(int remainingMs)
{
    return remainingMs > 2400 ? "3" : remainingMs > 1400 ? "2" : remainingMs > 400 ? "1" : "START!";
}
}
