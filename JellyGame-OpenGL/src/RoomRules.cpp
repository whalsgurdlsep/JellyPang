#include "RoomRules.h"

#include "GameRandom.h"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace JellyServer {
const char* PhaseName(RoomPhase phase)
{
    switch (phase) {
    case RoomPhase::Waiting:
        return "waiting";
    case RoomPhase::Voting:
        return "voting";
    case RoomPhase::Roulette:
        return "roulette";
    case RoomPhase::Loading:
        return "loading";
    case RoomPhase::Countdown:
        return "countdown";
    case RoomPhase::Playing:
        return "playing";
    case RoomPhase::Ended:
        return "ended";
    }
    throw std::invalid_argument("Unknown room phase");
}

RoomRules::RoomRules(RoomSettings options, std::uint32_t seed) : settings(std::move(options)), random(seed)
{
    const auto& modes = settings.modes;
    if (settings.id.empty() || modes.empty() || std::count(modes.begin(), modes.end(), "") ||
        settings.maxPlayers < minPlayers) {
        throw std::invalid_argument("Invalid room settings");
    }
    for (const auto time : {settings.readyDelay, settings.votingTime, settings.votingFastFinish, settings.loadingLimit,
            settings.countdownTime, settings.resultTime, settings.rouletteTime, settings.rejoinLimit}) {
        if (time.count() < 0) {
            throw std::invalid_argument("Invalid room timing");
        }
    }
}

std::size_t RoomRules::RequiredReady() const
{
    return JellyCore::RoomFlow::RequiredReady(members.size());
}

std::size_t RoomRules::ReadyCount() const
{
    return static_cast<std::size_t>(std::count_if(members.begin(), members.end(), [](const auto& member) {
        return member.ready;
    }));
}

RoomMember* RoomRules::Find(const std::string& playerId)
{
    const auto found = std::find_if(members.begin(), members.end(), [&](const auto& member) {
        return member.id == playerId;
    });
    return found == members.end() ? nullptr : &*found;
}

const RoomMember* RoomRules::FindSession(const std::string& session) const
{
    const auto found = std::find_if(members.begin(), members.end(), [&](const auto& member) {
        return !session.empty() && member.session == session;
    });
    return found == members.end() ? nullptr : &*found;
}

void RoomRules::Emit(Kind kind, const std::string& playerId, const std::string& reason)
{
    events.push_back({kind, phase, playerId, match ? match->generation : 0, reason});
}

std::vector<RoomEvent> RoomRules::ConsumeEvents()
{
    return std::exchange(events, {});
}

void RoomRules::Enter(RoomPhase next, std::optional<TimePoint> until)
{
    phase = next;
    deadline = until;
    Emit(Kind::PhaseChanged);
}

JoinResult RoomRules::Join(const std::string& playerId, const std::string& name, TimePoint now, const std::string& session)
{
    Update(now);
    if (playerId.empty() || name.empty()) {
        return JoinResult::InvalidPlayer;
    }
    if (Find(playerId)) {
        return JoinResult::AlreadyJoined;
    }
    if (phase != RoomPhase::Waiting) {
        return JoinResult::MatchInProgress;
    }
    if (members.size() >= settings.maxPlayers) {
        return JoinResult::RoomFull;
    }
    RoomMember member;
    member.id = playerId;
    member.name = name;
    member.session = session;
    members.push_back(std::move(member));
    // One more player can raise the majority and stop a start that was already pending.
    ReviewReady(now);
    Emit(Kind::PlayerJoined, playerId);
    return JoinResult::Accepted;
}

bool RoomRules::Leave(const std::string& playerId, TimePoint now)
{
    Update(now);
    const auto* member = Find(playerId);
    if (!member) {
        return false;
    }
    Remove(*member, now);
    return true;
}

bool RoomRules::Suspend(const std::string& playerId, TimePoint now)
{
    Update(now);
    auto* member = Find(playerId);
    // A departure while the match loads still cancels it, because every player has to confirm the world.
    if (!member || member->session.empty() || member->awayUntil ||
        (phase != RoomPhase::Playing && phase != RoomPhase::Ended)) {
        return false;
    }
    member->awayUntil = now + settings.rejoinLimit;
    Emit(Kind::PlayerAway, playerId);
    return true;
}

