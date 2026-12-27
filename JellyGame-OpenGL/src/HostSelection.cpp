#include "HostSelection.h"

#include <algorithm>

namespace JellyServer {
HostChoice SelectHost(HostPolicy policy, const std::vector<MatchPlan::Player>& players,
    const std::map<std::string, ClientInfo>& clients)
{
    HostChoice choice;
    if (policy == HostPolicy::Internal) {
        choice.kind = HostKind::Server;
        return choice;
    }
    const auto clientOf = [&](const MatchPlan::Player& player) {
        const auto found = clients.find(player.id);
        return found == clients.end() ? ClientInfo{} : found->second;
    };
    const bool automatic = policy == HostPolicy::Auto || policy == HostPolicy::AutoFallback;
    const bool web = policy == HostPolicy::WebOnly || (automatic && std::all_of(players.begin(), players.end(),
        [&](const auto& player) { return clientOf(player).platform == "web"; }));
    std::string failed;
    bool unclear = false, acceptServer = policy == HostPolicy::AutoFallback;
    for (const auto& player : players) {
        const auto client = clientOf(player);
        const bool app = client.platform == "windows" || client.platform == "android";
        const bool suitable = web ? client.platform == "web" : app;
        const bool able = suitable && (web ? client.canHostWasm : client.canHost);
        const bool known = app || client.platform == "web";
        unclear |= web ? !suitable : automatic && !known;
        acceptServer &= known && client.supportsServerHost;
        if (able) {
            auto& place = client.failedToJudge ? failed : choice.playerId;
            if (place.empty()) {
                place = player.id;
            }
            if (!client.failedToJudge) {
                continue;
            }
        }
        choice.reason += (choice.reason.empty() ? "" : ", ") + player.id +
            (able ? " failed before" : suitable ? " cannot host" : web ? " is no browser" : " is no app");
    }
    if (unclear) {
        choice.playerId.clear();
    } else if (choice.playerId.empty() && acceptServer) {
        choice.kind = HostKind::Server;
        return choice;
    } else if (choice.playerId.empty()) {
        // Nobody else is left, and it may work this time.
        choice.playerId = failed;
    }
    if (!choice.playerId.empty()) {
        choice.kind = web ? HostKind::Browser : HostKind::App;
    }
    return choice;
}
}
