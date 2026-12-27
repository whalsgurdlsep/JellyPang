#include "OnlineGame.h"
#include "RoomServer.h"

#include <ixwebsocket/IXHttpClient.h>
#include <ixwebsocket/IXNetSystem.h>
#include <ixwebsocket/IXWebSocket.h>

#include <algorithm>
#include <atomic>
#include <fstream>
#include <future>
#include <iostream>
#include <mutex>
#include <set>

namespace {
using namespace JellyServer;
using namespace std::chrono_literals;
using StageAsset::ContentSource;
using StageAsset::Json;
using Clock = std::chrono::steady_clock;

void Check(bool condition, const std::string& message)
{
    if (!condition) {
        throw std::runtime_error(message);
    }
}

template <typename Condition>
void Wait(const Condition& condition, const std::string& description, std::chrono::milliseconds limit = 5s)
{
    const auto deadline = Clock::now() + limit;
    while (!condition()) {
        Check(Clock::now() < deadline, "Timed out: " + description);
        std::this_thread::sleep_for(2ms);
    }
}

ServerSettings Settings()
{
    ServerSettings settings;
    settings.host = "127.0.0.1";
    settings.port = 0;
    settings.room.modes = {"classic"};
    settings.room.rouletteTime = 50ms;
    settings.room.readyDelay = 50ms;
    settings.room.votingTime = 3s;
    settings.room.votingFastFinish = 50ms;
    settings.room.countdownTime = 300ms;
    settings.room.resultTime = 300ms;
    settings.matchSeconds = 2;
    return settings;
}

// The app's own online code, without a window.
struct App {
    App(const ContentSource& content, const Json& play) : sessions(play), game(sessions, content) {}

    void Step(StageTwo::Input input = {})
    {
        game.Update(Clock::now(), input, true, {});
    }

    void Press(const std::string& action)
    {
        const auto& buttons = game.panel.buttons;
        Check(std::any_of(buttons.begin(), buttons.end(), [&](const auto& button) { return button.action == action; }),
            "Button " + action + " missing on " + game.panel.title + " " + game.panel.notice);
        game.panel.action = action;
        Step();
    }

    void OpenList(int port)
    {
        game.panel.action = "open";
        Step();
        Press("clear");
        const auto address = "127.0.0.1:" + std::to_string(port);
        for (const char digit : address) {
            Press(std::string(1, digit));
        }
        Press("list");
        Until([&] { return game.panel.detail == "server-1"; }, "room list");
    }

    void Join(const std::string& room)
    {
        for (int i = 0; i < 20 && game.panel.detail != room; ++i) {
            Press("next");
        }
        Check(game.panel.detail == room, room + " is not listed");
        Press("join");
        Until([&] { return game.panel.title == room + "  /  waiting"; }, "join");
    }

    void EnterRoom(int port)
    {
        OpenList(port);
        Join("server-1");
    }

    // The app offers this only once it knows of a second player.
    void Ready()
    {
        Until([&] {
            const auto& buttons = game.panel.buttons;
            return std::any_of(buttons.begin(), buttons.end(), [](const auto& button) { return button.action == "ready"; });
        }, "ready button");
        Press("ready");
    }

    template <typename Condition>
    void Until(const Condition& condition, const std::string& description)
    {
        Wait([&] {
            Step();
            return condition();
        }, description + " / " + game.panel.title);
    }

    StageFive::ClientSessionController sessions;
    StageFive::OnlineGame game;
};

// Collects what the server logs.
class Log {
public:
    void operator()(const std::string& line)
    {
        std::lock_guard<std::mutex> lock(mutex);
        lines += line + '\n';
    }

    bool Has(const std::string& text) const
    {
        std::lock_guard<std::mutex> lock(mutex);
        return lines.find(text) != std::string::npos;
    }

private:
    mutable std::mutex mutex;
    std::string lines;
};

// Two apps finish a match in one room and play again without leaving it.
void TwoApps(const ContentSource& content, const Json& play, HostPolicy policy = HostPolicy::Internal)
{
    const bool appJudges = policy == HostPolicy::AppOnly;
    auto settings = Settings();
    settings.hostPolicy = policy;
    Log log;
    RoomServer server(content, settings, std::ref(log));
    App a(content, play), b(content, play);
    StageTwo::Input left, right;
    left.axes = {-1, 0};
    right.axes = {1, 0};
    const auto step = [&] {
        a.Step(left);
        b.Step(right);
        left.jump = right.jump = false;
    };
    const auto until = [&](const auto& condition, const std::string& description) {
        Wait([&] {
            step();
            return condition();
        }, description + " / " + a.game.panel.title + " " + a.game.panel.notice + " / " + b.game.panel.title +
            " " + b.game.panel.notice);
    };
    const auto both = [&](const auto& condition) {
        return condition(a) && condition(b);
    };
    a.EnterRoom(server.Port());
    b.EnterRoom(server.Port());
    std::string firstMatch;
    for (int round = 0; round < 2; ++round) {
        a.Ready();
        b.Ready();
        until([&] { return both([](App& app) { return app.game.panel.title == "server-1  /  voting"; }); }, "voting");
        a.Press("classic");
        b.Press("classic");
        until([&] { return both([](App& app) { return app.game.panel.playing; }); }, "match start");
        Check((a.game.panel.title == "HOST") == appJudges && b.game.panel.title == "GUEST RELAY" &&
            !a.game.Stats().directSent && !b.game.Stats().directSent, "Wrong judge " + a.game.panel.title);
        const auto matchId = a.sessions.Snapshot()->matchId;
        Check(matchId == b.sessions.Snapshot()->matchId && matchId != firstMatch, "Wrong match");
        firstMatch = matchId;
        const auto start = a.sessions.GetWorldView().player.position;
        left.jump = true;
        std::set<JellyCore::Counter> ticks;
        auto last = Clock::now();
        auto gap = 0ms;
        until([&] {
            if (!both([](App& app) { return app.game.panel.playing; })) {
                return true;
            }
            if (ticks.insert(a.sessions.Snapshot()->tick).second) {
                const auto now = Clock::now();
                gap = std::max(gap, std::chrono::duration_cast<std::chrono::milliseconds>(now - last));
                last = now;
            }
            const auto& view = a.sessions.GetWorldView();
            const auto& other = b.sessions.GetWorldView();
            return view.elapsedMs > 1000 && view.player.lastJumpId == 1 && other.player.lastSequence > 10 &&
                glm::distance(view.player.position, start) > 0.5f && view.others.size() == 1;
        }, "both apps moving in one world");
        Check(both([](App& app) { return app.game.panel.playing; }), "Match ended before anyone moved");
        // What one app shows for the other player is where the other app shows itself.
        until([&] {
            const auto* mine = a.sessions.Snapshot();
            const auto* theirs = b.sessions.Snapshot();
            return mine->tick == theirs->tick && Encode(*mine) == Encode(*theirs);
        }, "the same world on both apps");
        until([&] { return both([](App& app) { return app.game.panel.title == "RESULTS"; }); }, "results");
        Check(Encode(*a.sessions.Snapshot()->result) == Encode(*b.sessions.Snapshot()->result) &&
            a.sessions.Snapshot()->result->standings.size() == 2, "Different results");
        std::cout << matchId << ": " << a.game.panel.detail << " / " << b.game.panel.detail << ", longest state gap "
                  << gap.count() << " ms\n";
        // Both return to the room without a button.
        until([&] { return both([](App& app) { return app.game.panel.title == "server-1  /  waiting"; }); }, "lobby");
        Check(log.Has(matchId + " (classic, 2 players, judged by " + (appJudges ? "the app of p1)" : "the server)")) &&
            log.Has(matchId + " judged by p1: ") == appJudges, "Wrong log");
    }
    Check(!appJudges || !log.Has("judged by the server"), "The server ran a world of its own");
}

// A client that speaks the protocol directly.
class Raw {
public:
    explicit Raw(int port, const std::string& path = "/ws/jelly")
    {
        socket.setUrl("ws://127.0.0.1:" + std::to_string(port) + path);
        socket.disableAutomaticReconnection();
        socket.setOnMessageCallback([this](const ix::WebSocketMessagePtr& message) {
            while (frozen) {
                // The socket is read by this thread, so nothing is taken from it meanwhile.
                std::this_thread::sleep_for(5ms);
            }
            std::lock_guard<std::mutex> lock(mutex);
            if (message->type == ix::WebSocketMessageType::Open) {
                open = true;
            } else if (message->type == ix::WebSocketMessageType::Message) {
                messages.push_back(Json::parse(message->str));
            } else if (message->type == ix::WebSocketMessageType::Close ||
                message->type == ix::WebSocketMessageType::Error) {
                closed = true;
            }
        });
        socket.start();
        Wait([&] { return Get(open) || Get(closed); }, "connection");
    }
    ~Raw()
    {
        frozen = false;
        socket.stop();
    }

    void Send(const Json& message) { socket.sendText(message.dump()); }
    void Text(const std::string& text) { socket.sendText(text); }

    void Join(const std::string& name = "RAW", const std::string& room = "server-1", const std::string& session = {})
    {
        Json join{{"type", "join"}, {"room", room}, {"nickname", name}, {"hostProtocol", 1}, {"mapVersion", "stage9"}};
        if (!session.empty()) {
            join["sessionToken"] = session;
        }
        Send(join);
    }

    std::string Welcome(const std::string& room = "server-1")
    {
        Join("RAW", room);
        return Next("welcome").at("playerId");
    }

    Json Next(const std::string& type) { return First({type}); }

