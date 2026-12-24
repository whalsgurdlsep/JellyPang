#pragma once

#include "ContentSource.h"
#include "OnlinePanel.h"

#include <chrono>
#include <map>
#include <set>

namespace StageFive {
// Lobby presentation is driven only by room messages. Rendering a draw never selects a mode.
class OnlineLobby {
public:
    using TimePoint = std::chrono::steady_clock::time_point;
    void Receive(const StageAsset::Json& message, TimePoint received, std::chrono::milliseconds transit);
    void Show(OnlinePanel& panel, const std::vector<std::string>& modes, const std::string& choice,
        bool ready, TimePoint now) const;
    bool CanReady() const { return players.empty() || players.size() >= 2; }
    bool ReturnsToRoom() const { return phase == "ended" && deadline.has_value(); }
    int Remaining(TimePoint now) const;

private:
    std::string phase;
    std::optional<std::size_t> playerCount;
    std::size_t required = 2;
    std::set<std::string> readyIds;
    std::map<std::string, int> votes;
    std::vector<JellyCore::RoomFlow::Ticket> tickets;
    std::vector<std::pair<std::string, std::string>> players;
    int winner = -1;
    std::optional<TimePoint> deadline;
};
}