bool RoomRules::Return(const std::string& playerId, TimePoint now)
{
    Update(now);
    auto* member = Find(playerId);
    if (!member || !member->awayUntil) {
        return false;
    }
    member->awayUntil.reset();
    Emit(Kind::PlayerReturned, playerId);
    return true;
}

void RoomRules::Remove(const RoomMember& member, TimePoint now)
{
    const auto playerId = member.id;
    const bool wasReady = member.ready;
    const bool hadVoted = !member.vote.empty();
    members.erase(members.begin() + (&member - members.data()));
    Emit(Kind::PlayerLeft, playerId);

    switch (phase) {
    case RoomPhase::Waiting:
        // Losing someone who agreed to start asks the others to agree again.
        if (members.size() < minPlayers || (deadline && wasReady)) {
            const bool changed = ReadyCount() > 0;
            for (auto& other : members) {
                other.ready = false;
            }
            deadline.reset();
            if (changed) {
                Emit(Kind::ReadyChanged);
            }
        } else {
            ReviewReady(now);
        }
        break;
    case RoomPhase::Voting:
        if (members.size() < minPlayers || wasReady || hadVoted) {
            ReturnToWaiting();
        } else {
            ReviewVotes(now);
        }
        break;
    case RoomPhase::Roulette:
        if (members.size() < minPlayers || wasReady || hadVoted) {
            ReturnToWaiting();
        } else {
            // A non-voter can leave before loading without affecting the draw.
            auto& roster = match->players;
            roster.erase(std::remove_if(roster.begin(), roster.end(), [&](const auto& player) {
                return player.id == playerId;
            }), roster.end());
        }
        break;
    case RoomPhase::Loading:
    case RoomPhase::Countdown:
        // The roster has already been sent to the server and every client.
        Cancel("player_left");
        break;
    case RoomPhase::Playing:
        // The core ends the match by the rules of its mode while anyone remains.
        if (members.empty()) {
            Cancel("empty");
        }
        break;
    case RoomPhase::Ended:
        if (members.empty()) {
            ReturnToWaiting();
        }
        break;
    }
}

bool RoomRules::SetReady(const std::string& playerId, bool ready, TimePoint now)
{
    Update(now);
    auto* member = Find(playerId);
    if (!member || phase != RoomPhase::Waiting || member->ready == ready ||
        (ready && members.size() < minPlayers)) {
        return false;
    }
    member->ready = ready;
    ReviewReady(now);
    Emit(Kind::ReadyChanged, playerId);
    return true;
}

void RoomRules::ReviewReady(TimePoint now)
{
    if (members.size() < minPlayers || ReadyCount() < RequiredReady()) {
        deadline.reset();
    } else if (!deadline) {
        // Further votes to start do not extend a pending start.
        deadline = now + settings.readyDelay;
    }
}

bool RoomRules::Vote(const std::string& playerId, const std::string& mode, TimePoint now)
{
    Update(now);
    auto* member = Find(playerId);
    if (!member || phase != RoomPhase::Voting || member->vote == mode ||
        std::find(settings.modes.begin(), settings.modes.end(), mode) == settings.modes.end()) {
        return false;
    }
    member->vote = mode;
    ReviewVotes(now);
    Emit(Kind::VoteChanged, playerId);
    return true;
}

void RoomRules::ReviewVotes(TimePoint now)
{
    const bool complete = std::all_of(members.begin(), members.end(), [](const auto& member) {
        return !member.vote.empty();
    });
    if (complete) {
        // Leave a moment to change a vote. Changing it does not extend the time again.
        deadline = std::min(*deadline, now + settings.votingFastFinish);
    }
}

std::string RoomRules::DrawMode(MatchPlan& plan)
{
    std::vector<JellyCore::RoomFlow::Ticket> roster;
    for (const auto& member : members) {
        roster.push_back({member.id, member.name, member.vote});
    }
    plan.tickets = JellyCore::RoomFlow::Tickets(roster, settings.modes);
    plan.winningIndex = GameRandom::Below(random, static_cast<std::uint32_t>(plan.tickets.size()));
    return plan.tickets[plan.winningIndex].modeId;
}