    // Takes messages up to and including the first one of these types.
    Json First(const std::set<std::string>& types)
    {
        Json result;
        Wait([&] {
            std::lock_guard<std::mutex> lock(mutex);
            while (!messages.empty()) {
                result = std::move(messages.front());
                messages.erase(messages.begin());
                if (types.count(result.at("type"))) {
                    return true;
                }
            }
            return false;
        }, *types.begin());
        return result;
    }

    void Phase(const std::string& phase)
    {
        while (Next("phase_update").at("phase") != phase) {
        }
    }

    bool Closed() { return Get(closed); }
    std::atomic<bool> frozen{false};
    ix::WebSocket socket;

private:
    bool Get(const bool& value)
    {
        std::lock_guard<std::mutex> lock(mutex);
        return value;
    }

    std::mutex mutex;
    std::vector<Json> messages;
    bool open = false, closed = false;
};

// Sends pings for a client that has nothing else to do and returns how often states arrived.
struct Watch {
    explicit Watch(Raw& client) : client(client) {}

    void Step()
    {
        client.Send({{"type", "ping"}, {"clientTimeMs", 1}});
        client.Next("world_snapshot");
        const auto now = Clock::now();
        if (count++) {
            longest = std::max(longest, std::chrono::duration_cast<std::chrono::milliseconds>(now - last));
        }
        last = now;
    }

    Raw& client;
    TimePoint last;
    int count = 0;
    std::chrono::milliseconds longest{};
};

Json Assign(Raw& a, Raw& b)
{
    for (auto* client : {&a, &b}) {
        client->Send({{"type", "ready_vote"}, {"ready", true}});
    }
    for (auto* client : {&a, &b}) {
        client->Phase("voting");
        client->Send({{"type", "vote_mode"}, {"modeId", "classic"}});
    }
    a.Next("host_assigned");
    return b.Next("host_assigned");
}

Json ForMatch(const Json& assignment, const std::string& type)
{
    return {{"type", type}, {"matchId", assignment.at("matchId")}, {"hostGeneration", assignment.at("hostGeneration")}};
}

// Which client says that it could judge. The guide for the server uses the same combinations.
// App does not say its platform.
enum class JoinProfile { App, Web, AppCandidate, AndroidCandidate, AppUnable, WebCandidate, WebWrongApi, WebAcceptsServer };

std::string JoinAs(Raw& client, JoinProfile profile, const std::string& name = "RAW", const std::string& session = {},
    const std::string& room = "server-1")
{
    const bool android = profile == JoinProfile::AndroidCandidate || profile == JoinProfile::AppUnable;
    const bool app = profile == JoinProfile::App || profile == JoinProfile::AppCandidate || android;
    Json join{{"type", "join"}, {"room", room}, {"nickname", name}, {"hostProtocol", 1}, {"mapVersion", "stage9"},
        {"canHost", app && profile != JoinProfile::AppUnable}};
    if (!app) {
        join["platform"] = "web";
    } else if (profile != JoinProfile::App) {
        join["platform"] = android ? "android" : "windows";
    }
    if (profile == JoinProfile::WebAcceptsServer) {
        join["supportsServerHost"] = true;
    }
    if (profile == JoinProfile::WebCandidate || profile == JoinProfile::WebWrongApi) {
        join.update({{"canHostWasm", true}, {"wasmApiVersion", profile == JoinProfile::WebCandidate ? 1 : 2}});
    }
    if (!session.empty()) {
        join["sessionToken"] = session;
    }
    client.Send(join);
    return client.Next("welcome").at("playerId");
}

// Two clients get the same judge, routes and start. A judge gets the inputs of the other one.
// The kind of the judge is empty if the server judges.
void CheckAssignment(const ContentSource& content, JoinProfile first, JoinProfile second,
    HostPolicy policy = HostPolicy::Internal, const std::string& kind = "", bool firstJudges = false)
{
    const bool delegated = !kind.empty();
    auto settings = Settings();
    settings.matchSeconds = 1;
    settings.hostPolicy = policy;
    RoomServer server(content, settings);
    Raw one(server.Port()), two(server.Port());
    const auto oneId = JoinAs(one, first), twoId = JoinAs(two, second);
    // Below, b judges if a player does.
    auto &a = firstJudges ? two : one, &b = firstJudges ? one : two;
    const auto &firstId = firstJudges ? twoId : oneId, &secondId = firstJudges ? oneId : twoId;
    for (auto* client : {&a, &b}) {
        client->Send({{"type", "ready_vote"}, {"ready", true}});
    }
    for (auto* client : {&a, &b}) {
        client->Phase("voting");
        client->Send({{"type", "vote_mode"}, {"modeId", "classic"}});
    }
    const auto assignment = a.Next("host_assigned");
    Check(assignment == b.Next("host_assigned") && assignment.at("players").size() == 2 &&
        assignment.at("config").at("mode") == "classic", "Inconsistent assignment");
    Check(assignment.at("hostId") == (delegated ? secondId : "server") && assignment.value("hostKind", "") == kind,
        "Wrong judge " + assignment.dump());
    const auto sameMatch = [&](const Json& message) {
        return message.at("matchId") == assignment.at("matchId") &&
            message.at("hostGeneration") == assignment.at("hostGeneration");
    };
    for (auto* client : {&a, &b}) {
        const auto route = client->Next("route_commit");
        Check(sameMatch(route) && route.at("route") == "Relay" && route.at("routeVersion") == 1 &&
            route.at("playerId") == (client == &a || delegated ? firstId : secondId), "Wrong route");
    }
    auto ready = ForMatch(assignment, "world_ready");
    ready.update({{"routesReady", true}, {"assetsReady", true}, {"mapVersion", "stage9"}, {"rulesVersion", "classic-1"}});
    a.Send(ready);
    b.Send(ready);
    const auto start = a.Next("match_start");
    Check(sameMatch(start) && start.at("startAtMs") == b.Next("match_start").at("startAtMs"), "Inconsistent start");
    if (!delegated) {
        const auto result = a.Next("match_result");
        Check(sameMatch(result) && result.at("standings").size() == 2 && result == b.Next("match_result"), "Wrong result");
        a.Phase("waiting");
        b.Phase("waiting");
        return;
    }
    a.Phase("playing");
    auto input = ForMatch(assignment, "player_input");
    input.update({{"version", 1}, {"routeVersion", 1}, {"sequence", 1}, {"moveX", 1}, {"moveY", 0},
        {"jumpPressed", true}, {"jumpId", 1}, {"senderId", secondId}});
    a.Send(input);
    const auto passed = b.Next("player_input");
    Check(sameMatch(passed) && passed.at("senderId") == firstId && passed.at("routeVersion") == 1 &&
        passed.at("sequence") == 1 && passed.at("jumpPressed") == true && passed.at("jumpId") == 1, "Wrong input");
    b.socket.stop();
    Check(sameMatch(a.Next("match_aborted")), "Aborted another match");
    a.Phase("waiting");
}

// Nobody in the room may judge. No match is assigned, and everyone is told once and can try again.
void CheckNoJudge(const ContentSource& content, JoinProfile first, JoinProfile second,
    HostPolicy policy = HostPolicy::WebOnly)
{
    auto settings = Settings();
    settings.hostPolicy = policy;
    RoomServer server(content, settings);
    Raw a(server.Port()), b(server.Port());
    JoinAs(a, first);
    JoinAs(b, second);
    for (int match = 1; match <= 2; ++match) {
        for (auto* client : {&a, &b}) {
            client->Send({{"type", "ready_vote"}, {"ready", true}});
        }
        for (auto* client : {&a, &b}) {
            client->Phase("voting");
            client->Send({{"type", "vote_mode"}, {"modeId", "classic"}});
        }
        for (auto* client : {&a, &b}) {
            const auto message = client->First({"host_assigned", "route_commit", "match_start", "match_aborted"});
            Check(message.at("type") == "match_aborted" && message.at("reason") == "no_eligible_host" &&
                message.at("matchId") == "server-1-" + std::to_string(match), "Match without a judge " + message.dump());
            Check(client->First({"match_aborted", "phase_update"}).value("phase", "") == "waiting", "Room did not wait again");
        }
    }
}

// A judge without a world. It sends the states a test needs.
struct Judge {
    Judge(Raw& client, Json assignment) : client(client), assignment(std::move(assignment)) {}

    JellyCore::WorldSnapshot State(JellyCore::Counter tick) const
    {
        JellyCore::WorldSnapshot state;
        state.matchId = assignment.at("matchId");
        state.mode = "classic";
        state.tick = tick;
        for (const auto& entry : assignment.at("players")) {
            JellyCore::PlayerState player;
            player.id = player.name = entry.at("id");
            player.status.targetType = StageTwo::ColorType::Red;
            player.status.level = player.status.targetLevel = 1;
            player.status.modelScale = player.status.cameraSize = 1;
            state.players.push_back(player);
        }
        return state;
    }

    JellyCore::WorldSnapshot LastState(JellyCore::Counter tick) const
    {
        auto state = State(tick);
        state.result = JellyCore::MatchResult{state.matchId, "time_limit", tick};
        for (const auto& player : state.players) {
            state.result->standings.push_back({player.id, 0, int(state.result->standings.size()) + 1});
        }
        state.result->winnerId = state.players.front().id;
        return state;
    }

    template <typename Message>
    void Send(const Message& message) const
    {
        for (const auto& frame : StageFive::PackState(Encode(message), assignment.at("hostGeneration"), 0)) {
            client.Text(frame);
        }
    }

