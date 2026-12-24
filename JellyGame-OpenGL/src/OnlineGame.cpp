#include "OnlineGame.h"

#include "ModeRules.h"

#include <algorithm>
#include <map>
#include <random>
#include <stdexcept>
#include <utility>

namespace StageFive {
using namespace std::chrono_literals;
using Kind = NetworkEvent::Kind;

namespace {
std::int64_t ClockMilliseconds(TimePoint time)
{
    return std::chrono::duration_cast<std::chrono::milliseconds>(time.time_since_epoch()).count();
}

std::string Nickname()
{
    return "JELLY" + std::to_string(1000 + std::random_device{}() % 9000);
}

// The server lets only an app on one of these judge a match.
#ifdef __ANDROID__
constexpr const char* platform = "android";
#else
constexpr const char* platform = "windows";
#endif

std::string AbortNotice(const std::string& reason)
{
    if (reason == "host_left") {
        return "THE HOST LEFT";
    }
    if (reason == "host_stalled") {
        return "THE HOST STOPPED RESPONDING";
    }
    return reason == "no_eligible_host" ? "NO APP CAN HOST THIS MATCH" : "MATCH ABORTED";
}

// 128 random bits. The operating system provides them on Windows and Android.
std::string SessionToken()
{
    constexpr auto digits = "0123456789abcdef";
    std::random_device random;
    std::string token;
    while (token.size() < 32) {
        token += digits[random() % 16];
    }
    return token;
}

std::string DisplayName(const std::string& name, const std::string& id)
{
    // The exported HUD atlas only contains Latin letters, numbers and basic punctuation.
    constexpr auto letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const bool supported = name.find_first_of(letters) != std::string::npos &&
        std::none_of(name.begin(), name.end(), [](unsigned char c) { return c >= 128; });
    const auto& text = supported ? name : id;
    return text.size() <= 12 ? text : text.substr(0, 5) + ".." + text.substr(text.size() - 5);
}
}

OnlineGame::OnlineGame(ClientSessionController& sessions, StageAsset::ContentSource content, UserFiles files)
    : sessions(sessions), content(std::move(content)), nickname(files.ReadNickname()), files(std::move(files))
{
    if (nickname.empty()) {
        nickname = Nickname();
    }
}

OnlineGame::~OnlineGame()
{
    Leave();
}

void OnlineGame::Leave()
{
    if (transport && !localId.empty()) {
        // Without this message the server would keep the place of this player for a return.
        transport->Send(server, Json{{"type", "leave"}}.dump());
    }
}

void OnlineGame::CloseConnection()
{
    match.reset();
    transport.reset();
    sessions.StopSession();
    server = 0;
    seen.clear();
    lobby = {};
    localId.clear();
    phase.clear();
    ready = pending = false;
    panel.action.clear();
    nextPing = {};
    outstandingPing.reset();
    transit = {};
}

void OnlineGame::Disconnect(std::string reason)
{
    Leave();
    CloseConnection();
    reconnection.reset();
    sessionToken.clear();
    rooms.clear();
    modes.clear();
    editingName = false;
    draftName.clear();
    room.clear();
    mode.clear();
    roomIndex = 0;
    notice = std::move(reason);
}

// The server goes on with the match and lets the player with the same session token continue in it.
void OnlineGame::StartReconnecting(TimePoint now)
{
    CloseConnection();
    notice.clear();
    if (!reconnection) {
        reconnection = Reconnection{now + std::chrono::milliseconds(JellyCore::RoomFlow::rejoinMs), now};
    }
}

void OnlineGame::Reconnect(TimePoint now)
{
    if (now >= reconnection->until) {
        throw OnlineError("CONNECTION LOST");
    }
    if (now >= reconnection->nextAttempt) {
        // A new transport also notices that the phone has moved to another network.
        transport = std::make_unique<RoomTransport>(address);
        server = transport->ConnectServer();
        lastReply = now;
        reconnection->nextAttempt = now + 1s;
    }
}

void OnlineGame::Send(const Json& message)
{
    if (!transport->Send(server, message.dump())) {
        throw ConnectionError("ROOM SEND FAILED");
    }
}

void OnlineGame::Act(const std::string& action, TimePoint now)
{
    if (editingName) {
        if (action == "done" || action == "back") {
            if (action == "done" && !draftName.empty()) {
                nickname = draftName;
                files.WriteNickname(nickname);
            }
            editingName = false;
        } else if (action == "del" && !draftName.empty()) {
            draftName.pop_back();
        } else if (action == "clear") {
            draftName.clear();
        } else if (action.size() == 1 && draftName.size() < JellyCore::RoomFlow::nicknameLimit &&
            action.find_first_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") != std::string::npos) {
            draftName += action;
        }
        return;
    }
    if (action == "open") {
        panel.active = true;
        sessions.StopSession();
        notice.clear();
    } else if (action == "back") {
        const bool exit = !transport && !reconnection;
        Disconnect({});
        panel.active = !exit;
    } else if (!transport) {
        if (action == "list") {
            try {
                transport = std::make_unique<RoomTransport>(address);
            } catch (const std::invalid_argument&) {
                notice = "CHECK LAN IP AND PORT";
                return;
            }
            transport->Request(Kind::Modes);
            transport->Request(Kind::Rooms);
            pending = true;
            notice = "CONNECTING";
        } else if (action == "name") {
            editingName = true;
            draftName = nickname;
        } else if (action == "clear") {
            address.clear();
        } else if (action == "del" && !address.empty()) {
            address.pop_back();
        } else if (action.size() == 1 && address.size() < 21) {
            address += action;
        }
    } else if (!server && !pending) {
        if (action == "create") {
            transport->Request(Kind::Created);
            pending = true;
        } else if (action == "refresh") {
            transport->Request(Kind::Rooms);
            pending = true;
        } else if (action == "next" && !rooms.empty()) {
            roomIndex = (roomIndex + 1) % rooms.size();
        } else if (action == "join" && !rooms.empty() && rooms.at(roomIndex).joinable) {
            room = rooms.at(roomIndex).id;
            sessionToken = SessionToken();
            server = transport->ConnectServer();
            lastReply = now;
            notice = "JOINING";
        }
    } else if (!localId.empty() && !match) {
        if (phase == "waiting" && action == "ready" && lobby.CanReady()) {
            Send({{"type", "ready_vote"}, {"ready", !ready}});
        } else if (phase == "voting" && std::find(modes.begin(), modes.end(), action) != modes.end()) {
            Send({{"type", "vote_mode"}, {"modeId", action}});
            mode = action;
        }
    } else if (action == "nextResults" && panel.results && !panel.results->rows.empty()) {
        auto& board = *panel.results;
        board.first += OnlineResults::pageSize;
        if (board.first >= board.rows.size()) {
            board.first = 0;
        }
    } else if (match && match->Finished() && action == "room") {
        match.reset();
        ready = false;
        notice.clear();
    }
}

void OnlineGame::Receive(const NetworkEvent& event, TimePoint now)
{
    const auto& data = event.data;
    if (event.kind == Kind::Failed) {
        throw OnlineError("ROOM REQUEST FAILED");
    }
    if (event.kind == Kind::Overloaded) {
        throw OnlineError("CONTROL QUEUE FULL");
    }
    if (event.kind == Kind::Closed && event.socket == server) {
        throw ConnectionError(localId.empty() ? "JOIN FAILED" : "CONNECTION LOST");
    }
    if (event.kind == Kind::Modes) {
        for (const auto& item : data.at("modes")) {
            const std::string id = item.at("id");
            if (JellyCore::SupportedMode(id)) {
                modes.push_back(id);
            }
        }
    } else if (event.kind == Kind::Rooms || event.kind == Kind::Created) {
        pending = false;
        if (event.kind == Kind::Created) {
            roomIndex = rooms.size();
            rooms.push_back({data.at("room").at("id"), "NEW ROOM", true});
        } else {
            rooms.clear();
            roomIndex = 0;
            for (const auto& item : data.at("rooms")) {
                const auto count = item.value("gamePlayers", 0);
                const bool open = item.value("joinable", false);
                const auto status = item.value("phase", "") + "   " + std::to_string(count) +
                    " PLAYERS   " + (open ? "OPEN" : "LOCKED");
                rooms.push_back({item.at("id"), status, open});
            }
            std::stable_partition(rooms.begin(), rooms.end(), [](const auto& room) { return room.joinable; });
        }
        notice = rooms.empty() ? "NO OPEN ROOMS" : "";
    } else if (event.socket != server) {
        if (match) {
            try {
                match->Handle(event, now);
            } catch (const Json::exception&) {
                transport->Close(event.socket);
            } catch (const std::invalid_argument&) {
                transport->Close(event.socket);
            }
        }
    } else if (event.kind == Kind::Open) {
        Send({{"type", "join"}, {"room", room}, {"nickname", nickname}, {"clientType", "game"},
            {"hostProtocol", 1}, {"mapVersion", "stage9"}, {"canHost", true},
            {"supportsServerHost", true}, {"platform", platform}, {"sessionToken", sessionToken}});
    } else if (event.kind == Kind::Message) {
        const std::string type = data.at("type");
        if (type == "error") {
            if (localId.empty() || match) {
                throw OnlineError(reconnection ? "COULD NOT REJOIN" : "ROOM DENIED");
            }
            notice = "REQUEST DENIED";
        } else if (type == "pong") {
            const auto sent = data.at("clientTimeMs").get<std::int64_t>();
            if (outstandingPing && sent == *outstandingPing) {
                outstandingPing.reset();
                lastReply = std::max(lastReply, now - event.queued);
                const auto received = ClockMilliseconds(event.received);
                transit = std::chrono::milliseconds(std::max<std::int64_t>(0, received - sent) / 2);
                if (match) {
                    match->SetTransit(transit);
                }
            }
        } else if (type == "welcome" || type == "phase_update" || type == "ready_update" || type == "vote_update") {
            if (data.contains("room") && data.at("room") != room) {
                return;
            }
            if (match && ((data.contains("matchId") && data.at("matchId") != match->Config().matchId) ||
                (data.contains("hostGeneration") && data.at("hostGeneration") != match->Generation()))) {
                return;
            }
            if (type == "welcome" && localId.empty()) {
                localId = data.at("playerId").get<std::string>();
                lastReply = now;
                notice.clear();
                if (std::exchange(reconnection, {}) && data.value("phase", "") != "playing") {
                    notice = "THE MATCH IS OVER";
                }
            }
            const bool returning = lobby.ReturnsToRoom();
            lobby.Receive(data, now - event.queued, transit);
            phase = data.value("phase", phase);
            if (data.contains("readyPlayerIds") && data.at("readyPlayerIds").is_array()) {
                const auto& ids = data.at("readyPlayerIds");
                ready = std::find(ids.begin(), ids.end(), localId) != ids.end();
            }
            if (data.contains("selectedModeId") && data.at("selectedModeId").is_string() && phase != "voting") {
                mode = data.at("selectedModeId").get<std::string>();
            }
            if (phase == "waiting") {
                mode.clear();
                if (returning && match && match->Finished()) {
                    match.reset();
                    notice.clear();
                }
                if (match && type == "phase_update" && data.contains("phase") && !match->Finished() &&
                    !match->AwaitResult(now)) {
                    match.reset();
                    ready = false;
                    notice = "MATCH CANCELLED";
                }
            }
        } else if (type == "chat") {
            notice = data.value("sender", "") + " : " + data.value("content", "");
        } else if (type == "host_assigned" && !localId.empty() && !match &&
            data.value("roomId", data.value("room", "")) == room) {
            const auto key = std::make_pair(data.at("matchId").get<std::string>(),
                data.at("hostGeneration").get<Counter>());
            if (!seen.insert(key).second) {
                return;
            }
            try {
                match = std::make_unique<OnlineMatch>(*transport, server, sessions, content, data, localId, now, transit);
                notice.clear();
            } catch (const std::exception&) {
                transport->CloseDirect();
                sessions.StopSession();
                Send({{"type", "world_failed"}, {"matchId", key.first}, {"hostGeneration", key.second}});
                notice = "WORLD LOAD FAILED";
            }
        } else if (match) {
            if ((type == "host_revoked" || type == "match_aborted" || type == "route_denied") &&
                data.at("matchId") == match->Config().matchId && data.at("hostGeneration") == match->Generation()) {
                match.reset();
                notice = type == "route_denied" ? "ROUTE DENIED" :
                    type == "host_revoked" ? "HOST AUTHORITY LOST" : AbortNotice(data.value("reason", ""));
                ready = false;
            } else {
                match->Handle(event, now);
            }
        } else if (type == "match_aborted" && data.value("reason", "") == "no_eligible_host") {
            // The match ends before anyone is assigned to it.
            notice = AbortNotice("no_eligible_host");
        }
    }
}

OnlineHud MakeOnlineHud(const WorldView& world)
{
    OnlineHud hud;
    const auto& player = world.player;
    const auto& status = player.status;
    const auto score = "SCORE " + std::to_string(status.score);
    const auto players = std::to_string(world.others.size() + 1);
    hud.showClassicGoal = world.mode == "classic" && !player.clearRank;
    hud.showMinimap = world.mode != "survival";
    hud.localHeadHeight = player.alive ? world.headOffset * player.status.modelScale : 0;
    hud.rivals.reserve(world.others.size());
    for (const auto& other : world.others) {
        if (!other.alive || other.clearRank) {
            continue;
        }
        auto& rival = hud.rivals.emplace_back();
        rival.name = DisplayName(other.name, other.id);
        rival.position = other.displayPosition;
        rival.headHeight = world.headOffset * other.status.modelScale;
        rival.level = other.status.level;
        const auto delta = other.position - player.position;
        rival.distance = glm::length(glm::vec2(delta.x, delta.z));
        if (world.mode == "eat_battle") {
            rival.shield = other.shieldUntilMs > world.elapsedMs;
            // A shield prevents being eaten but its owner can still attack.
            if (JellyCore::CanEatOnContact(other, player, world.elapsedMs)) {
                rival.hint = OnlineHud::Rival::Hint::Danger;
            } else if (JellyCore::CanEatOnContact(player, other, world.elapsedMs)) {
                rival.hint = OnlineHud::Rival::Hint::Prey;
            }
        }
    }
    if (world.mode == "eat_battle" || world.mode == "color_paint") {
        const auto ahead = std::count_if(world.others.begin(), world.others.end(), [&](const auto& other) {
            return JellyCore::RanksAhead(world.mode, other, player);
        });
        hud.rank = "RANK " + std::to_string(ahead + 1) + "/" + players;
    }
    if (world.mode == "eat_battle") {
        hud.heading = "EAT BATTLE";
        hud.objective = "GET THE MOST KILLS";
        hud.stats = "KILLS " + std::to_string(player.kills) + "  /  LV." + std::to_string(status.level) + "  /  " + score;
        const auto until = player.alive ? player.shieldUntilMs : player.respawnAtMs;
        if (until > world.elapsedMs) {
            const auto seconds = 1 + (until - world.elapsedMs - 1) / 1000;
            hud.objective = (player.alive ? "SHIELD " : "RESPAWN IN ") + std::to_string(seconds) + "S";
        } else if (!player.alive) {
            hud.objective = "RESPAWNING";
        }
    } else if (world.mode == "color_paint") {
        hud.heading = "COLOR PAINT";
        hud.objective = "PAINT THE MOST BEARS";
        const auto& jellies = world.Jellies();
        const auto total = std::count_if(jellies.begin(), jellies.end(),
            [](const auto& jelly) { return !jelly.IsConsumed(); });
        int best = player.paintCount;
        for (const auto& other : world.others) {
            best = std::max(best, other.paintCount);
        }
        hud.stats = "PAINT " + std::to_string(player.paintCount) + "/" + std::to_string(total) +
            "  /  BEST " + std::to_string(best) + "  /  " + score;
    } else if (world.mode == "survival") {
        hud.heading = "SURVIVAL";
        hud.objective = player.alive ? "LAST ONE STANDING" : "ELIMINATED";
        const auto alive = int(player.alive) + std::count_if(world.others.begin(), world.others.end(),
            [](const auto& other) { return other.alive; });
        hud.stats = "ALIVE " + std::to_string(alive) + "/" + players;
        if (player.alive) {
            hud.stats += "  /  LV." + std::to_string(status.level);
            if (status.level < 5) {
                hud.stats += "  " + std::to_string(status.absorbedSinceGrowth) + "/2";
            }
        } else if (alive) {
            hud.stats += "  /  SPECTATING";
        }
        hud.stats += "  /  " + score;
    } else if (world.mode == "classic") {
        hud.stats = "CLASSIC  /  " + score;
        if (player.clearRank) {
            hud.rank = "CLEAR RANK " + std::to_string(player.clearRank);
        }
    }
    return hud;
}

OnlineResults MakeOnlineResults(const JellyCore::MatchResult& result,
    const JellyCore::WorldSnapshot* snapshot, const std::string& localId)
{
    OnlineResults board;
    board.headline = result.reason == "aborted" ? "CANCELLED" : "NO WINNER";
    // A separate match_result can arrive without the final snapshot. Older frames
    // still identify players, but their kill counts and other stats can be stale.
    std::map<std::string, const JellyCore::PlayerState*> players;
    std::string finalMode;
    if (snapshot && snapshot->matchId == result.matchId) {
        for (const auto& player : snapshot->players) {
            players.emplace(player.id, &player);
        }
        if (snapshot->tick == result.tick) {
            finalMode = snapshot->mode;
        }
    }
    if (finalMode == "classic") {
        board.metric = "CLEAR";
    } else if (finalMode == "eat_battle") {
        board.metric = "KILLS";
    } else if (finalMode == "color_paint") {
        board.metric = "PAINT";
    } else if (finalMode == "survival") {
        board.metric = "STATUS";
    }
    board.rows.reserve(result.standings.size());
    for (const auto& entry : result.standings) {
        auto& row = board.rows.emplace_back();
        row.rank = entry.rank;
        row.score = entry.score;
        row.local = entry.playerId == localId;
        row.winner = entry.playerId == result.winnerId;
        const auto found = players.find(entry.playerId);
        if (found == players.end()) {
            row.name = DisplayName({}, entry.playerId);
        } else {
            const auto& player = *found->second;
            row.name = DisplayName(player.name, player.id);
            if (finalMode == "classic") {
                row.performance = player.clearRank ? std::to_string(player.clearRank) : "-";
            } else if (finalMode == "eat_battle") {
                row.performance = std::to_string(player.kills);
            } else if (finalMode == "color_paint") {
                row.performance = std::to_string(player.paintCount);
            } else if (finalMode == "survival") {
                row.performance = player.alive ? "ALIVE" : "OUT";
            }
        }
        if (row.winner) {
            board.headline = "WINNER  " + row.name;
        }
    }
    std::stable_sort(board.rows.begin(), board.rows.end(), [](const auto& a, const auto& b) {
        return a.rank < b.rank;
    });
    return board;
}

void OnlineGame::Show(TimePoint now)
{
    panel.playing = match && match->Playing();
    panel.loading = match && !panel.playing && !match->Finished();
    panel.buttons.clear();
    panel.roulette.reset();
    panel.roster.clear();
    panel.countdown.clear();
    panel.editingName = editingName;
    panel.voting = false;
    panel.progress = 0;
    panel.hud = {};
    if (!match || !match->Finished()) {
        panel.results.reset();
    }
    panel.notice = notice;
    const auto button = [&](std::string action, std::string label, bool selected = false) {
        panel.buttons.push_back({std::move(action), std::move(label), selected});
    };
    if (editingName) {
        panel.title = "NICKNAME";
        panel.detail = draftName;
        for (const char c : std::string("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")) {
            button(std::string(1, c), std::string(1, c));
        }
        button("del", "DEL");
        button("clear", "CLEAR");
        button("done", "DONE", true);
    } else if (reconnection) {
        const auto limit = std::chrono::milliseconds(JellyCore::RoomFlow::rejoinMs);
        const auto remaining = std::max(0ms, std::chrono::duration_cast<std::chrono::milliseconds>(reconnection->until - now));
        panel.title = "RECONNECTING";
        panel.detail = "YOUR PLACE IS KEPT FOR " + std::to_string((remaining.count() + 999) / 1000) + "S";
        panel.progress = std::min(1.0f, remaining.count() / float(limit.count()));
    } else if (!transport) {
        panel.title = "LAN SERVER";
        panel.detail = address;
        for (const char c : std::string("123456789.0:")) {
            button(std::string(1, c), std::string(1, c));
        }
        button("del", "DEL");
        button("clear", "CLEAR");
        button("name", "NAME  " + nickname);
        button("list", "ROOMS", true);
    } else if (localId.empty()) {
        panel.title = "SELECT ROOM";
        panel.detail = rooms.empty() ? address : rooms.at(roomIndex).id;
        if (!server && !pending) {
            if (!rooms.empty()) {
                const auto& selected = rooms.at(roomIndex);
                panel.notice = selected.status;
                if (selected.joinable) {
                    button("join", "JOIN", true);
                }
                if (rooms.size() > 1) {
                    button("next", "NEXT");
                }
            }
            button("create", "CREATE");
            button("refresh", "REFRESH");
        }
    } else if (!match) {
        panel.title = room + "  /  " + phase;
        panel.detail = nickname + "  " + mode;
        lobby.Show(panel, modes, mode, ready, now);
    } else if (match->Finished()) {
        const auto& result = *match->Result();
        if (!panel.results) {
            panel.results = MakeOnlineResults(result, sessions.Snapshot(), localId);
        }
        panel.title = "RESULTS";
        panel.detail = result.reason;
        for (const auto& entry : result.standings) {
            if (entry.playerId == localId) {
                panel.detail = "RANK " + std::to_string(entry.rank) + "  SCORE " + std::to_string(entry.score);
            }
        }
        if (lobby.ReturnsToRoom()) {
            panel.notice = "LOBBY IN " + std::to_string((lobby.Remaining(now) + 999) / 1000) + "S";
        } else {
            button("room", "LOBBY", true);
        }
        if (panel.results->rows.size() > OnlineResults::pageSize) {
            button("nextResults", "NEXT");
        }
    } else {
        panel.title = match->Status();
        panel.detail = match->Config().mode;
        const auto start = match->StartAt();
        if (panel.loading && start && now < *start) {
            panel.title = "GET READY";
            panel.countdown = JellyCore::RoomFlow::Countdown(static_cast<int>(ClockMilliseconds(*start) - ClockMilliseconds(now)));
        }
        if (panel.playing) {
            panel.hud = MakeOnlineHud(sessions.GetWorldView());
        }
    }
    button("back", transport || reconnection ? "LEAVE" : "BACK");
}

void OnlineGame::Update(TimePoint now, const StageTwo::Input& input, bool assetsReady,
    const StageTwo::EventSink& report)
{
    if (!panel.active && panel.action.empty()) {
        return;
    }
    try {
        if (!panel.action.empty()) {
            Act(std::exchange(panel.action, {}), now);
        }
        if (reconnection && !transport) {
            Reconnect(now);
        }
        if (transport) {
            for (const auto& event : transport->Poll()) {
                Receive(event, now);
            }
            if (server && now - lastReply >= 6s) {
                throw ConnectionError(localId.empty() ? "JOIN TIMEOUT" : "SERVER TIMEOUT");
            }
            if (!localId.empty() && now >= nextPing) {
                // Loading a host in Receive can take longer than the entire start
                // countdown. Keep frame time for scheduling and measure only the ping.
                outstandingPing = ClockMilliseconds(std::chrono::steady_clock::now());
                Send({{"type", "ping"}, {"clientTimeMs", *outstandingPing}});
                nextPing = now + 2s;
            }
            if (match && match->ResultExpired(now)) {
                match.reset();
                ready = false;
                notice = "RESULT UNAVAILABLE";
            } else if (match) {
                match->Update(now, input, assetsReady, report);
            }
        }
    } catch (const ConnectionError& error) {
        if (reconnection || (match && match->KeepsPlace())) {
            StartReconnecting(now);
        } else {
            Disconnect(error.what());
        }
    } catch (const OnlineError& error) {
        Disconnect(error.what());
    } catch (const Json::exception&) {
        Disconnect("INVALID SERVER MESSAGE");
    } catch (const std::invalid_argument&) {
        Disconnect("INVALID GAME DATA");
    } catch (const std::exception&) {
        Disconnect("SESSION ERROR");
    }
    Show(now);
}

void OnlineGame::UpdateUnfocused(TimePoint now)
{
    if (panel.active) {
        // Keep negotiating and advancing existing matches, but don't signal world_ready
        // for a new match while the player cannot see or control the game.
        panel.action.clear();
        Update(now, {}, false, {});
    }
}

void OnlineGame::Background()
{
    if (reconnection || (match && match->KeepsPlace())) {
        // The system may stop the connection at any time from now on. Close it, and come back with the app.
        const auto now = std::chrono::steady_clock::now();
        StartReconnecting(now);
        Show(now);
    } else if (server) {
        try {
            if (match) {
                match->Notify("app_background");
            } else {
                Send({{"type", "app_background"}});
            }
        } catch (const std::exception&) {
        }
        // Nobody keeps a place in the lobby, and a match cannot go on without the app that judges it.
        Disconnect("SESSION INTERRUPTED");
        Show(std::chrono::steady_clock::now());
    }
}

void OnlineGame::LoadFailed()
{
    if (match) {
        try {
            match->Notify("world_failed");
            match.reset();
            notice = "WORLD LOAD FAILED";
        } catch (const std::exception&) {
            Disconnect("CONNECTION LOST");
        }
        Show(std::chrono::steady_clock::now());
    }
}
}
