#pragma once

#include "RoomRules.h"

#include <map>
#include <string>
#include <vector>

namespace JellyServer {
// Who judges the matches of a room. The server decides this, never a client.
enum class HostPolicy {
    // The server runs every world itself.
    Internal,
    // The Windows or Android app that has been in the room the longest. Without one no match starts.
    // The server cannot tell whether an app judges honestly, so this is for people who trust each other.
    AppOnly,
    // Among people who all play on the web, the browser that has been in the room the longest and can run
    // the C++ core as WebAssembly. With anyone else in the room, or without such a browser, no match starts.
    // It is for people who trust each other too.
    WebOnly,
    // Chosen again for every match: an app as in AppOnly if there is one in the room, and among people who all
    // play on the web a browser as in WebOnly. No match starts while someone does not say what they play on.
    Auto,
    // The same, but the server judges if nobody else can and every client is known to accept that.
    AutoFallback
};

// Limits for a player who judges.
struct RelayLimits {
    // Without a newer state for this long the match ends. A guest gives up after 12 seconds, so this comes first.
    std::chrono::milliseconds state{8000};
    // How long the separate result may stay behind the last state.
    std::chrono::milliseconds result{3000};
};

// What a client says about itself when it joins.
struct ClientInfo {
    std::string platform;
    // An app that can judge. Browsers never say so.
    bool canHost = false;
    // A browser that can judge with a WebAssembly module this server knows.
    bool canHostWasm = false;
    // Plays matches that the server judges.
    bool supportsServerHost = false;
    // Could not run the world of an earlier match since it joined, so anyone else goes first.
    bool failedToJudge = false;
};

enum class HostKind { Nobody, Server, App, Browser };

struct HostChoice {
    HostKind kind = HostKind::Nobody;
    // Empty unless a player judges.
    std::string playerId;
    // For the server log: why each of the others was passed over.
    std::string reason;
};

// Picks the judge among the fixed players of one match, listed in the order they joined.
HostChoice SelectHost(HostPolicy policy, const std::vector<MatchPlan::Player>& players,
    const std::map<std::string, ClientInfo>& clients);
}