    Raw& client;
    const Json assignment;
};

Json Ready(const Json& assignment)
{
    auto ready = ForMatch(assignment, "world_ready");
    ready.update({{"routesReady", true}, {"assetsReady", true}, {"mapVersion", "stage9"}, {"rulesVersion", "classic-1"}});
    return ready;
}

void Begin(Raw& a, Raw& b)
{
    const auto assignment = Assign(a, b);
    for (auto* client : {&a, &b}) {
        client->Send(ForMatch(assignment, "world_ready"));
    }
    for (auto* client : {&a, &b}) {
        client->Next("match_start");
    }
}

struct Web {
    explicit Web(int port) : address("http://127.0.0.1:" + std::to_string(port)) {}

    Json Rooms() { return Json::parse(http.get(address + "/api/rooms", http.createRequest())->body).at("rooms"); }

    // The ID of the new room, or the status code if there is none.
    std::string Create(const std::string& body = "{}")
    {
        const auto response = http.post(address + "/api/rooms", body, http.createRequest());
        return response->statusCode == 200 ? Json::parse(response->body).at("room").at("id").get<std::string>() :
            std::to_string(response->statusCode);
    }

    Json Room(const std::string& id)
    {
        for (const auto& room : Rooms()) {
            if (room.at("id") == id) {
                return room;
            }
        }
        throw std::runtime_error(id + " is not listed");
    }

    std::size_t Players(const std::string& id) { return Room(id).at("gamePlayers"); }

