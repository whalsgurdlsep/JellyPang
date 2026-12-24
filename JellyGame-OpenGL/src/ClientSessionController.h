#pragma once

#include "GameClientSession.h"
#include "HostSession.h"
#include "GuestSession.h"
#include "WorldView.h"

#include <chrono>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <vector>

namespace StageFive {

enum class SessionRole {
    Offline,
    Host,
    Guest
};

// GameClientSession borrows its game. The pair stays at one address until the role changes.
struct OfflineSession {
    OfflineSession(const StageAsset::ContentSource& content, const StageAsset::Json& scene,
        std::uint32_t seed, StageTwo::EventSink report);
    OfflineSession(const OfflineSession&) = delete;
    OfflineSession& operator=(const OfflineSession&) = delete;

    StageTwo::Game game;
    GameClientSession client;
};

class ClientSessionController {
public:
    // The platform owns the exported scene for the lifetime of the controller.
    explicit ClientSessionController(const StageAsset::Json& scene) : scene(scene) {}
    ClientSessionController(StageAsset::Json&&) = delete;
    SessionRole GetRole() const;
    OfflineSession& StartOffline(const StageAsset::ContentSource& content, std::uint32_t seed,
        StageTwo::EventSink report = {});
    OfflineSession* GetOffline() { return offline.get(); }
    void RefreshOfflineView();

    void StartHost(const StageAsset::ContentSource& content, const JellyCore::MatchConfig& config,
        const std::string& playerId, const std::string& playerName);
    void StartHostWithRoster(const StageAsset::ContentSource& content, const JellyCore::MatchConfig& config,
        const std::string& playerId, const std::vector<std::pair<std::string, std::string>>& roster);
    bool AddPlayer(const std::string& playerId, const std::string& name);
    bool RemovePlayer(const std::string& playerId);
    bool StartMatch();
    bool EndMatch();
    void StartGuest(const std::string& matchId, const std::string& playerId);
    void StopSession();

    void SampleInput(glm::vec2 axes, bool jumpHeld);
    // GLFW and TakeJump deliver already consumed edges, including consecutive taps.
    void SampleFrame(glm::vec2 axes, bool jumpPressed);
    std::optional<JellyCore::PlayerInput> BuildInput();
    bool ReceiveInput(const std::string& playerId, const JellyCore::PlayerInput& input);
    void ExpireMovement(const std::string& playerId);
    void Advance(std::chrono::steady_clock::time_point now);
    bool ReceiveSnapshot(const JellyCore::WorldSnapshot& snapshot);
    void UpdateGuestPresentation(std::chrono::steady_clock::time_point now);
    void ResetGuestPresentation();
    bool ReceiveEvent(const JellyCore::GameEvent& event);
    std::vector<JellyCore::GameEvent> ConsumeEvents();
    const JellyCore::WorldSnapshot* Snapshot() const;
    const WorldView& GetWorldView() const { return worldView; }

private:
    void RefreshHostView(JellyCore::WorldSnapshot snapshot);

    struct PositionSample {
        std::chrono::steady_clock::time_point time;
        glm::vec3 position;
    };

    struct RemoteTrack {
        std::deque<PositionSample> samples;
        JellyCore::Counter tick = 0;
        int deaths = 0;
    };

    const StageAsset::Json& scene;
    std::unique_ptr<OfflineSession> offline;
    std::unique_ptr<JellyCore::HostSession> hostSession;
    std::unique_ptr<JellyCore::GuestSession> guestSession;
    std::optional<JellyCore::WorldSnapshot> hostSnapshot;
    std::vector<JellyCore::GameEvent> events;
    void UpdateCamera(std::chrono::steady_clock::time_point now);
    SurvivalCamera camera;
    std::optional<std::chrono::steady_clock::time_point> cameraTime;
    WorldView worldView;
    std::map<std::string, RemoteTrack> remoteTracks;
    bool newGuestSnapshot = false;
    std::string localPlayerId;
};

}
