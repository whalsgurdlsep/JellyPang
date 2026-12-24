#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <nlohmann/json.hpp>

#include "QaEventLogService.hpp"

namespace jelly {

class IRelayConnection {
public:
    virtual ~IRelayConnection() = default;
    virtual const std::string& id() const = 0;
    virtual void send(
        std::shared_ptr<const std::string> utf8Payload,
        bool dropIfBusy,
        std::string coalesceKey = {}) = 0;
};

class RelayServerService {
public:
    explicit RelayServerService(QaEventLogService& qaLog);

    static int64_t nowMs();
    static std::string generateId(size_t hexLen = 8);

    int connectedCount() const;
    int gameClientCount() const;
    int chatClientCount() const;
    int activeRoomCount() const;

    void addConnection(const std::shared_ptr<IRelayConnection>& conn, const std::string& defaultClientType);
    void removeConnection(const std::string& clientId);

    nlohmann::json createOrGetRoom(const std::optional<std::string>& requestedId,
                                   const std::optional<std::string>& requestedLabel);
    nlohmann::json getRooms() const;

    void handleMessage(const std::shared_ptr<IRelayConnection>& conn, const std::string& rawText);

    void handleJoin(
        const std::shared_ptr<IRelayConnection>& conn,
        const std::optional<std::string>& nickname,
        const std::optional<std::string>& requestedRoom,
        const std::optional<std::string>& requestedClientType,
        const std::optional<std::string>& requestedSessionToken);

    void handleChangeRoom(
        const std::shared_ptr<IRelayConnection>& conn,
        const std::optional<std::string>& nextRoomId);

    void handleRelay(const std::string& senderId, const nlohmann::json& envelope);
    void handleRelayRawSlice(
        const std::string& senderId,
        const std::string& targetSpec,
        bool dropIfBusy,
        bool includeChat,
        std::string_view rawPayloadJson);
    void handleRawEcho(const std::string& senderId, const nlohmann::json& rawElement);
    void handleRoomMeta(const std::string& senderId, const nlohmann::json& envelope);
    void handleChat(const std::string& senderId, const std::optional<std::string>& content);
    void sendPong(const std::shared_ptr<IRelayConnection>& conn, const std::optional<int64_t>& clientTimeMs);
    void handleQaLog(const std::string& senderId, const nlohmann::json& envelope);

private:
    struct PeerState {
        std::string id;
        std::shared_ptr<IRelayConnection> connection;
        std::string nickname;
        std::string room;
        std::string clientType = "game";
        std::optional<std::string> sessionToken;
        bool isJoined = false;
        int64_t joinedOrder = 0;
    };

    struct RoomState {
        std::string id;
        std::string label;
        bool isDefault = false;
        std::optional<std::string> hostId;
        bool locked = false;
        std::unordered_set<std::string> lockedMemberTokens;
        nlohmann::json meta = nullptr;
    };

    struct OutboundBatch {
        std::vector<std::shared_ptr<IRelayConnection>> targets;
        std::shared_ptr<const std::string> payload;
        bool dropIfBusy = false;
        std::string coalesceKey;
    };

    RoomState& getOrCreateRoomLocked(const std::string& roomId);
    void leaveRoomLocked(PeerState& peer, std::vector<OutboundBatch>& outbound, int64_t nowMs);
    std::vector<std::shared_ptr<IRelayConnection>> resolveRelayTargetsLocked(
        const RoomState& room,
        const PeerState& sender,
        const std::string& targetSpec,
        bool includeChat) const;
    std::vector<std::shared_ptr<IRelayConnection>> getRoomConnectionsLocked(
        const std::string& roomId,
        const std::optional<std::string>& excludeId = std::nullopt,
        bool gameOnly = false) const;

    nlohmann::json buildRoomPeersLocked(const RoomState& room) const;
    nlohmann::json buildRoomUsersLocked(const RoomState& room) const;
    nlohmann::json buildRoomSummaryLocked(const RoomState& room) const;
    nlohmann::json buildRoomSummariesLocked() const;
    void queueRoomListBroadcastLocked(std::vector<OutboundBatch>& outbound, int64_t nowMs) const;

    static void dispatchOutbound(const std::vector<OutboundBatch>& outbound);
    static std::shared_ptr<const std::string> serialize(const nlohmann::json& msg);

    static bool equalsIgnoreCase(const std::string& a, const std::string& b);
    static std::string toLowerAscii(const std::string& s);
    static std::string trim(const std::string& s);
    static std::string normalizeClientType(const std::optional<std::string>& raw);
    static std::string sanitizeNickname(const std::optional<std::string>& raw, const std::string& fallbackId);
    static std::string sanitizeRoomId(const std::optional<std::string>& raw);
    static std::optional<std::string> sanitizeSessionToken(const std::optional<std::string>& raw);
    static std::optional<std::string> getOptString(const nlohmann::json& obj, const char* key);

    mutable std::mutex mutex_;
    std::unordered_map<std::string, std::shared_ptr<IRelayConnection>> connections_;
    std::unordered_map<std::string, PeerState> peers_;
    std::unordered_map<std::string, RoomState> rooms_;
    QaEventLogService& qaLog_;
    std::atomic<int64_t> joinSequence_{0};
};

} // namespace jelly