    ix::HttpClient http;
    const std::string address;
};

// The judge is chosen again for every match of a room, and one that fails makes way for the next.
void Reselection(const ContentSource& content)
{
    auto settings = Settings();
    settings.hostPolicy = HostPolicy::Auto;
    settings.room.loadingLimit = 1s;
    settings.matchSeconds = 60;
    Log log;
    RoomServer server(content, settings, std::ref(log));
    const auto port = server.Port();
    Web web(port);
    int matches = 0;
    const auto assign = [&](const std::vector<Raw*>& clients, const std::string& judge, const std::string& kind) {
        for (auto* client : clients) {
            client->Send({{"type", "ready_vote"}, {"ready", true}});
        }
        for (auto* client : clients) {
            client->Phase("voting");
            client->Send({{"type", "vote_mode"}, {"modeId", "classic"}});
        }
        const auto assignment = clients.front()->Next("host_assigned");
        Check(assignment.at("hostId") == judge && assignment.at("hostKind") == kind && assignment.at("hostGeneration") == ++matches &&
            assignment.at("matchId") == "server-1-" + std::to_string(matches), "Wrong next judge " + assignment.dump());
        for (std::size_t i = 1; i < clients.size(); ++i) {
            Check(clients[i]->Next("host_assigned") == assignment, "Inconsistent assignment");
        }
        return assignment;
    };
    const auto finish = [&](const std::vector<Raw*>& clients, Raw& host, const Json& assignment) {
        for (auto* client : clients) {
            client->Send(Ready(assignment));
        }
        for (auto* client : clients) {
            client->Phase("playing");
        }
        const Judge judge(host, assignment);
        const auto last = judge.LastState(1);
        judge.Send(last);
        judge.Send(*last.result);
        for (auto* client : clients) {
            if (client != &host) {
                Check(client->Next("match_result").at("matchId") == assignment.at("matchId"), "Result of another match");
            }
            client->Phase("waiting");
        }
    };
    const auto aborted = [](const std::vector<Raw*>& clients, const std::string& reason) {
        for (auto* client : clients) {
            const auto message = client->Next("match_aborted");
            Check(message.at("reason") == reason, "Wrong reason " + message.dump());
            client->Phase("waiting");
        }
    };

    // Browser, then an app that came later, then the browser again.
    Raw guest(port), browser(port);
    JoinAs(guest, JoinProfile::Web);
    const auto browserId = JoinAs(browser, JoinProfile::WebCandidate);
    const std::vector<Raw*> browsers{&guest, &browser};
    finish(browsers, browser, assign(browsers, browserId, "web_wasm"));
    {
        Raw app(port);
        const auto appId = JoinAs(app, JoinProfile::AppCandidate);
        const std::vector<Raw*> all{&guest, &browser, &app};
        finish(all, app, assign(all, appId, "app"));
    }
    Wait([&] { return web.Players("server-1") == 2; }, "app gone");
    finish(browsers, browser, assign(browsers, browserId, "web_wasm"));

    // Two apps join. The first one says that it failed, the second one never loads, then the first gets another try.
    Raw first(port), second(port);
    const auto firstId = JoinAs(first, JoinProfile::AppCandidate), secondId = JoinAs(second, JoinProfile::AndroidCandidate);
    const std::vector<Raw*> all{&guest, &browser, &first, &second};
    first.Send(ForMatch(assign(all, firstId, "app"), "world_failed"));
    aborted(all, "world_failed");
    // A guest that fails says nothing about the judge.
    guest.Send(ForMatch(assign(all, secondId, "app"), "world_failed"));
    aborted(all, "world_failed");
    const auto slow = assign(all, secondId, "app");
    for (auto* client : {&guest, &browser, &first}) {
        client->Send(Ready(slow));
    }
    aborted(all, "loading_timeout");
    finish(all, first, assign(all, firstId, "app"));
    Check(log.Has("judged by the app of " + secondId + "; "), "Passed over players not reported");
}

// Four rooms play the four modes at the same time, with two apps in each.
void FourModes(const ContentSource& content, const Json& play, HostPolicy policy = HostPolicy::Internal)
{
    auto settings = Settings();
    settings.hostPolicy = policy;
    settings.room.modes = {"classic", "eat_battle", "survival", "color_paint"};
    // Eight apps take turns on this one thread, and each stops the others while it loads a map.
    settings.room.votingTime = 20s;
    settings.room.resultTime = 2s;
    settings.matchSeconds = 4;
    RoomServer server(content, settings);
    struct Pair {
        std::string room, mode, matchId, result;
        std::unique_ptr<App> apps[2];
        std::set<JellyCore::Counter> ticks;
        int stage = 0;
        bool moved = false;
    };
    std::vector<Pair> pairs(settings.room.modes.size());
    for (std::size_t i = 0; i < pairs.size(); ++i) {
        auto& pair = pairs[i];
        pair.room = "server-" + std::to_string(i + 1);
        pair.mode = settings.room.modes[i];
        for (auto& app : pair.apps) {
            app = std::make_unique<App>(content, play);
            app->OpenList(server.Port());
        }
        if (i) {
            pair.apps[0]->Press("create");
            pair.apps[0]->Until([&] { return pair.apps[0]->game.panel.detail == pair.room; }, "new room");
        }
        pair.apps[0]->Join(pair.room);
        pair.apps[1]->Press("refresh");
        pair.apps[1]->Until([&] { return pair.apps[1]->game.panel.buttons.size() > 1; }, "refreshed list");
        pair.apps[1]->Join(pair.room);
        // Everyone who already joined has to stay connected.
        for (std::size_t j = 0; j <= i; ++j) {
            pairs[j].apps[0]->Step();
            pairs[j].apps[1]->Step();
        }
    }
    for (auto& pair : pairs) {
        for (auto& app : pair.apps) {
            app->Ready();
        }
    }
    int together = 0;
    Wait([&] {
        int playing = 0;
        for (auto& pair : pairs) {
            const auto both = [&](const auto& condition) {
                return condition(*pair.apps[0]) && condition(*pair.apps[1]);
            };
            for (int i = 0; i < 2; ++i) {
                StageTwo::Input input;
                input.axes = {i ? 1.0f : -1.0f, 0};
                pair.apps[i]->Step(input);
                const auto& panel = pair.apps[i]->game.panel;
                Check(panel.title.rfind("LAN", 0) != 0 && panel.notice != "MATCH ABORTED",
                    pair.mode + " failed: " + panel.notice);
            }
            if (pair.stage == 0 && both([&](App& app) { return app.game.panel.title == pair.room + "  /  voting"; })) {
                pair.apps[0]->Press(pair.mode);
                pair.apps[1]->Press(pair.mode);
                pair.stage = 1;
            } else if (pair.stage == 1 && both([](App& app) { return app.game.panel.playing; })) {
                pair.matchId = pair.apps[0]->sessions.Snapshot()->matchId;
                pair.stage = 2;
            } else if (pair.stage == 2) {
                const auto* a = pair.apps[0]->sessions.Snapshot();
                const auto* b = pair.apps[1]->sessions.Snapshot();
                playing += both([](App& app) { return app.game.panel.playing; });
                if (a && b) {
                    Check(a->matchId == pair.matchId && b->matchId == pair.matchId && a->mode == pair.mode &&
                        a->players.size() == 2, "Rooms are mixed up");
                    pair.ticks.insert(a->tick);
                    pair.moved |= a->players[0].lastSequence > 10 && a->players[1].lastSequence > 10;
                }
                if (both([](App& app) { return app.game.panel.title == "RESULTS"; })) {
                    Check(Encode(*a->result) == Encode(*b->result) && a->result->standings.size() == 2,
                        "Different results");
                    pair.result = a->result->reason;
                    pair.stage = 3;
                }
            }
        }
        together = std::max(together, playing);
        return std::all_of(pairs.begin(), pairs.end(), [](const auto& pair) { return pair.stage == 3; });
    }, "four matches", 40s);
    for (const auto& pair : pairs) {
        Check(pair.moved && pair.matchId == pair.room + "-1" && pair.ticks.size() > 20, "Incomplete match " + pair.mode);
        std::cout << pair.matchId << " " << pair.mode << ": " << pair.result << ", " << pair.ticks.size() << " states\n";
    }
    Check(together == 4, "The matches did not run at the same time");
}

void Rooms(const ContentSource& content)
{
    auto settings = Settings();
    settings.maxRooms = 3;
    settings.emptyRoomLimit = 1500ms;
    settings.matchSeconds = 60;
    RoomServer server(content, settings);
    const auto port = server.Port();
    Web web(port);
    Check(web.Create() == "server-2" && web.Create() == "server-3" && web.Rooms().size() == 3, "Rooms not created");
    // At the limit a room nobody entered is offered again. Without one the request is refused.
    Check(web.Create() == "server-1" && web.Rooms().size() == 3, "Empty room not reused");
    std::vector<std::unique_ptr<Raw>> clients;
    std::set<std::string> players;
    const auto keep = [&] {
        for (auto& client : clients) {
            client->Send({{"type", "ping"}, {"clientTimeMs", 1}});
        }
    };
    for (const char* room : {"server-1", "server-2", "server-3", "server-2"}) {
        clients.push_back(std::make_unique<Raw>(port));
        players.insert(clients.back()->Welcome(room));
    }
    Check(players.size() == 4 && web.Create() == "503", "Room limit ignored");

    // Chat stays in its room.
    clients[0]->Send({{"type", "chat"}, {"content", "one"}});
    clients[1]->Send({{"type", "chat"}, {"content", "two"}});
    Check(clients[3]->Next("chat").at("content") == "two" && clients[0]->Next("chat").at("content") == "one",
        "Chat reached another room");

    // A room with players stays. An empty one closes, except for the first.
    clients[2].reset();
    clients[0].reset();
    clients.erase(clients.begin());
    clients.erase(clients.begin() + 1);
    Wait([&] {
        keep();
        std::this_thread::sleep_for(20ms);
        return web.Rooms().size() == 2;
    }, "empty room closed");
    Check(web.Players("server-1") == 0 && web.Players("server-2") == 2, "Wrong room closed");
    Raw old(port);
    old.Join("RAW", "server-3");
    Check(old.Next("error").at("code") == "room_not_found", "Joined a closed room");
    Check(web.Create() == "server-4", "Room number used again");

    // Everyone leaves a running match. Its room closes too.
    Begin(*clients[0], *clients[1]);
    clients[0]->Next("world_snapshot");
    clients.clear();
    Wait([&] {
        std::this_thread::sleep_for(20ms);
        return web.Rooms().size() == 1;
    }, "abandoned match closed");

    // Requests that arrive together get different rooms.
    std::vector<std::future<std::string>> requests;
    for (int i = 0; i < 2; ++i) {
        requests.push_back(std::async(std::launch::async, [&] { return Web(port).Create(); }));
    }
    Check(requests[0].get() != requests[1].get(), "Two requests got one room");
}

// Players name their rooms and find each other by that name.
void RoomNames(const ContentSource& content)
{
    auto settings = Settings();
    settings.maxRooms = 2;
    settings.emptyRoomLimit = 500ms;
    RoomServer server(content, settings);
    Web web(server.Port());
    const std::string korean = u8"\uc824\ub9ac\ubc29";
    const auto named = [](const std::string& name) { return Json{{"name", name}}.dump(); };
    Check(web.Create(named("  " + korean + " ")) == "server-2" && web.Room("server-2").at("label") == korean &&
        web.Room("server-1").at("label") == "server-1", "Wrong room name");
    Check(web.Create(named(korean)) == "server-2" && web.Create(named("server-1")) == "server-1", "Name opened another room");
    std::string longest, longer;
    for (int i = 0; i < 25; ++i) {
        (i < 24 ? longest : longer) += u8"\uac00";
    }
    longer += longest;
    for (const auto& body : {named(""), named("   "), named("A\nB"), named(longer), std::string(R"({"name":7})")}) {
        Check(web.Create(body) == "400", "Accepted room name " + body);
    }
    // At the limit an empty room takes the new name. The first room loses it again once nobody needs it.
    Raw a(server.Port());
    a.Join("RAW", "server-2");
    const auto welcome = a.Next("welcome");
    Check(welcome.at("label") == korean && welcome.at("room") == "server-2", "Room name missing after joining");
    Check(web.Create(named(longest)) == "server-1" && web.Room("server-1").at("label") == longest, "Room not renamed");
    Wait([&] {
        a.Send({{"type", "ping"}, {"clientTimeMs", 1}});
        std::this_thread::sleep_for(20ms);
        return web.Room("server-1").at("label") == "server-1";
    }, "name of the first room removed");
    for (const auto& body : {"", "[]", "{", "{}"}) {
        Check(web.Create(body) == "server-1", std::string("Refused an unnamed room: ") + body);
    }
}

// A web client loses its connection during a match and continues as the same player.
void Rejoin(const ContentSource& content)
{
    auto settings = Settings();
    settings.matchSeconds = 60;
    settings.room.rejoinLimit = 1500ms;
    std::mutex logMutex;
    std::string lines;
    RoomServer server(content, settings, [&](const std::string& line) {
        std::lock_guard<std::mutex> lock(logMutex);
        lines += line + '\n';
    });
    const auto port = server.Port();
    Web web(port);
    const std::string session = "0123456789abcdef";
    auto a = std::make_unique<Raw>(port);
    a->Join("ANN", "server-1", session);
    const auto id = a->Next("welcome").at("playerId").get<std::string>();
    Raw b(port);
    b.Welcome();

    // Emotes reach everyone in the room, including the sender.
    a->Send({{"type", "emote"}, {"emoteId", "<b>"}});
    a->Send({{"type", "emote"}, {"emoteId", "thumbs_up"}});
    for (auto* client : {a.get(), &b}) {
        const auto emote = client->Next("emote");
        Check(emote.at("emoteId") == "thumbs_up" && emote.at("playerId") == id, "Wrong emote");
    }

    Begin(*a, b);
    const auto player = [&](Raw& client, const std::string& playerId) {
        const auto state = client.Next("world_snapshot");
        for (const auto& entry : state.at("players")) {
            if (entry.at("id") == playerId) {
                return entry;
            }
        }
        return Json{};
    };
    const auto move = [&](Raw& client, const Json& assignment, JellyCore::Counter sequence, JellyCore::Counter jump) {
        auto input = JellyCore::Encode(JellyCore::PlayerInput{assignment.at("matchId"), sequence, jump, {1, 0}, true});
        input.update({{"hostGeneration", assignment.at("hostGeneration")}, {"routeVersion", 1}});
        Wait([&] {
            // The match ignores input until it starts.
            client.Send(input);
            return player(client, id).at("lastSequence") == sequence;
        }, "input " + std::to_string(sequence));
    };
    const Json first{{"matchId", "server-1-1"}, {"hostGeneration", 1}};
    move(*a, first, 40, 2);
    a.reset();
    auto change = b.Next("player_connection");
    Check(change.at("playerId") == id && change.at("connected") == false && web.Players("server-1") == 2 &&
        !player(b, id).is_null(), "Player did not stay in the match");

    // A stranger still cannot enter, and a session is useless if it is not the right one.
    for (const auto& other : {std::string(), std::string("fedcba9876543210"), std::string("short")}) {
        Raw late(port);
        late.Join("LATE", "server-1", other);
        Check(late.Next("error").at("code") == "match_in_progress", "Joined a running match");
    }
    const auto returning = [&](Raw& client) {
        client.Join("ANN", "server-1", session);
        const auto welcome = client.Next("welcome");
        Check(welcome.at("playerId") == id && welcome.at("rejoined") == true && welcome.at("phase") == "playing" &&
            welcome.at("players").size() == 2, "Wrong welcome after a return");
        Check(client.Next("phase_update").at("selectedModeId") == "classic", "Mode missing after a return");
        const auto assignment = client.Next("host_assigned");
        Check(assignment.at("matchId") == "server-1-1" && assignment.at("players").size() == 2 &&
            client.Next("route_commit").at("playerId") == id, "Match missing after a return");
        const auto start = client.Next("match_start");
        Check(start.at("startAtMs") <= start.at("serverTimeMs"), "Match starts again");
        client.Send(ForMatch(assignment, "world_ready"));
        return assignment;
    };
    a = std::make_unique<Raw>(port);
    const auto assignment = returning(*a);
    change = b.Next("player_connection");
    Check(change.at("playerId") == id && change.at("connected") == true, "Return not reported");
    const auto kept = player(*a, id);
    Check(kept.at("lastSequence") == 40 && kept.at("lastJumpId") == 2, "Another player after the return");
    move(*a, assignment, 41, 2);

    // The new connection wins if the server has not noticed that the old one is dead.
    Raw second(port);
    returning(second);
    Check(a->Next("error").at("code") == "replaced", "Earlier connection not told");
    Wait([&] { return a->Closed(); }, "earlier connection closed");
    Check(web.Players("server-1") == 2, "Replacing a connection changed the room");
    move(second, assignment, 42, 2);

    // Leaving on purpose frees the place at once. Staying away does so after the limit.
    second.Send({{"type", "leave"}});
    Check(b.Next("player_left").at("playerId") == id, "Departure not reported");
    Wait([&] { return second.Closed(); }, "connection closed after leaving");
    Raw gone(port);
    gone.Join("ANN", "server-1", session);
    Check(gone.Next("error").at("code") == "match_in_progress", "Returned after leaving");
    b.socket.stop();
    Wait([&] { return web.Room("server-1").at("phase") == "waiting"; }, "room free again");

    Raw c(port), d(port);
    c.Join("ANN", "server-1", session);
    const auto again = c.Next("welcome").at("playerId").get<std::string>();
    Check(again != id, "Player ID used again");
    d.Welcome();
    Begin(c, d);
    // During the countdown a lost connection still cancels the match.
    d.Phase("playing");
    c.socket.stop();
    Check(d.Next("player_connection").at("playerId") == again, "Player did not stay");
    const auto begin = Clock::now();
    Wait([&] {
        d.Send({{"type", "ping"}, {"clientTimeMs", 1}});
        std::this_thread::sleep_for(20ms);
        return web.Players("server-1") == 1;
    }, "absent player removed");
    Check(d.Next("player_left").at("playerId") == again && Clock::now() - begin > 1s, "Removed too early");
    std::lock_guard<std::mutex> lock(logMutex);
    Check(lines.find(session) == std::string::npos && lines.find("came back") != std::string::npos, "Wrong log");
}

// An app that loses the connection or goes to the background continues in the same match.
void AppRejoin(const ContentSource& content, const Json& play, HostPolicy policy = HostPolicy::Internal)
{
    const bool appJudges = policy == HostPolicy::AppOnly;
    auto settings = Settings();
    settings.hostPolicy = policy;
    settings.matchSeconds = 60;
    settings.idleLimit = 3s;
    settings.room.rejoinLimit = 4s;
    std::mutex logMutex;
    std::string lines;
    RoomServer server(content, settings, [&](const std::string& line) {
        std::lock_guard<std::mutex> lock(logMutex);
        lines += line + '\n';
    });
    const auto logged = [&](const std::string& text) {
        std::lock_guard<std::mutex> lock(logMutex);
        return lines.find(text) != std::string::npos;
    };
    App a(content, play), b(content, play);
    // The first app judges, and only a guest can come back.
    (appJudges ? b : a).EnterRoom(server.Port());
    (appJudges ? a : b).EnterRoom(server.Port());
    a.Ready();
    b.Ready();
    StageTwo::Input left;
    left.axes = {-1, 0};
    const auto until = [&](const auto& condition, const std::string& description) {
        Wait([&] {
            a.Step(left);
            b.Step();
            left.jump = false;
            return condition();
        }, description + " / " + a.game.panel.title + " " + a.game.panel.notice);
    };
    const auto me = [&]() -> const JellyCore::PlayerState& { return a.sessions.GetWorldView().player; };
    until([&] { return a.game.panel.title == "server-1  /  voting" && b.game.panel.title == a.game.panel.title; }, "voting");
    a.Press("classic");
    b.Press("classic");
    until([&] { return a.game.panel.playing && b.game.panel.playing; }, "match start");
    const auto matchId = a.sessions.Snapshot()->matchId;
    const auto id = me().id;
    left.jump = true;
    until([&] { return me().lastSequence > 100 && me().lastJumpId == 1; }, "first inputs");

    // The player is back in the same match, and the first inputs after the return count.
    const auto back = [&](const std::string& description, JellyCore::Counter before) {
        until([&] { return a.game.panel.playing; }, "return after " + description);
        Check(a.sessions.Snapshot()->matchId == matchId && me().id == id && a.game.panel.notice.empty() &&
            me().lastSequence >= before && a.sessions.GetWorldView().others.size() == 1, "Another match after " + description);
        const auto sequence = me().lastSequence, jump = me().lastJumpId;
        const auto begin = Clock::now();
        left.jump = true;
        until([&] { return me().lastSequence > sequence + 5 && me().lastJumpId == jump + 1; }, "input after " + description);
        Check(Clock::now() - begin < 1s, "Input ignored for a while after " + description);
    };

    // The server ends a connection that has become silent. The app learns of it later.
    auto sequence = me().lastSequence;
    Wait([&] {
        b.Step();
        return logged("is away");
    }, "silent app noticed");
    Check(b.game.panel.playing && b.sessions.GetWorldView().others.size() == 1, "The silent app left the match");
    a.Step();
    Check(a.game.panel.title == "RECONNECTING" && a.game.panel.active && !a.game.panel.playing && !a.game.panel.loading &&
        !a.sessions.Snapshot() && a.game.panel.buttons.size() == 1, "Connection loss not shown: " + a.game.panel.title);
    back("a lost connection", sequence);

    // A phone goes to the background. While it cannot show the world, it stays in the match without playing.
    sequence = me().lastSequence;
    a.game.Background();
    a.game.Background();
    Check(a.game.panel.title == "RECONNECTING" && !a.sessions.Snapshot(), "Background app still plays");
    const auto hidden = Clock::now();
    Wait([&] {
        a.game.UpdateUnfocused(Clock::now());
        b.Step();
        Check(!a.game.panel.playing, "Hidden app plays");
        return a.game.panel.loading && Clock::now() - hidden > 500ms;
    }, "hidden app connected again");
    back("the background", sequence);

    // Leaving on purpose frees the place at once, although the app could have come back.
    a.Press("back");
    Check(a.game.panel.title == "LAN SERVER" && a.game.panel.notice.empty(), "Leaving failed");
    const auto departure = Clock::now();
    Wait([&] {
        b.Step();
        return b.sessions.GetWorldView().others.empty();
    }, "departure");
    Check(Clock::now() - departure < 1s && b.game.panel.playing, "The place was kept after leaving");

    if (appJudges) {
        // The judge plays on alone, like a player whose match the server judges. Its app must stay in front.
        const auto tick = b.sessions.Snapshot()->tick;
        const auto alone = Clock::now();
        Wait([&] {
            b.Step();
            return Clock::now() - alone > 1500ms;
        }, "match of one player");
        Check(b.game.panel.playing && b.sessions.Snapshot()->tick > tick + 50, "The match stopped after the last guest left");
        b.game.Background();
        Check(b.game.panel.title == "LAN SERVER" && b.game.panel.notice == "SESSION INTERRUPTED", "Hidden app still judges");
        Wait([&] { return logged("server-1: match cancelled: host_left"); }, "match cancelled");
        return;
    }

    // Whoever stays away too long cannot return. This was the last player, so the room is free again.
    b.game.Background();
    Web web(server.Port());
    Wait([&] { return web.Players("server-1") == 0; }, "absent app removed", 8s);
    b.Until([&] { return b.game.panel.title == "server-1  /  waiting"; }, "room after the match");
    Check(b.game.panel.notice == "THE MATCH IS OVER" || b.game.panel.notice == "WAITING FOR ANOTHER PLAYER",
        "Unexpected notice " + b.game.panel.notice);

    // Another match runs in the room meanwhile.
    Raw c(server.Port());
    c.Welcome();
    b.Until([&] { return b.game.panel.roster.size() == 2; }, "second player");
    b.Ready();
    c.Send({{"type", "ready_vote"}, {"ready", true}});
    b.Until([&] { return b.game.panel.title == "server-1  /  voting"; }, "second voting");
    b.Press("classic");
    c.Send({{"type", "vote_mode"}, {"modeId", "classic"}});
    const auto assignment = c.Next("host_assigned");
    c.Send(ForMatch(assignment, "world_ready"));
    b.Until([&] { return b.game.panel.playing; }, "second match");
    b.game.Background();
    c.Next("player_connection");
    Wait([&] {
        c.Send({{"type", "ping"}, {"clientTimeMs", 1}});
        std::this_thread::sleep_for(20ms);
        return web.Players("server-1") == 1;
    }, "absent app removed from a running match", 8s);
    b.Until([&] { return b.game.panel.title == "LAN SERVER"; }, "refused return");
    Check(b.game.panel.notice == "COULD NOT REJOIN", "Wrong notice " + b.game.panel.notice);
}

// Whatever happens in one room or to one client, a match in another room goes on evenly.
void Isolation(const std::filesystem::path& root)
{
    std::atomic<bool> broken{false}, failing{false};
    const ContentSource content([&](const std::filesystem::path& path) {
        if (broken && path != "play.json") {
            throw std::runtime_error("Cannot read " + path.u8string());
        }
        return std::unique_ptr<std::istream>(std::make_unique<std::ifstream>(root / path, std::ios::binary));
    });
    auto settings = Settings();
    settings.matchSeconds = 60;
    settings.idleLimit = 3s;
    std::mutex logMutex;
    std::vector<std::string> lines;
    RoomServer server(content, settings, [&](const std::string& line) {
        std::lock_guard<std::mutex> lock(logMutex);
        lines.push_back(line);
        if (failing && line == "server-3: voting") {
            failing = false;
            throw std::runtime_error("test error");
        }
    });
    const auto logged = [&](const std::string& text) {
        std::lock_guard<std::mutex> lock(logMutex);
        return std::any_of(lines.begin(), lines.end(), [&](const auto& line) {
            return line.find(text) != std::string::npos;
        });
    };
    const auto port = server.Port();
    Web web(port);
    Raw a(port), b(port);
    a.Welcome();
    b.Welcome();
    Begin(a, b);
    // Watches the first room for the whole test.
    std::atomic<bool> done{false};
    auto steady = std::async(std::launch::async, [&] {
        Watch watch(a), other(b);
        while (!done) {
            watch.Step();
            other.Step();
        }
        return std::make_pair(std::max(watch.longest, other.longest), watch.count);
    });
    try {
        // The server cannot read the map of the second room. The players stay and can try again.
        Check(web.Create() == "server-2", "Second room missing");
        Raw c(port), d(port);
        c.Welcome("server-2");
        d.Welcome("server-2");
        broken = true;
        Assign(c, d);
        Check(c.Next("match_aborted").at("reason") == "server_error", "Map error not reported");
        c.Phase("waiting");
        d.Next("match_aborted");
        d.Phase("waiting");
        broken = false;
        Begin(c, d);
        c.Next("world_snapshot");

        // An unexpected error resets the third room only.
        Check(web.Create() == "server-3", "Third room missing");
        Raw e(port), f(port);
        e.Welcome("server-3");
        f.Welcome("server-3");
        failing = true;
        e.Send({{"type", "ready_vote"}, {"ready", true}});
        f.Send({{"type", "ready_vote"}, {"ready", true}});
        Wait([&] { return e.Closed() && f.Closed(); }, "broken room reset");
        Check(logged("server-3: reset after an error: test error") && web.Players("server-3") == 0,
            "Broken room not reset");
        Raw g(port);
        g.Welcome("server-3");

        // Clients that send nonsense lose their connection.
        const auto expel = [&](const std::string& reason, const auto& act) {
            Raw client(port);
            client.Welcome("server-3");
            act(client);
            Wait([&] { return client.Closed(); }, reason);
            Check(reason.empty() || logged(reason), "Not logged: " + reason);
        };
        expel("too many invalid messages", [](Raw& client) {
            for (int i = 0; i < 20; ++i) {
                client.Text(R"({"type":"ready_vote","ready":1})");
            }
        });
        expel("too many messages", [](Raw& client) {
            // The pause keeps the test independent of how fast the server empties its queue.
            for (int i = 0; i < 501; ++i) {
                client.Text(R"({"type":"unknown"})");
                if (i % 100 == 99) {
                    std::this_thread::sleep_for(20ms);
                }
            }
        });
        expel("", [](Raw& client) {
            client.Text(R"({"type":"chat","content":")" + std::string(StageFive::maxMessageBytes, 'x') + "\"}");
        });
        Raw badName(port);
        badName.Join("A\nB", "server-3");
        Check(badName.Next("error").at("code") == "invalid_nickname", "Control character accepted");
        // Fourteen characters fit in every language.
        std::string korean;
        for (int i = 0; i < 14; ++i) {
            korean += u8"\uac00";
        }
        Raw longName(port), longerName(port);
        longName.Join(" " + korean + " ", "server-3");
        Check(longName.Next("welcome").at("players").back().at("name") == korean, "Korean nickname changed");
        longerName.Join(korean + "A", "server-3");
        Check(longerName.Next("error").at("code") == "invalid_nickname", "Long nickname accepted");

        // One player of the second room freezes. Its partner keeps playing and sees it leave.
        d.frozen = true;
        const auto begin = Clock::now();
        auto partner = Watch(c);
        while (web.Players("server-2") == 2) {
            partner.Step();
            Check(Clock::now() - begin < 8s, "Frozen client not removed");
        }
        const auto idle = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - begin);
        d.frozen = false;
        std::cout << "frozen client removed after " << idle.count() << " ms, partner's longest state gap "
                  << partner.longest.count() << " ms\n";
        Check(partner.longest < 500ms, "A frozen client slowed its partner");
    } catch (...) {
        done = true;
        steady.wait();
        throw;
    }
    done = true;
    const auto [longest, states] = steady.get();
    std::cout << "first room: " << states << " states, longest gap " << longest.count() << " ms\n";
    Check(longest < 500ms, "Another room slowed the first");
}

