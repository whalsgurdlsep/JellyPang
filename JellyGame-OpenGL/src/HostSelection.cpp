#include "HostSelection.h"

namespace JellyServer {
HostChoice SelectHost(HostPolicy policy, const std::vector<MatchPlan::Player>& players,
    const std::map<std::string, ClientInfo>& clients)
{
    HostChoice choice;
    if (policy == HostPolicy::Internal) {
        return choice;
    }
    const bool web = policy == HostPolicy::WebOnly;
    bool mixed = false;
    for (const auto& player : players) {
        const auto found = clients.find(player.id);
        const auto client = found == clients.end() ? ClientInfo{} : found->second;
        const bool suitable = web ? client.platform == "web" : client.platform == "windows" || client.platform == "android";
        if (suitable && (web ? client.canHostWasm : client.canHost)) {
            if (choice.playerId.empty()) {
                choice.playerId = player.id;
            }
            continue;
        }
        mixed |= !suitable;
        choice.reason += (choice.reason.empty() ? "" : ", ") + player.id +
            (suitable ? " cannot host" : web ? " is no browser" : " is no app");
    }
    if (web && mixed) {
        choice.playerId.clear();
    }
    return choice;
}
}
