#include "ServerRoom.h"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace JellyServer {
using namespace std::chrono_literals;
using Json = StageAsset::Json;

namespace {
// Clients name their peers by player ID. The server uses one that no player receives.
constexpr const char* serverId = "server";
// All traffic passes the room socket, so the only route never changes.
constexpr std::uint64_t routeVersion = 1;
constexpr std::size_t maxChatBytes = 200, maxEmoteBytes = 24;

// Clients choose the pictures. The server only makes sure that the name of one is harmless.
bool ValidEmote(const std::string& id)
{
    return !id.empty() && id.size() <= maxEmoteBytes && std::all_of(id.begin(), id.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_';
    });
}

OutgoingMessage Pack(const Json& message)
{
    return {std::make_shared<const std::vector<std::string>>(1, message.dump()), false};
}
}

std::int64_t WallMilliseconds()
{
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

ServerRoom::ServerRoom(RoomSettings settings, std::uint32_t seed, StageAsset::ContentSource content,
    MatchOptions options, Callbacks callbacks)
    : rules(std::move(settings), seed), content(std::move(content)), options(options), callbacks(std::move(callbacks))
{
}

Json ServerRoom::Summary() const
{
    return {{"id", rules.Id()}, {"label", Label()}, {"phase", PhaseName(rules.Phase())},
        {"gamePlayers", rules.Members().size()}, {"joinable", rules.Joinable()}};
}

JoinResult ServerRoom::Join(const std::string& playerId, const std::string& name, TimePoint now, const std::string& session,
    const ClientInfo& client)
{
    Update(now);
    const auto result = rules.Join(playerId, name, now, session);
    if (result == JoinResult::Accepted) {
        clients[playerId] = client;
        // The client ignores everything else until it knows its own ID.
        Send(playerId, WithReady({{"type", "welcome"}, {"playerId", playerId}, {"label", Label()},
            {"phase", PhaseName(rules.Phase())}}));
    }
    Flush(now);
    return result;
}

void ServerRoom::Leave(const std::string& playerId, TimePoint now)
{
    Update(now);
    CancelIfJudge(playerId, now);
    rules.Leave(playerId, now);
    Flush(now);
}

void ServerRoom::Disconnected(const std::string& playerId, TimePoint now)
{
    Update(now);
    CancelIfJudge(playerId, now);
    if (!rules.Suspend(playerId, now)) {
        rules.Leave(playerId, now);
    }
    Flush(now);
}

std::string ServerRoom::FindSession(const std::string& session) const
{
    const auto* member = rules.FindSession(session);
    return member ? member->id : std::string();
}

void ServerRoom::CancelIfJudge(const std::string& playerId, TimePoint now)
{
    if (Judges(playerId)) {
        // Before the departure, so that the others hear of the match and not of a player who left it.
        rules.CancelMatch(match->generation, "host_left", now);
    }
}

bool ServerRoom::Rejoin(const std::string& playerId, TimePoint now, const ClientInfo& client)
{
    Update(now);
    const auto& members = rules.Members();
    if (std::none_of(members.begin(), members.end(), [&](const auto& member) { return member.id == playerId; })) {
        return false;
    }
    // The earlier connection had the world, not this one.
    CancelIfJudge(playerId, now);
    Flush(now);
    clients[playerId] = client;
    rules.Return(playerId, now);
    if (match && match->relay) {
        match->relay->PlayerReturned(playerId);
    }
    const auto phase = rules.Phase();
    Send(playerId, WithReady({{"type", "welcome"}, {"playerId", playerId}, {"label", Label()},
        {"phase", PhaseName(phase)}, {"rejoined", true}}));
    if (phase != RoomPhase::Waiting) {
        Send(playerId, PhaseUpdate(phase));
    }
    if (phase == RoomPhase::Voting) {
        Send(playerId, VoteUpdate(phase));
    }
    if (match) {
        Send(playerId, match->assignment);
        Send(playerId, RouteTo(playerId));
        if (rules.Match() && rules.Match()->startAt) {
            Send(playerId, MatchStart());
        }
    }
    Flush(now);
    return true;
}

void ServerRoom::Receive(const std::string& playerId, const Json& message, TimePoint received, TimePoint now)
{
    Update(now);
    const auto& type = message.at("type").get_ref<const std::string&>();
    if (type == "ping") {
        Send(playerId, {{"type", "pong"}, {"clientTimeMs", message.at("clientTimeMs").get<std::int64_t>()},
            {"serverTimeMs", WallMilliseconds()}});
    } else if (type == "ready_vote") {
        rules.SetReady(playerId, message.at("ready").get<bool>(), now);
    } else if (type == "vote_mode") {
        rules.Vote(playerId, message.at("modeId").get<std::string>(), now);
    } else if (type == "chat") {
        const auto& text = message.at("content").get_ref<const std::string&>();
        const auto& members = rules.Members();
        const auto sender = std::find_if(members.begin(), members.end(), [&](const auto& member) {
            return member.id == playerId;
        });
        if (sender != members.end() && !text.empty() && text.size() <= maxChatBytes) {
            Broadcast({{"type", "chat"}, {"playerId", playerId}, {"sender", sender->name}, {"content", text}});
        }
    } else if (type == "emote") {
        const auto& emote = message.at("emoteId").get_ref<const std::string&>();
        if (ValidEmote(emote)) {
            Broadcast({{"type", "emote"}, {"playerId", playerId}, {"emoteId", emote}});
        }
    } else if (match && message.contains("matchId") && message.at("matchId") == match->id &&
        message.at("hostGeneration") == match->generation) {
        ReceiveForMatch(playerId, message, received, now);
    } else if (type == "snapshot_request" && !lastResult.is_null() && message.at("matchId") == lastResult.at("matchId") &&
        message.at("hostGeneration") == lastResult.at("hostGeneration")) {
        Send(playerId, lastResult);
    }
    Flush(now);
}

void ServerRoom::ReceiveForMatch(const std::string& playerId, const Json& message, TimePoint received, TimePoint now)
{
    const auto& type = message.at("type").get_ref<const std::string&>();
    if (type == "player_input") {
        if (message.at("routeVersion") == routeVersion) {
            PassInput(playerId, message, received, now);
        }
    } else if (type == "world_ready") {
        if (Judges(playerId)) {
            if (!match->relay->ConfirmsWorld(message)) {
                clients[playerId].failedToJudge = true;
                rules.CancelMatch(match->generation, "world_failed", now);
                return;
            }
            match->judgeReady = true;
            rules.ServerLoaded(match->generation, now);
        }
        rules.PlayerLoaded(playerId, match->generation, now);
    } else if (type == "world_failed") {
        if (Judges(playerId)) {
            clients[playerId].failedToJudge = true;
        }
        rules.CancelMatch(match->generation, "world_failed", now);
    } else if (type == "route_request" || type == "route_query") {
        // The judge has a route to every guest and names the one it means.
        const auto guest = Judges(playerId) ? message.at("playerId").get<std::string>() : playerId;
        const auto& members = rules.Members();
        if (std::any_of(members.begin(), members.end(), [&](const auto& member) { return member.id == guest; })) {
            Send(playerId, RouteTo(guest));
        }
    } else if (type == "world_snapshot" || type == "snapshot_chunk" || type == "game_event" || type == "match_result") {
        if (Judges(playerId)) {
            ReceiveFromJudge(message, now);
        } else if (match->relay) {
            match->relay->Refuse("output of a guest");
        }
    } else if (type == "app_background") {
        CancelIfJudge(playerId, now);
    } else if (type == "snapshot_request" && match->relay && !Judges(playerId) && match->relay->PassStateRequest(now)) {
        // This server's own world needs no request. Its next state follows within 50 ms and TCP never loses the last one.
        Send(match->relay->JudgeId(), ForMatch("snapshot_request"));
    }
}

void ServerRoom::PassInput(const std::string& playerId, const Json& message, TimePoint received, TimePoint now)
{
    if (match->runner) {
        match->runner->Submit(playerId, JellyCore::ReadInput(message), received);
    } else if (Judges(playerId)) {
        match->relay->Refuse("input of the judge");
    } else if (auto input = match->relay->PassInput(playerId, message, received, now)) {
        input->update({{"hostGeneration", match->generation}, {"routeVersion", routeVersion}});
        Send(match->relay->JudgeId(), *input);
    }
}

void ServerRoom::ReceiveFromJudge(const Json& message, TimePoint now)
{
    auto& relay = *match->relay;
    try {
        if (message.at("type") != "match_result") {
            if (auto output = relay.PassOutput(message, now)) {
                BroadcastWorld(PackWorld(std::move(*output)));
            }
        } else if (auto final = relay.ReceiveResult(message)) {
            const auto state = PackWorld(std::move(final->state));
            // Nobody sees a result before the room has accepted the end of the match.
            if (rules.FinishMatch(match->generation, now)) {
                BroadcastWorld(state);
                BroadcastResult(std::move(final->result));
            }
        }
    } catch (const std::length_error& error) {
        // A state that is too large is the fault of the client that sent it, not of the room.
        throw std::invalid_argument(error.what());
    }
}

void ServerRoom::BroadcastResult(Json result)
{
    result["hostGeneration"] = match->generation;
    Broadcast(result);
    lastResult = std::move(result);
}

void ServerRoom::Update(TimePoint now)
{
    stopping.erase(std::remove_if(stopping.begin(), stopping.end(), [](const auto& task) {
        return task.wait_for(0s) == std::future_status::ready;
    }), stopping.end());
    rules.Update(now);
    Flush(now);
    if (match && match->relay) {
        if (const auto failure = match->relay->Failure(now); !failure.empty()) {
            rules.CancelMatch(match->generation, failure, now);
            Flush(now);
        }
        return;
    }
    if (!match || !match->runner) {
        return;
    }
    const auto generation = match->generation;
    for (auto& output : match->runner->Poll()) {
        if (output.kind == MatchOutput::Kind::Loaded) {
            rules.ServerLoaded(generation, now);
        } else if (output.kind == MatchOutput::Kind::Failed) {
            callbacks.log(rules.Id() + ": match failed: " + output.error);
            rules.CancelMatch(generation, "server_error", now);
        } else if (output.message.at("type") == "match_result") {
            BroadcastResult(std::move(output.message));
            rules.FinishMatch(generation, now);
        } else {
            BroadcastWorld(PackWorld(std::move(output.message)));
        }
    }
    Flush(now);
}

std::optional<TimePoint> ServerRoom::Deadline() const
{
    auto deadline = rules.Deadline();
    if (match && match->relay && match->relay->Deadline() && (!deadline || *match->relay->Deadline() < *deadline)) {
        deadline = match->relay->Deadline();
    }
    return deadline;
}

void ServerRoom::Close(const std::string& reason, TimePoint now)
{
    Update(now);
    if (match) {
        rules.CancelMatch(match->generation, reason, now);
    }
    Flush(now);
}

void ServerRoom::Flush(TimePoint now)
{
    // Preparing a match can fail and produce more events.
    for (auto events = rules.ConsumeEvents(); !events.empty(); events = rules.ConsumeEvents()) {
        for (const auto& event : events) {
            Apply(event, now);
        }
    }
}

void ServerRoom::Apply(const RoomEvent& event, TimePoint now)
{
    using Kind = RoomEvent::Kind;
    switch (event.kind) {
    case Kind::PlayerJoined:
        for (const auto& member : rules.Members()) {
            if (member.id != event.playerId) {
                Send(member.id, WithReady({{"type", "ready_update"}, {"phase", PhaseName(rules.Phase())}}));
            }
        }
        break;
    case Kind::PlayerLeft:
        clients.erase(event.playerId);
        if (!match && rules.Phase() == event.phase) {
            Broadcast(WithReady({{"type", "ready_update"}, {"phase", PhaseName(event.phase)}}));
        }
        if (match) {
            if (match->runner) {
                match->runner->RemovePlayer(event.playerId);
            } else if (match->relay) {
                match->relay->RemovePlayer(event.playerId);
            }
            auto left = ForMatch("player_left");
            left["playerId"] = event.playerId;
            Broadcast(left);
        }
        break;
    case Kind::PlayerAway:
    case Kind::PlayerReturned:
        callbacks.log(rules.Id() + ": " + event.playerId + (event.kind == Kind::PlayerAway ? " is away" : " came back"));
        Broadcast({{"type", "player_connection"}, {"playerId", event.playerId},
            {"connected", event.kind == Kind::PlayerReturned}});
        break;
    case Kind::ReadyChanged:
        Broadcast(WithReady({{"type", "ready_update"}, {"phase", PhaseName(event.phase)}}));
        break;
    case Kind::VoteChanged:
        Broadcast(VoteUpdate(event.phase));
        break;
    case Kind::PhaseChanged:
        callbacks.log(rules.Id() + ": " + PhaseName(event.phase));
        Broadcast(PhaseUpdate(event.phase));
        if (event.phase == RoomPhase::Ended || event.phase == RoomPhase::Waiting) {
            ReleaseMatch();
        }
        break;
    case Kind::MatchPrepared:
        PrepareMatch(now);
        break;
    case Kind::MatchScheduled:
        if (match->runner) {
            match->runner->Start(*rules.Match()->startAt);
        } else {
            match->relay->Start(*rules.Match()->startAt);
        }
        Broadcast(MatchStart());
        break;
    case Kind::MatchCancelled:
        callbacks.log(rules.Id() + ": match cancelled: " + event.reason);
        if (match) {
            if (match->relay && !match->judgeReady && event.reason == "loading_timeout") {
                clients[match->relay->JudgeId()].failedToJudge = true;
            }
            auto aborted = ForMatch("match_aborted");
            aborted["reason"] = event.reason;
            Broadcast(aborted);
            ReleaseMatch();
        }
        break;
    }
}

void ServerRoom::PrepareMatch(TimePoint now)
{
    const auto plan = *rules.Match();
    try {
        auto config = MakeConfig(plan, options.fixedSeconds);
        if (options.limitSeconds) {
            config.limitSeconds = *options.limitSeconds;
        }
        match.emplace();
        match->id = plan.matchId;
        match->mode = plan.mode;
        match->generation = plan.generation;
        const auto choice = SelectHost(options.hostPolicy, plan.players, clients);
        if (choice.kind == HostKind::Server) {
            match->runner = std::make_unique<MatchRunner>(content, config, plan.players, callbacks.wake);
        } else {
            if (choice.kind == HostKind::Nobody) {
                callbacks.log(rules.Id() + ": nobody can judge " + plan.matchId + ": " + choice.reason);
                rules.CancelMatch(plan.generation, "no_eligible_host", now);
                return;
            }
            match->relay = std::make_unique<ParticipantMatch>(config, choice.playerId, plan.players, options.relay);
        }

        auto assignment = ForMatch("host_assigned");
        assignment.update({{"room", rules.Id()}, {"roomId", rules.Id()}, {"hostId", serverId},
            {"config", JellyCore::Encode(config)}, {"players", Json::array()}});
        if (match->relay) {
            assignment.update({{"hostKind", choice.kind == HostKind::Browser ? "web_wasm" : "app"},
                {"hostId", match->relay->JudgeId()}});
        }
        for (const auto& player : plan.players) {
            assignment["players"].push_back({{"id", player.id}, {"name", player.name}});
        }
        match->assignment = std::move(assignment);
        Broadcast(match->assignment);
        for (const auto& player : plan.players) {
            if (Judges(player.id)) {
                continue;
            }
            const auto route = RouteTo(player.id);
            Send(player.id, route);
            if (match->relay) {
                // The judge waits for the route of every guest before it reports its world.
                Send(match->relay->JudgeId(), route);
            }
        }
        callbacks.log(rules.Id() + ": prepared " + plan.matchId + " (" + plan.mode + ", " +
            std::to_string(plan.players.size()) + " players, judged by " +
            (!match->relay ? "the server" : (choice.kind == HostKind::Browser ? "the browser of " : "the app of ") +
                choice.playerId) + (choice.reason.empty() ? "" : "; " + choice.reason) + ")");
    } catch (const std::exception& error) {
        callbacks.log(rules.Id() + ": cannot prepare a match: " + error.what());
        rules.CancelMatch(plan.generation, "server_error", now);
    }
}

void ServerRoom::ReleaseMatch()
{
    if (match && match->relay) {
        callbacks.log(rules.Id() + ": " + match->relay->Summary());
    }
    if (match && match->runner) {
        stopping.push_back(std::async(std::launch::async, [runner = std::move(match->runner)]() mutable {
            runner.reset();
        }));
    }
    match.reset();
}

Json ServerRoom::ForMatch(const std::string& type) const
{
    return {{"type", type}, {"matchId", match->id}, {"hostGeneration", match->generation}};
}

Json ServerRoom::RouteTo(const std::string& playerId) const
{
    auto route = ForMatch("route_commit");
    route.update({{"playerId", playerId}, {"route", "Relay"}, {"routeVersion", routeVersion}});
    return route;
}

Json ServerRoom::MatchStart() const
{
    // Only the difference matters to clients. Their clocks do not have to agree with this one.
    const auto serverTime = WallMilliseconds();
    const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(
        *rules.Match()->startAt - std::chrono::steady_clock::now()).count();
    auto start = ForMatch("match_start");
    start.update({{"serverTimeMs", serverTime},
        {"startAtMs", serverTime + std::max<std::int64_t>(0, remaining)}});
    return start;
}

Json ServerRoom::VoteUpdate(RoomPhase phase) const
{
    Json votes = Json::object();
    for (const auto& member : rules.Members()) {
        if (!member.vote.empty()) {
            votes[member.id] = member.vote;
        }
    }
    return WithReady({{"type", "vote_update"}, {"phase", PhaseName(phase)}, {"votes", std::move(votes)}});
}

Json ServerRoom::PhaseUpdate(RoomPhase phase) const
{
    auto update = WithReady({{"type", "phase_update"}, {"phase", PhaseName(phase)}});
    if (!rules.Match()) {
        return update;
    }
    const auto& plan = *rules.Match();
    update["selectedModeId"] = plan.mode;
    if (phase == RoomPhase::Roulette) {
        update["winningTicketIndex"] = plan.winningIndex;
        auto tickets = Json::array();
        for (const auto& ticket : plan.tickets) {
            tickets.push_back({{"playerId", ticket.playerId}, {"playerName", ticket.playerName},
                {"modeId", ticket.modeId}});
        }
        update["rouletteTickets"] = std::move(tickets);
    }
    return update;
}

Json ServerRoom::WithReady(Json message) const
{
    const auto server = WallMilliseconds();
    message["serverTimeMs"] = server;
    message["phaseEndsAtMs"] = nullptr;
    if (const auto end = rules.Deadline()) {
        const auto remaining = *end - std::chrono::steady_clock::now();
        const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(remaining).count();
        message["phaseEndsAtMs"] = server + std::max<std::int64_t>(0, ms);
    }
    auto players = Json::array();
    auto ready = Json::array();
    for (const auto& member : rules.Members()) {
        players.push_back({{"id", member.id}, {"name", member.name}});
        if (member.awayUntil) {
            players.back()["away"] = true;
        }
        if (member.ready) {
            ready.push_back(member.id);
        }
    }
    message["players"] = std::move(players);
    message["readyCount"] = ready.size();
    message["requiredMajority"] = rules.RequiredReady();
    message.update({{"room", rules.Id()}, {"readyPlayerIds", std::move(ready)},
        {"requiredReady", rules.RequiredReady()}, {"playerCount", rules.Members().size()}});
    return message;
}

void ServerRoom::Send(const std::string& playerId, const Json& message)
{
    callbacks.send(playerId, Pack(message));
}

void ServerRoom::Broadcast(const Json& message)
{
    const auto packed = Pack(message);
    for (const auto& member : rules.Members()) {
        callbacks.send(member.id, packed);
    }
}

OutgoingMessage ServerRoom::PackWorld(Json message) const
{
    const bool passing = message.at("type") == "world_snapshot" && !message.contains("result");
    return {std::make_shared<const std::vector<std::string>>(
        StageFive::PackState(std::move(message), match->generation, routeVersion)), passing};
}

void ServerRoom::BroadcastWorld(const OutgoingMessage& packed)
{
    for (const auto& member : rules.Members()) {
        if (!Judges(member.id)) {
            callbacks.send(member.id, packed);
        }
    }
}
}