// A client that sends but never reads fills its socket. It must not hold up the others.
void UnreadStates(const ContentSource& content)
{
    auto settings = Settings();
    settings.matchSeconds = 60;
    RoomServer server(content, settings);
    Web web(server.Port());
    Raw a(server.Port()), b(server.Port());
    a.Welcome();
    b.Welcome();
    Begin(a, b);
    b.frozen = true;
    const auto begin = Clock::now();
    Watch watch(a);
    while (web.Players("server-1") == 2) {
        watch.Step();
        // Still sending, so the server cannot tell from silence.
        b.socket.sendText(R"({"type":"ping","clientTimeMs":1})");
        Check(Clock::now() - begin < 20s, "Client that does not read was not removed");
    }
    const auto time = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - begin);
    std::cout << "client that does not read removed after " << time.count() << " ms, longest gap "
              << watch.longest.count() << " ms\n";
    Check(watch.longest < 500ms, "A client that does not read slowed the other");
}

void Refusals(const ContentSource& content)
{
    auto settings = Settings();
    settings.joinLimit = 500ms;
    settings.idleLimit = 1500ms;
    RoomServer server(content, settings);
    const auto port = server.Port();
    ix::HttpClient http;
    const auto address = "http://127.0.0.1:" + std::to_string(port);
    const auto get = [&](const std::string& path) {
        return http.get(address + path, http.createRequest());
    };
    Check(Json::parse(get("/api/modes")->body) == Json::parse(R"({"modes":[{"id":"classic"}]})"), "Wrong modes");
    auto rooms = Json::parse(get("/api/rooms")->body).at("rooms");
    Check(rooms.size() == 1 && rooms[0].at("id") == "server-1" && rooms[0].at("joinable") == true, "Wrong rooms");
    const auto clock = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    const auto serverTime = Json::parse(get("/api/time?t=1")->body).at("serverTimeMs").get<std::int64_t>();
    Check(serverTime >= clock && serverTime < clock + 5000, "Wrong time");
    Check(get("/")->statusCode == 404 && get("/..%2fplay.json")->statusCode == 404, "Unknown path served");

    bool refused = false;
    auto same = settings;
    same.port = port;
    try {
        RoomServer second(content, same);
    } catch (const std::runtime_error&) {
        refused = true;
    }
    Check(refused, "Two servers share a port");

    Raw wrongPath(port, "/other");
    Wait([&] { return wrongPath.Closed(); }, "wrong path closed");
    Raw silent(port);
    Raw unknownRoom(port);
    unknownRoom.Join("RAW", "missing");
    Check(unknownRoom.Next("error").at("code") == "room_not_found", "Joined a missing room");
    Wait([&] { return unknownRoom.Closed() && silent.Closed(); }, "refused clients closed");

    const Json complete{{"type", "join"}, {"room", "server-1"}, {"nickname", "WEB"}, {"hostProtocol", 1},
        {"mapVersion", "stage9"}};
    const std::pair<const char*, const char*> required[]{{"room", "room_not_found"}, {"nickname", "invalid_nickname"},
        {"hostProtocol", "unsupported_client"}, {"mapVersion", "unsupported_client"}};
    for (const auto& [field, code] : required) {
        for (const bool missing : {true, false}) {
            auto join = complete;
            if (missing) {
                join.erase(field);
            } else {
                join[field] = Json::array();
            }
            Raw client(port);
            client.Send(join);
            Check(client.Next("error").at("code") == code, std::string("Wrong refusal: ") + field);
            Wait([&] { return client.Closed(); }, "incomplete join closed");
        }
    }

    // Broken messages change nothing.
    Raw a(port);
    a.Text("{");
    a.Text("[]");
    a.Send({{"type", "ready_vote"}, {"ready", true}});
    const auto first = a.Welcome();
    for (const auto& text : {R"({"type":"ready_vote","ready":"yes"})", R"({"type":"vote_mode"})", R"({"type":7})",
             R"({"type":"player_input"})", R"({"type":"unknown"})", R"({"type":"chat","content":[]})"}) {
        a.Text(text);
    }
    a.Send({{"type", "ping"}, {"clientTimeMs", 7}});
    Check(a.Next("pong").at("clientTimeMs") == 7, "Wrong pong");
    a.Send({{"type", "chat"}, {"content", u8"\uc548\ub155"}});
    const auto chat = a.Next("chat");
    Check(chat.at("sender") == "RAW" && chat.at("content") == u8"\uc548\ub155" && chat.at("playerId") == first, "Wrong chat");

    // Four players fit. One that stops sending is removed.
    std::vector<std::unique_ptr<Raw>> others;
    for (int i = 0; i < 3; ++i) {
        others.push_back(std::make_unique<Raw>(port));
        Check(others.back()->Welcome() != first, "Repeated player ID");
    }
    Raw fifth(port);
    fifth.Join();
    Check(fifth.Next("error").at("code") == "room_full", "Fifth player joined");
    Wait([&] {
        a.Send({{"type", "ping"}, {"clientTimeMs", 1}});
        std::this_thread::sleep_for(20ms);
        rooms = Json::parse(get("/api/rooms")->body).at("rooms");
        return rooms[0].at("gamePlayers") == 1;
    }, "silent players removed");
    Check(!a.Closed(), "Active player removed");
}

