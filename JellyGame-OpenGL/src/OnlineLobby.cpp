#include "OnlineLobby.h"

#include "ModeRules.h"

#include <algorithm>

namespace StageFive {
using namespace JellyCore::RoomFlow;

namespace {
std::string Name(const std::string& name, const std::string& id)
{
    if (name.empty() || std::any_of(name.begin(), name.end(), [](unsigned char c) { return c >= 128; })) {
        return id == "system" ? "DEFAULT" : id.substr(0, nicknameLimit);
    }
    return name.substr(0, nicknameLimit);
}
}

void OnlineLobby::Receive(const StageAsset::Json& message, TimePoint received, std::chrono::milliseconds transit)
{
    const auto next = message.value("phase", phase);
    if (next != phase) {
        phase = next;
        deadline.reset();
        tickets.clear();
        winner = -1;
        if (phase == "waiting" || phase == "voting") {
            votes.clear();
        }
        if (phase == "waiting") {
            readyIds.clear();
        }
    }
    if (message.contains("phaseEndsAtMs")) {
        deadline.reset();
        const auto& end = message.at("phaseEndsAtMs");
        if (end.is_number_integer() && message.contains("serverTimeMs")) {
            const auto server = message.at("serverTimeMs").get<std::int64_t>();
            const auto finish = end.get<std::int64_t>();
            if (server >= 0 && finish >= 0 && finish - server <= 60000) {
                deadline = received + std::chrono::milliseconds(std::max<std::int64_t>(0, finish - server)) - transit;
            }
        }
    }
    if (message.contains("players") && message.at("players").is_array()) {
        players.clear();
        for (const auto& p : message.at("players")) {
            const auto id = p.at("id").get<std::string>();
            players.emplace_back(id, Name(p.value("name", ""), id));
        }
        playerCount = players.size();
    }
    if (message.contains("playerCount")) {
        playerCount = message.at("playerCount").get<std::size_t>();
    }
    required = message.value("requiredMajority", message.value("requiredReady", RequiredReady(playerCount.value_or(0))));
    if (message.contains("readyPlayerIds") && message.at("readyPlayerIds").is_array()) {
        readyIds = message.at("readyPlayerIds").get<std::set<std::string>>();
    }
    if (phase == "voting" && message.contains("votes") && message.at("votes").is_object()) {
        votes.clear();
        // C++ maps player IDs to modes. The JS host sends counts keyed by mode instead.
        for (const auto& [key, value] : message.at("votes").items()) {
            if (value.is_string() && JellyCore::SupportedMode(value.get<std::string>())) {
                ++votes[value.get<std::string>()];
            } else if (value.is_number_integer() && JellyCore::SupportedMode(key)) {
                votes[key] = std::clamp(value.get<int>(), 0, 4);
            }
        }
    }
    if (phase == "roulette" && message.contains("rouletteTickets")) {
        tickets.clear();
        winner = -1;
        const auto& list = message.at("rouletteTickets");
        if (!list.is_array() || list.empty() || list.size() > 4 || !message.contains("winningTicketIndex") ||
            !message.at("winningTicketIndex").is_number_integer()) {
            return;
        }
        for (const auto& ticket : list) {
            const auto id = ticket.at("playerId").get<std::string>();
            const auto mode = ticket.at("modeId").get<std::string>();
            if (!JellyCore::SupportedMode(mode)) {
                return;
            }
            tickets.push_back({id, Name(ticket.value("playerName", ""), id), mode});
        }
        const auto index = message.at("winningTicketIndex").get<std::size_t>();
        if (index < tickets.size() && message.value("selectedModeId", tickets[index].modeId) == tickets[index].modeId) {
            winner = static_cast<int>(index);
        }
    }
}

int OnlineLobby::Remaining(TimePoint now) const
{
    return deadline ? static_cast<int>(std::clamp<std::int64_t>(
        std::chrono::duration_cast<std::chrono::milliseconds>(*deadline - now).count(), 0, 60000)) : 0;
}

void OnlineLobby::Show(OnlinePanel& panel, const std::vector<std::string>& modes, const std::string& choice,
    bool ready, TimePoint now) const
{
    const int remaining = Remaining(now);
    const auto seconds = std::to_string((remaining + 999) / 1000) + "S";
    if (phase == "waiting") {
        if (playerCount) {
            panel.detail = std::to_string(*playerCount) + (*playerCount == 1 ? " PLAYER" : " PLAYERS") +
                "   READY " + std::to_string(readyIds.size()) +
                "/" + std::to_string(required);
        }
        if (deadline) {
            panel.progress = std::clamp(remaining / float(readyMs), 0.0f, 1.0f);
            panel.detail += "   VOTE IN " + seconds;
        }
        if (!CanReady() && panel.notice.empty()) {
            panel.notice = "WAITING FOR ANOTHER PLAYER";
        } else {
            panel.buttons.push_back({"ready", ready ? "CANCEL READY" : "READY", ready});
        }
        for (const auto& [id, name] : players) {
            panel.roster.push_back({name, readyIds.count(id) != 0});
        }
    } else if (phase == "voting") {
        const int tenths = (remaining + 50) / 100;
        panel.detail = deadline ? "VOTE   " + std::to_string(tenths / 10) + "." +
            std::to_string(tenths % 10) + "S" : "CHOOSE A MODE";
        panel.voting = true;
        panel.progress = deadline ? std::clamp(remaining / float(voteMs), 0.0f, 1.0f) : 0;
        for (const auto& mode : modes) {
            const auto it = votes.find(mode);
            const auto count = it == votes.end() ? 0 : it->second;
            panel.buttons.push_back({mode, mode + "   " + std::to_string(count), mode == choice});
        }
    } else if (phase == "roulette") {
        panel.detail = "DRAWING A VOTE";
        if (winner >= 0 && deadline) {
            auto& draw = panel.roulette.emplace();
            draw.tickets = tickets;
            draw.landing = LandingIndex(static_cast<int>(tickets.size()), winner);
            draw.center = RouletteCenter(remaining, draw.landing);
            draw.landed = remaining <= rouletteMs - spinMs;
            if (draw.landed) {
                panel.detail = tickets[winner].modeId + "   /   " + tickets[winner].playerName;
            }
        }
    } else if (phase == "countdown" && deadline) {
        panel.countdown = Countdown(remaining);
    }
}
}
