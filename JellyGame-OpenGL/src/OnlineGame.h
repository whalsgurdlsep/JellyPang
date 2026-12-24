#pragma once

#include "OnlineLobby.h"
#include "UserFiles.h"
#include "OnlineMatch.h"

namespace StageFive {
OnlineHud MakeOnlineHud(const WorldView& world);
OnlineResults MakeOnlineResults(const JellyCore::MatchResult& result,
    const JellyCore::WorldSnapshot* snapshot, const std::string& localId);

class OnlineGame {
public:
    OnlineGame(ClientSessionController& sessions, StageAsset::ContentSource content, UserFiles files = UserFiles{});
    ~OnlineGame();
    OnlineGame(const OnlineGame&) = delete;
    OnlineGame& operator=(const OnlineGame&) = delete;
    void Update(TimePoint now, const StageTwo::Input& input, bool assetsReady, const StageTwo::EventSink& report);
    void UpdateUnfocused(TimePoint now);
    bool CanPrepareWorld() const { return match && panel.loading && match->RoutesReady(); }
    void Background();
    void LoadFailed();
    TransportStats Stats() const { return transport ? transport->Stats() : TransportStats{}; }
    SnapshotReceipt LastReceipt() const { return match ? match->LastReceipt() : SnapshotReceipt{}; }
    OnlinePanel panel;

private:
    using Json = StageAsset::Json;
    void Act(const std::string& action, TimePoint now);
    void Receive(const NetworkEvent& event, TimePoint now);
    void Show(TimePoint now);
    void Send(const Json& message);
    void Leave();
    void CloseConnection();
    void Disconnect(std::string reason);
    void StartReconnecting(TimePoint now);
    void Reconnect(TimePoint now);

    ClientSessionController& sessions;
    StageAsset::ContentSource content;
    std::unique_ptr<RoomTransport> transport;
    SocketId server = 0;
    std::unique_ptr<OnlineMatch> match;
    std::string address = "127.0.0.1:5000", nickname, room, localId, phase, mode, notice;
    // Proves to the server that this app may continue as the player who lost the connection. Never shown or logged.
    std::string sessionToken;
    struct Reconnection {
        TimePoint until, nextAttempt;
    };
    std::optional<Reconnection> reconnection;
    struct Room {
        std::string id, status;
        bool joinable;
    };
    UserFiles files;
    OnlineLobby lobby;
    bool editingName = false;
    std::string draftName;
    std::vector<Room> rooms;
    std::vector<std::string> modes;
    std::set<std::pair<std::string, Counter>> seen;
    std::size_t roomIndex = 0;
    bool ready = false, pending = false;
    TimePoint nextPing{}, lastReply{};
    std::optional<std::int64_t> outstandingPing;
    std::chrono::milliseconds transit{};
};
}