// The majority can start the next match while someone still reads the last results.
void NextMatchFromResults(const ContentSource& content, const Json& play)
{
    auto settings = Settings();
    settings.matchSeconds = 0.5;
    RoomServer server(content, settings);
    App app(content, play);
    app.EnterRoom(server.Port());
    Raw a(server.Port()), b(server.Port());
    a.Welcome();
    b.Welcome();
    for (int round = 0; round < 2; ++round) {
        const auto assignment = Assign(a, b);
        a.Send(ForMatch(assignment, "world_ready"));
        b.Send(ForMatch(assignment, "world_ready"));
        app.Until([&] { return app.game.panel.playing; }, "match " + std::to_string(round));
        Check(app.sessions.Snapshot()->matchId == assignment.at("matchId"), "App plays another match");
        app.Until([&] { return app.game.panel.title == "RESULTS"; }, "results");
        a.Phase("waiting");
        b.Phase("waiting");
    }
}

// A phone can be silent for longer than the idle limit while it prepares its graphics.
void SlowLoading(const ContentSource& content)
{
    auto settings = Settings();
    settings.idleLimit = 1s;
    settings.matchSeconds = 60;
    RoomServer server(content, settings);
    Raw a(server.Port()), b(server.Port());
    a.Welcome();
    b.Welcome();
    const auto assignment = Assign(a, b);
    std::this_thread::sleep_for(2500ms);
    a.Send(ForMatch(assignment, "world_ready"));
    b.Send(ForMatch(assignment, "world_ready"));
    a.Next("match_start");
    b.Next("match_start");
    // The limit applies again during the match.
    Wait([&] { return a.Closed() && b.Closed(); }, "silent players removed from the match");
}