void RoomRules::PrepareMatch(TimePoint now)
{
    MatchPlan plan;
    plan.generation = ++lastGeneration;
    plan.matchId = settings.id + "-" + std::to_string(plan.generation);
    plan.mode = DrawMode(plan);
    plan.seed = static_cast<std::uint32_t>(random());
    for (auto& member : members) {
        member.loaded = false;
        plan.players.push_back({member.id, member.name});
    }
    match = std::move(plan);
    serverLoaded = false;
    if (settings.rouletteTime.count()) {
        Enter(RoomPhase::Roulette, now + settings.rouletteTime);
        return;
    }
    Enter(RoomPhase::Loading, now + settings.loadingLimit);
    Emit(Kind::MatchPrepared);
}

bool RoomRules::MatchActive(std::uint64_t generation) const
{
    return match && match->generation == generation &&
        (phase == RoomPhase::Loading || phase == RoomPhase::Countdown || phase == RoomPhase::Playing);
}

bool RoomRules::ServerLoaded(std::uint64_t generation, TimePoint now)
{
    Update(now);
    if (phase != RoomPhase::Loading || !MatchActive(generation) || serverLoaded) {
        return false;
    }
    serverLoaded = true;
    ReviewLoading(now);
    return true;
}

bool RoomRules::PlayerLoaded(const std::string& playerId, std::uint64_t generation, TimePoint now)
{
    Update(now);
    auto* member = Find(playerId);
    if (!member || phase != RoomPhase::Loading || !MatchActive(generation) || member->loaded) {
        return false;
    }
    member->loaded = true;
    ReviewLoading(now);
    return true;
}

void RoomRules::ReviewLoading(TimePoint now)
{
    const bool complete = serverLoaded && std::all_of(members.begin(), members.end(), [](const auto& member) {
        return member.loaded;
    });
    if (complete) {
        match->startAt = now + settings.countdownTime;
        Enter(RoomPhase::Countdown, match->startAt);
        Emit(Kind::MatchScheduled);
    }
}

bool RoomRules::FinishMatch(std::uint64_t generation, TimePoint now)
{
    Update(now);
    if (phase != RoomPhase::Playing || !MatchActive(generation)) {
        return false;
    }
    Enter(RoomPhase::Ended, now + settings.resultTime);
    return true;
}

bool RoomRules::CancelMatch(std::uint64_t generation, const std::string& reason, TimePoint now)
{
    Update(now);
    if (!MatchActive(generation)) {
        return false;
    }
    Cancel(reason);
    return true;
}

void RoomRules::Cancel(const std::string& reason)
{
    // Report the match before the phase. Clients drop it while its identity still matches.
    Emit(Kind::MatchCancelled, {}, reason);
    ReturnToWaiting();
}

void RoomRules::ReturnToWaiting()
{
    // The room must not wait for someone without a connection to get ready.
    for (auto member = members.begin(); member != members.end();) {
        if (!member->awayUntil) {
            ++member;
            continue;
        }
        const auto playerId = member->id;
        member = members.erase(member);
        Emit(Kind::PlayerLeft, playerId);
    }
    for (auto& member : members) {
        member.ready = member.loaded = false;
        member.vote.clear();
    }
    match.reset();
    serverLoaded = false;
    Enter(RoomPhase::Waiting, {});
}

void RoomRules::Update(TimePoint now)
{
    const auto expired = [&](const auto& member) {
        return member.awayUntil && now >= *member.awayUntil;
    };
    for (auto member = std::find_if(members.begin(), members.end(), expired); member != members.end();
         member = std::find_if(members.begin(), members.end(), expired)) {
        Remove(*member, now);
    }
    if (!deadline || now < *deadline) {
        return;
    }
    switch (phase) {
    case RoomPhase::Waiting:
        for (auto& member : members) {
            member.vote.clear();
        }
        Enter(RoomPhase::Voting, now + settings.votingTime);
        break;
    case RoomPhase::Voting:
        PrepareMatch(now);
        break;
    case RoomPhase::Roulette:
        Enter(RoomPhase::Loading, now + settings.loadingLimit);
        Emit(Kind::MatchPrepared);
        break;
    case RoomPhase::Loading:
        Cancel("loading_timeout");
        break;
    case RoomPhase::Countdown:
        // The match has no deadline here. Its rules decide the end and the server reports it.
        Enter(RoomPhase::Playing, {});
        break;
    case RoomPhase::Playing:
        break;
    case RoomPhase::Ended:
        ReturnToWaiting();
        break;
    }
}
}
