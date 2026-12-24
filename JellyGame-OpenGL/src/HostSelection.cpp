#include "HostSelection.h"

namespace JellyServer {
HostChoice SelectHost(HostPolicy policy, const std::vector<MatchPlan::Player>& players,
    const std::map<std::string, ClientInfo>& clients)
{
    HostChoice choice;
    if (policy != HostPolicy::AppOnly) {
        return choice;
    }
    for (const auto& player : players) {
        const auto client = clients.find(player.id);
        const bool app = client != clients.end() &&
            (client->second.platform == "windows" || client->second.platform == "android");
        if (app && client->second.canHost) {
            choice.playerId = player.id;
            break;
        }
        choice.reason += (choice.reason.empty() ? "" : ", ") + player.id + (app ? " cannot host" : " is no app");
    }
    return choice;
}
}