void Interruptions(const ContentSource& content)
{
    auto settings = Settings();
    settings.matchSeconds = 60;
    auto server = std::make_unique<RoomServer>(content, settings);
    const auto port = server->Port();
    Raw a(port), b(port);
    a.Welcome();
    b.Welcome();

    // One client cannot load the world. The room starts over.
    auto assignment = Assign(a, b);
    Check(assignment.at("hostId") == "server" && assignment.at("players").size() == 2, "Wrong assignment");
    a.Send(ForMatch(assignment, "world_failed"));
    Check(b.Next("match_aborted").at("reason") == "world_failed", "Match not aborted");
    b.Phase("waiting");
    a.Phase("waiting");

    const auto stale = assignment;
    assignment = Assign(a, b);
    Check(assignment.at("matchId") != stale.at("matchId"), "Repeated match ID");
    a.Send(ForMatch(stale, "world_ready"));
    a.Send(ForMatch(assignment, "world_ready"));
    b.Send(ForMatch(assignment, "world_ready"));
    const auto start = b.Next("match_start");
    const auto remaining = start.at("startAtMs").get<std::int64_t>() - start.at("serverTimeMs").get<std::int64_t>();
    Check(remaining > 200 && remaining <= 300, "Wrong start time");
    Check(b.Next("world_snapshot").at("tick") == 0, "First state missing");
    Raw late(port);
    late.Join();
    Check(late.Next("error").at("code") == "match_in_progress", "Joined a running match");

    // Nobody can act for someone else, and a result can only come from the server.
    auto forged = ForMatch(assignment, "match_result");
    forged.update({{"tick", 1}, {"standings", Json::array()}, {"reason", "forged"}});
    a.Send(forged);
    auto input = JellyCore::Encode(JellyCore::PlayerInput{assignment.at("matchId"), 1, 0, {1, 0}, false});
    input.update({{"hostGeneration", assignment.at("hostGeneration")}, {"routeVersion", 1},
        {"senderId", assignment.at("players")[1].at("id")}});
    a.Send(input);
    const auto sequence = [](const Json& state, const Json& id) {
        for (const auto& player : state.at("players")) {
            if (player.at("id") == id) {
                return player.at("lastSequence").get<int>();
            }
        }
        return -1;
    };
    Json state;
    Wait([&] {
        state = b.Next("world_snapshot");
        return sequence(state, assignment.at("players")[0].at("id")) == 1;
    }, "input applied to its sender");
    Check(sequence(state, assignment.at("players")[1].at("id")) == 0 && !state.contains("result"), "Forged message used");

    // One leaves, the other plays on. Then the server stops while the match runs.
    a.socket.stop();
    Check(b.Next("player_left").at("playerId") == assignment.at("players")[0].at("id"), "Departure not reported");
    Wait([&] { return b.Next("world_snapshot").at("players").size() == 1; }, "player removed from the world");
    const auto begin = Clock::now();
    server.reset();
    const auto time = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - begin);
    Check(b.Next("match_aborted").at("reason") == "server_stopping", "Shutdown not announced");
    Wait([&] { return b.Closed(); }, "connection closed");
    std::cout << "server stopped in " << time.count() << " ms\n";
    Check(time < 2s, "Slow shutdown");

    // The same port can be opened again at once.
    settings.port = port;
    server = std::make_unique<RoomServer>(content, settings);
    Raw again(port);
    again.Welcome();
}

// One client judges for the other. The server must notice whatever goes wrong with it.
void JudgeProtocol(const ContentSource& content, HostPolicy policy = HostPolicy::AppOnly)
{
    const bool browsers = policy == HostPolicy::WebOnly;
    const auto candidate = browsers ? JoinProfile::WebCandidate : JoinProfile::AppCandidate;
    auto settings = Settings();
    settings.hostPolicy = policy;
    settings.roomPolicies["server-2"] = HostPolicy::Internal;
    settings.relay.state = 1s;
    settings.relay.result = 500ms;
    settings.matchSeconds = 60;
    Log log;
    RoomServer server(content, settings, std::ref(log));
    const auto port = server.Port();
    Web web(port);

    // A match that the server judges runs beside everything below.
    Check(web.Create() == "server-2", "Second room missing");
    Raw c(port), d(port);
    JoinAs(c, candidate, "C", {}, "server-2");
    JoinAs(d, JoinProfile::Web, "D", {}, "server-2");
    Begin(c, d);
    std::atomic<bool> done{false};
    auto steady = std::async(std::launch::async, [&] {
        Watch watch(c), other(d);
        while (!done) {
            watch.Step();
            other.Step();
        }
        return std::max(watch.longest, other.longest);
    });
    try {
        const std::string session = "0123456789abcdef";
        auto guest = std::make_unique<Raw>(port);
        const auto guestId = JoinAs(*guest, JoinProfile::Web, "GUEST", session);
        const auto vote = [](Raw& a, Raw& b) {
            for (auto* client : {&a, &b}) {
                client->Send({{"type", "ready_vote"}, {"ready", true}});
            }
            for (auto* client : {&a, &b}) {
                client->Phase("voting");
                client->Send({{"type", "vote_mode"}, {"modeId", "classic"}});
            }
        };

        // Nobody can judge. The players hear why and stay together.
        {
            Raw other(port);
            JoinAs(other, JoinProfile::App);
            vote(*guest, other);
            const auto aborted = guest->Next("match_aborted");
            Check(aborted.at("reason") == "no_eligible_host" && aborted.at("matchId") == "server-1-1" &&
                aborted.at("hostGeneration") == 1 && log.Has(std::string("nobody can judge server-1-1: ") +
                    (browsers ? "p3 cannot host, p4 is no browser" : "p3 is no app, p4 is no app")),
                "Missing judge not reported");
            guest->Phase("waiting");
            Check(web.Players("server-1") == 2, "Players left with the match");
        }
        Wait([&] { return web.Players("server-1") == 1; }, "second player gone");

        auto host = std::make_unique<Raw>(port);
        auto hostId = JoinAs(*host, candidate, "HOST");
        // Starts the next match of these two. "begin" ends the countdown.
        const auto prepare = [&](bool begin = true) {
            for (auto* client : {guest.get(), host.get()}) {
                client->Send({{"type", "ready_vote"}, {"ready", true}});
            }
            for (auto* client : {guest.get(), host.get()}) {
                client->Phase("voting");
                client->Send({{"type", "vote_mode"}, {"modeId", "classic"}});
            }
            const auto assignment = guest->Next("host_assigned");
            Check(assignment.at("hostId") == hostId && host->Next("host_assigned") == assignment, "Wrong judge");
            if (begin) {
                guest->Send(Ready(assignment));
                host->Send(Ready(assignment));
                guest->Phase("playing");
                host->Phase("playing");
            }
            return assignment;
        };
        const auto aborted = [&](const std::string& reason) {
            const auto message = guest->Next("match_aborted");
            Check(message.at("reason") == reason, "Wrong reason " + message.dump());
            guest->Phase("waiting");
        };

        // A complete match. The guest cannot speak for the judge, and sees no standings before they are certain.
        const Judge judge(*host, prepare());
        const Judge forger(*guest, judge.assignment);
        judge.Send(judge.State(0));
        const auto first = guest->Next("world_snapshot");
        Check(first.at("tick") == 0 && first.at("routeVersion") == 1 && first.at("hostGeneration") == 2, "Wrong first state");
        forger.Send(forger.State(50));
        forger.Send(forger.LastState(51));
        forger.Send(*forger.LastState(51).result);
        // Broken messages and those of an earlier match change nothing.
        host->Text(R"({"type":"world_snapshot","matchId":"server-1-2","hostGeneration":2})");
        auto stale = Encode(judge.State(60));
        stale["hostGeneration"] = 1;
        host->Send(stale);
        judge.Send(JellyCore::GameEvent{"server-1-2", guestId, "JellyAbsorbed", 1, 1, 0});
        judge.Send(judge.State(3));
        Check(guest->Next("game_event").at("routeVersion") == 1 && guest->Next("world_snapshot").at("tick") == 3,
            "Wrong order of messages");
        // Only one of several requests reaches the judge. Routes are repeated for whoever they concern.
        for (int i = 0; i < 3; ++i) {
            guest->Send(ForMatch(judge.assignment, "snapshot_request"));
        }
        guest->Send({{"type", "ping"}, {"clientTimeMs", 5}});
        guest->Next("pong");
        host->Next("snapshot_request");
        host->Send({{"type", "ping"}, {"clientTimeMs", 5}});
        Check(host->First({"snapshot_request", "pong"}).at("type") == "pong", "Requests not combined");
        auto route = ForMatch(judge.assignment, "route_query");
        route["playerId"] = "p99";
        host->Send(route);
        route["playerId"] = guestId;
        host->Send(route);
        guest->Send(route);
        Check(host->Next("route_commit").at("playerId") == guestId && guest->Next("route_commit").at("playerId") == guestId,
            "Route not repeated");

        // The guest loses its connection and continues. Its new inputs count from the last state on.
        const auto input = [&](JellyCore::Counter sequence) {
            auto message = JellyCore::Encode(JellyCore::PlayerInput{judge.assignment.at("matchId"), sequence, 0, {1, 0}, false});
            message.update({{"hostGeneration", 2}, {"routeVersion", 1}});
            guest->Send(message);
        };
        input(9);
        Check(host->Next("player_input").at("sequence") == 9, "Input lost");
        guest = std::make_unique<Raw>(port);
        Check(host->Next("player_connection").at("connected") == false, "Lost connection not reported");
        judge.Send(judge.State(5));
        // The other connection must not overtake this state.
        host->Send({{"type", "ping"}, {"clientTimeMs", 1}});
        host->Next("pong");
        Check(JoinAs(*guest, JoinProfile::Web, "GUEST", session) == guestId &&
            guest->Next("host_assigned") == judge.assignment && guest->Next("route_commit").at("playerId") == guestId,
            "Guest could not continue");
        guest->Next("match_start");
        input(4);
        Check(host->Next("player_input").at("sequence") == 4, "Input after the return refused");
        judge.Send(judge.State(6));
        const auto after = guest->Next("world_snapshot").at("tick").get<int>();
        Check(after == 6, "Wrong state after the return: " + std::to_string(after));

        const auto last = judge.LastState(8);
        judge.Send(last);
        host->Send({{"type", "chat"}, {"content", "hold"}});
        Check(guest->First({"world_snapshot", "chat"}).at("type") == "chat", "Standings shown too early");
        judge.Send(*last.result);
        const auto final = guest->Next("world_snapshot");
        const auto result = guest->Next("match_result");
        Check(final.at("result") == Encode(*last.result) && result.at("standings") == final.at("result").at("standings") &&
            result.at("hostGeneration") == 2, "Wrong final state");
        guest->Phase("ended");
        guest->Send(ForMatch(judge.assignment, "snapshot_request"));
        Check(guest->Next("match_result") == result, "Result not repeated");
        host->Phase("ended");
        host->Phase("waiting");
        guest->Phase("waiting");
        Check(log.Has("server-1-2 judged by " + hostId + ": 5 states (ticks 0 to 8) and 2 inputs passed on, 3 x output of a guest"),
            "Wrong summary");

        // The result does not fit the last state, or never comes, or the world stops while the connection lives.
        const Judge wrong(*host, prepare());
        auto other = wrong.LastState(2);
        wrong.Send(other);
        other.result->standings[0].score = 7;
        wrong.Send(*other.result);
        aborted("invalid_result");
        host->Phase("waiting");
        const auto stall = [&](const std::string& description, std::chrono::milliseconds limit, const auto& before) {
            const Judge silent(*host, prepare());
            silent.Send(silent.State(0));
            before(silent);
            const auto begin = Clock::now();
            std::atomic<bool> over{false};
            auto pings = std::async(std::launch::async, [&] {
                while (!over) {
                    host->Send({{"type", "ping"}, {"clientTimeMs", 1}});
                    silent.Send(silent.State(0));
                    std::this_thread::sleep_for(50ms);
                }
            });
            Json message;
            try {
                message = guest->Next("match_aborted");
            } catch (...) {
                over = true;
                throw;
            }
            over = true;
            pings.wait();
            const auto time = Clock::now() - begin;
            Check(message.at("reason") == "host_stalled" && time > limit - 100ms && time < limit + 400ms, description);
            guest->Phase("waiting");
            host->Phase("waiting");
        };
        stall("Stalled world not noticed", 1s, [](const Judge&) {});
        stall("Missing result not noticed", 500ms, [](const Judge& silent) { silent.Send(silent.LastState(1)); });

        // The judge leaves while loading, during the countdown, during the match and just before the result.
        for (int moment = 0; moment < 5; ++moment) {
            const Judge leaving(*host, prepare(moment > 1));
            if (moment == 1) {
                guest->Send(Ready(leaving.assignment));
                host->Send(Ready(leaving.assignment));
                guest->Phase("countdown");
            } else if (moment > 1) {
                leaving.Send(leaving.State(0));
                guest->Next("world_snapshot");
            }
            if (moment == 3) {
                // An app in the background says so before its connection ends.
                host->Send(ForMatch(leaving.assignment, "app_background"));
            } else if (moment == 4) {
                leaving.Send(leaving.LastState(1));
                host->Send({{"type", "leave"}});
            } else {
                host->socket.stop();
            }
            const auto message = guest->First({"match_aborted", "player_left", "match_result"});
            Check(message.at("type") == "match_aborted" && message.at("reason") == "host_left",
                "Wrong message after the judge left: " + message.dump());
            guest->Phase("waiting");
            host = std::make_unique<Raw>(port);
            hostId = JoinAs(*host, candidate, "HOST");
            Wait([&] {
                guest->Send({{"type", "ping"}, {"clientTimeMs", 1}});
                std::this_thread::sleep_for(10ms);
                return web.Players("server-1") == 2;
            }, "earlier judge gone");
        }

        // After the result is certain, a departure no longer changes it.
        const Judge finished(*host, prepare());
        finished.Send(finished.LastState(1));
        finished.Send(*finished.LastState(1).result);
        guest->Next("match_result");
        host->socket.stop();
        Check(guest->First({"match_aborted", "phase_update"}).at("phase") == "ended", "Finished match cancelled");
        guest->Phase("waiting");
    } catch (...) {
        done = true;
        steady.wait();
        throw;
    }
    done = true;
    const auto longest = steady.get();
    std::cout << "other room: longest state gap " << longest.count() << " ms\n";
    Check(longest < 500ms && !log.Has("server-2: match cancelled") && !log.Has("reset after"), "Another room was disturbed");
}
}

