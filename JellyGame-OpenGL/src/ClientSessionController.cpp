#include "ClientSessionController.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <utility>

namespace StageFive {
using namespace JellyCore;

OfflineSession::OfflineSession(const StageAsset::ContentSource& content, const StageAsset::Json& scene,
    std::uint32_t seed, StageTwo::EventSink report)
    : game(content, scene, seed, std::move(report)), client(game, seed)
{
}

SessionRole ClientSessionController::GetRole() const
{
    if (hostSession) {
        return SessionRole::Host;
    }
    return guestSession ? SessionRole::Guest : SessionRole::Offline;
}

void ClientSessionController::StopSession()
{
    worldView = {};
    ResetGuestPresentation();
    offline.reset();
    events.clear();
    hostSnapshot.reset();
    guestSession.reset();
    hostSession.reset();
    localPlayerId.clear();
}

OfflineSession& ClientSessionController::StartOffline(const StageAsset::ContentSource& content,
    std::uint32_t seed, StageTwo::EventSink report)
{
    StopSession();
    offline = std::make_unique<OfflineSession>(content, scene, seed, std::move(report));
    RefreshOfflineView();
    return *offline;
}

void ClientSessionController::RefreshOfflineView()
{
    if (offline) {
        worldView.ReadLocal(offline->game, offline->client.CameraPosition());
    }
}

void ClientSessionController::StartHost(const StageAsset::ContentSource& content, const MatchConfig& config,
    const std::string& playerId, const std::string& playerName)
{
    StartHostWithRoster(content, config, playerId, {{playerId, playerName}});
}

void ClientSessionController::StartHostWithRoster(const StageAsset::ContentSource& content, const MatchConfig& config,
    const std::string& playerId, const std::vector<std::pair<std::string, std::string>>& roster)
{
    StopSession();
    auto host = std::make_unique<HostSession>();
    host->Initialize(content, config);
    bool found = false;
    for (const auto& [id, name] : roster) {
        const bool local = id == playerId;
        if (!(local ? host->AddLocalPlayer(id, name) : host->AddPlayer(id, name))) {
            throw std::invalid_argument("Invalid host roster");
        }
        found |= local;
    }
    if (!found) {
        throw std::invalid_argument("Invalid local host");
    }
    localPlayerId = playerId;
    hostSession = std::move(host);
}

bool ClientSessionController::AddPlayer(const std::string& playerId, const std::string& name)
{
    return hostSession && hostSession->AddPlayer(playerId, name);
}

bool ClientSessionController::RemovePlayer(const std::string& playerId)
{
    if (!hostSession || playerId == localPlayerId || !hostSession->RemovePlayer(playerId)) {
        return false;
    }
    if (hostSnapshot) {
        RefreshHostView(hostSession->GetSnapshot());
    }
    return true;
}

bool ClientSessionController::StartMatch()
{
    if (!hostSession || !hostSession->StartMatch()) {
        return false;
    }
    RefreshHostView(hostSession->GetSnapshot());
    return true;
}

bool ClientSessionController::EndMatch()
{
    if (!hostSnapshot || hostSnapshot->result) {
        return false;
    }
    hostSession->EndMatch();
    RefreshHostView(hostSession->GetSnapshot());
    return true;
}

void ClientSessionController::StartGuest(const std::string& matchId, const std::string& playerId)
{
    StopSession();
    guestSession = std::make_unique<GuestSession>(matchId, playerId);
    localPlayerId = playerId;
}

void ClientSessionController::SampleInput(glm::vec2 axes, bool jumpHeld)
{
    if (hostSession) {
        hostSession->SampleLocalInput(axes, jumpHeld);
    } else if (guestSession) {
        guestSession->SampleInput(axes, jumpHeld);
    }
}

void ClientSessionController::SampleFrame(glm::vec2 axes, bool jumpPressed)
{
    SampleInput(axes, jumpPressed);
    if (jumpPressed) {
        SampleInput(axes, false);
    }
}

std::optional<PlayerInput> ClientSessionController::BuildInput()
{
    return guestSession ? guestSession->BuildInput() : std::nullopt;
}

bool ClientSessionController::ReceiveInput(const std::string& playerId, const PlayerInput& input)
{
    return hostSession && playerId != localPlayerId && hostSession->SubmitInput(playerId, input);
}

void ClientSessionController::ExpireMovement(const std::string& playerId)
{
    if (hostSession && playerId != localPlayerId) {
        hostSession->ExpireMovement(playerId);
    }
}

void ClientSessionController::RefreshHostView(WorldSnapshot snapshot)
{
    worldView.ReadSnapshot(snapshot, localPlayerId, scene);
    hostSnapshot = std::move(snapshot);
}

void ClientSessionController::Advance(std::chrono::steady_clock::time_point now)
{
    if (!hostSnapshot || hostSnapshot->result) {
        return;
    }
    hostSession->SubmitLocalInput();
    auto frame = hostSession->Advance(now);
    events.insert(events.end(), frame.events.begin(), frame.events.end());
    RefreshHostView(std::move(frame.snapshot));
    UpdateCamera(now);
}

bool ClientSessionController::ReceiveSnapshot(const WorldSnapshot& snapshot)
{
    if (!guestSession || snapshot.matchId != guestSession->GetMatchId()) {
        return false;
    }
    // Resolve scene references before committing the tick to ReceiveHistory.
    WorldView candidate;
    try {
        candidate.ReadSnapshot(snapshot, localPlayerId, scene);
    } catch (const std::logic_error&) {
        return false;
    } catch (const StageAsset::Json::exception&) {
        return false;
    }
    if (!guestSession->ReceiveSnapshot(snapshot)) {
        return false;
    }
    worldView = std::move(candidate);
    newGuestSnapshot = true;
    return true;
}

void ClientSessionController::ResetGuestPresentation()
{
    camera = {};
    cameraTime.reset();
    remoteTracks.clear();
    newGuestSnapshot = false;
    for (auto& other : worldView.others) {
        other.displayPosition = other.position;
    }
}

void ClientSessionController::UpdateGuestPresentation(std::chrono::steady_clock::time_point now)
{
    using namespace std::chrono_literals;
    if (!guestSession || !guestSession->GetSnapshot()) {
        return;
    }
    if (worldView.result) {
        ResetGuestPresentation();
        return;
    }
    // Sample once after polling. If several snapshots arrived together, only the last was displayed.
    if (std::exchange(newGuestSnapshot, false)) {
        const float fixedSeconds = scene.at("fixedSeconds");
        const float terminalSpeed = std::abs(scene.at("terminalSpeed").get<float>());
        for (const auto& other : worldView.others) {
            if (!other.alive || other.respawnAtMs || other.clearRank) {
                continue;
            }
            auto& track = remoteTracks[other.id];
            auto& samples = track.samples;
            if (!samples.empty()) {
                const auto& last = samples.back();
                const auto offset = other.position - last.position;
                // Allow an extra physics step for contact correction. Never slide across a warp.
                const float seconds = (static_cast<float>(worldView.tick - track.tick) + 1) * fixedSeconds;
                const float horizontal = other.status.moveSpeed * seconds;
                const float vertical = std::max(terminalSpeed, other.status.jumpForce) * seconds;
                if (now <= last.time || now - last.time > 150ms || track.deaths != other.deaths ||
                    offset.x * offset.x + offset.z * offset.z > horizontal * horizontal ||
                    std::abs(offset.y) > vertical) {
                    samples.clear();
                }
            }
            track.tick = worldView.tick;
            track.deaths = other.deaths;
            samples.push_back({now, other.position});
        }
        for (auto it = remoteTracks.begin(); it != remoteTracks.end();) {
            if (it->second.tick != worldView.tick) {
                it = remoteTracks.erase(it);
            } else {
                ++it;
            }
        }
    }

    const auto target = now - 33ms;
    for (auto& other : worldView.others) {
        const auto track = remoteTracks.find(other.id);
        if (track == remoteTracks.end()) {
            continue;
        }
        auto& samples = track->second.samples;
        while (samples.size() > 1 && samples[1].time <= target) {
            samples.pop_front();
        }
        const auto& first = samples.front();
        other.displayPosition = first.position;
        if (samples.size() > 1 && first.time < target) {
            const auto& next = samples[1];
            const float fraction = std::chrono::duration<float>(target - first.time).count() /
                std::chrono::duration<float>(next.time - first.time).count();
            other.displayPosition = glm::mix(first.position, next.position, fraction);
        }
    }
    UpdateCamera(now);
}

void ClientSessionController::UpdateCamera(std::chrono::steady_clock::time_point now)
{
    const double seconds = cameraTime ? std::chrono::duration<double>(now - *cameraTime).count() : 0;
    camera.Update(worldView, seconds);
    cameraTime = now;
}

bool ClientSessionController::ReceiveEvent(const GameEvent& event)
{
    return guestSession && guestSession->ReceiveEvent(event);
}

std::vector<GameEvent> ClientSessionController::ConsumeEvents()
{
    return guestSession ? guestSession->ConsumeEvents() : std::exchange(events, {});
}

const WorldSnapshot* ClientSessionController::Snapshot() const
{
    const auto& snapshot = guestSession ? guestSession->GetSnapshot() : hostSnapshot;
    return snapshot ? &*snapshot : nullptr;
}
}