int main(int argc, char** argv)
{
    try {
        Check(argc == 3 && ix::initNetSystem(), "Expected content and a part of the test");
        const auto root = std::filesystem::u8path(argv[1]);
        const ContentSource content(root);
        const auto play = content.ReadJson("play.json");
        const std::string part = argv[2];
        if (part == "match") {
            TwoApps(content, play);
        } else if (part == "results") {
            NextMatchFromResults(content, play);
        } else if (part == "messages") {
            Refusals(content);
            SlowLoading(content);
            Interruptions(content);
        } else if (part == "modes") {
            FourModes(content, play);
        } else if (part == "rooms") {
            Rooms(content);
            RoomNames(content);
        } else if (part == "rejoin") {
            Rejoin(content);
        } else if (part == "app-rejoin") {
            AppRejoin(content, play);
        } else if (part == "assignment") {
            // Each combination has a server of its own, so they can run at the same time.
            std::vector<std::future<void>> checks;
            const auto check = [&](JoinProfile first, JoinProfile second, HostPolicy policy, const std::string& kind = "") {
                checks.push_back(std::async(std::launch::async,
                    [&content, first, second, policy, kind] { CheckAssignment(content, first, second, policy, kind); }));
            };
            for (const auto first : {JoinProfile::App, JoinProfile::Web}) {
                for (const auto second : {JoinProfile::App, JoinProfile::Web, JoinProfile::AppCandidate,
                        JoinProfile::WebCandidate}) {
                    check(first, second, HostPolicy::Internal);
                }
            }
            check(JoinProfile::Web, JoinProfile::AppCandidate, HostPolicy::AppOnly, "app");
            for (auto& result : checks) {
                result.get();
            }
        } else if (part == "webhost") {
            CheckAssignment(content, JoinProfile::Web, JoinProfile::WebCandidate, HostPolicy::WebOnly, "web_wasm");
            CheckAssignment(content, JoinProfile::WebCandidate, JoinProfile::WebCandidate, HostPolicy::WebOnly, "web_wasm", true);
            CheckNoJudge(content, JoinProfile::Web, JoinProfile::Web);
            CheckNoJudge(content, JoinProfile::Web, JoinProfile::WebWrongApi);
            // An app or a client that does not say what it is keeps browsers from judging.
            CheckNoJudge(content, JoinProfile::WebCandidate, JoinProfile::AppCandidate);
            CheckNoJudge(content, JoinProfile::App, JoinProfile::WebCandidate);
        } else if (part == "autohost") {
            using P = JoinProfile;
            const auto policy = HostPolicy::Auto;
            CheckAssignment(content, P::Web, P::WebCandidate, policy, "web_wasm");
            CheckAssignment(content, P::WebCandidate, P::WebCandidate, policy, "web_wasm", true);
            CheckNoJudge(content, P::Web, P::WebWrongApi, policy);
            CheckNoJudge(content, P::Web, P::Web, policy);
            CheckAssignment(content, P::WebCandidate, P::AppCandidate, policy, "app");
            CheckAssignment(content, P::AndroidCandidate, P::WebCandidate, policy, "app", true);
            CheckAssignment(content, P::AndroidCandidate, P::AppCandidate, policy, "app", true);
            CheckAssignment(content, P::AppUnable, P::AppCandidate, policy, "app");
            CheckNoJudge(content, P::AppUnable, P::WebCandidate, policy);
            CheckNoJudge(content, P::App, P::WebCandidate, policy);
        } else if (part == "fallback") {
            const auto policy = HostPolicy::AutoFallback;
            CheckNoJudge(content, JoinProfile::WebAcceptsServer, JoinProfile::Web, policy);
            CheckAssignment(content, JoinProfile::WebAcceptsServer, JoinProfile::WebAcceptsServer, policy);
            CheckAssignment(content, JoinProfile::WebAcceptsServer, JoinProfile::WebCandidate, policy, "web_wasm");
        } else if (part == "reselection") {
            Reselection(content);
        } else if (part == "judge") {
            JudgeProtocol(content);
        } else if (part == "web-judge") {
            JudgeProtocol(content, HostPolicy::WebOnly);
        } else if (part == "app-match") {
            TwoApps(content, play, HostPolicy::AppOnly);
        } else if (part == "app-modes") {
            FourModes(content, play, HostPolicy::AppOnly);
        } else if (part == "app-guest-rejoin") {
            AppRejoin(content, play, HostPolicy::AppOnly);
        } else if (part == "isolation") {
            Isolation(root);
        } else if (part == "unread") {
            UnreadStates(content);
        } else {
            Check(false, "Unknown part");
        }
        ix::uninitNetSystem();
        std::cout << "Room server passed\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
