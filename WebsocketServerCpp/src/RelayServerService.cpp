#include "RelayServerService.hpp"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <random>
#include <string_view>

namespace jelly {

namespace {

void skipWs(std::string_view s, std::size_t& i) {
    while (i < s.size()) {
        const char c = s[i];
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n') ++i;
        else break;
    }
}

bool isHexDigit(char c) {
    return (c >= '0' && c <= '9') ||
           (c >= 'a' && c <= 'f') ||
           (c >= 'A' && c <= 'F');
}

bool skipJsonString(std::string_view s, std::size_t& i) {
    if (i >= s.size() || s[i] != '"') return false;
    ++i;
    while (i < s.size()) {
        const unsigned char c = static_cast<unsigned char>(s[i++]);
        if (c == '"') return true;
        if (c == '\\') {
            if (i >= s.size()) return false;
            const char esc = s[i++];
            if (esc == 'u') {
                if (i + 4 > s.size()) return false;
                if (!isHexDigit(s[i]) || !isHexDigit(s[i + 1]) ||
                    !isHexDigit(s[i + 2]) || !isHexDigit(s[i + 3])) {
                    return false;
                }
                i += 4;
            } else if (esc != '"' && esc != '\\' && esc != '/' &&
                       esc != 'b' && esc != 'f' && esc != 'n' &&
                       esc != 'r' && esc != 't') {
                return false;
            }
        } else if (c < 0x20) {
            return false;
        }
    }
    return false;
}

// Decodes a simple JSON string (declines \uXXXX so caller falls back to full nlohmann::json parser)
bool readSimpleJsonString(std::string_view s, std::size_t& i, std::string& out) {
    if (i >= s.size() || s[i] != '"') return false;
    ++i;
    out.clear();
    while (i < s.size()) {
        const unsigned char c = static_cast<unsigned char>(s[i++]);
        if (c == '"') return true;
        if (c == '\\') {
            if (i >= s.size()) return false;
            const char esc = s[i++];
            switch (esc) {
                case '"': out.push_back('"'); break;
                case '\\': out.push_back('\\'); break;
                case '/': out.push_back('/'); break;
                case 'b': out.push_back('\b'); break;
                case 'f': out.push_back('\f'); break;
                case 'n': out.push_back('\n'); break;
                case 'r': out.push_back('\r'); break;
                case 't': out.push_back('\t'); break;
                default: return false; // e.g. \uXXXX -> fallback to full parser
            }
        } else if (c < 0x20) {
            return false;
        } else {
            out.push_back(static_cast<char>(c));
        }
    }
    return false;
}

bool skipJsonNumber(std::string_view s, std::size_t& i) {
    if (i < s.size() && s[i] == '-') ++i;
    if (i >= s.size()) return false;
    if (s[i] == '0') {
        ++i;
    } else if (s[i] >= '1' && s[i] <= '9') {
        ++i;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
    } else {
        return false;
    }
    if (i < s.size() && s[i] == '.') {
        ++i;
        if (i >= s.size() || s[i] < '0' || s[i] > '9') return false;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
    }
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
        ++i;
        if (i < s.size() && (s[i] == '+' || s[i] == '-')) ++i;
        if (i >= s.size() || s[i] < '0' || s[i] > '9') return false;
        while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i;
    }
    return true;
}

bool skipJsonValue(std::string_view s, std::size_t& i, int depth = 0) {
    if (depth > 64) return false;
    skipWs(s, i);
    if (i >= s.size()) return false;
    const char c = s[i];
    if (c == '"') return skipJsonString(s, i);
    if (c == '{') {
        ++i;
        skipWs(s, i);
        if (i < s.size() && s[i] == '}') {
            ++i;
            return true;
        }
        for (;;) {
            skipWs(s, i);
            if (!skipJsonString(s, i)) return false;
            skipWs(s, i);
            if (i >= s.size() || s[i] != ':') return false;
            ++i;
            if (!skipJsonValue(s, i, depth + 1)) return false;
            skipWs(s, i);
            if (i < s.size() && s[i] == ',') {
                ++i;
                continue;
            }
            if (i < s.size() && s[i] == '}') {
                ++i;
                return true;
            }
            return false;
        }
    }
    if (c == '[') {
        ++i;
        skipWs(s, i);
        if (i < s.size() && s[i] == ']') {
            ++i;
            return true;
        }
        for (;;) {
            if (!skipJsonValue(s, i, depth + 1)) return false;
            skipWs(s, i);
            if (i < s.size() && s[i] == ',') {
                ++i;
                continue;
            }
            if (i < s.size() && s[i] == ']') {
                ++i;
                return true;
            }
            return false;
        }
    }
    if (c == 't') {
        if (s.substr(i, 4) != "true") return false;
        i += 4;
        return true;
    }
    if (c == 'f') {
        if (s.substr(i, 5) != "false") return false;
        i += 5;
        return true;
    }
    if (c == 'n') {
        if (s.substr(i, 4) != "null") return false;
        i += 4;
        return true;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
        return skipJsonNumber(s, i);
    }
    return false;
}

struct FastRelaySlice {
    std::string target = "others";
    bool dropIfBusy = false;
    bool includeChat = false;
    std::string_view payloadJson;
    bool hasPayload = false;
};

// Zero-allocation single-pass RFC-8259 scanner for high-frequency {"type":"relay", ...} messages.
// Returns false for any non-"relay" message or complex escape so handleMessage uses nlohmann::json.
bool tryExtractFastRelaySlice(std::string_view raw, FastRelaySlice& out) {
    std::size_t i = 0;
    skipWs(raw, i);
    if (i >= raw.size() || raw[i] != '{') return false;
    ++i;
    skipWs(raw, i);
    if (i < raw.size() && raw[i] == '}') return false;

    bool isRelayType = false;
    std::string key;
    std::string strVal;

    for (;;) {
        skipWs(raw, i);
        if (!readSimpleJsonString(raw, i, key)) return false;
        skipWs(raw, i);
        if (i >= raw.size() || raw[i] != ':') return false;
        ++i;
        skipWs(raw, i);
        if (i >= raw.size()) return false;

        if (key == "type") {
            if (!readSimpleJsonString(raw, i, strVal)) return false;
            // Quick check: if not "relay", bail out early to nlohmann::json path!
            std::size_t b = 0;
            while (b < strVal.size() && std::isspace(static_cast<unsigned char>(strVal[b]))) ++b;
            std::size_t e = strVal.size();
            while (e > b && std::isspace(static_cast<unsigned char>(strVal[e - 1]))) --e;
            if (e - b != 5) return false;
            const char c0 = strVal[b] | 0x20;
            const char c1 = strVal[b + 1] | 0x20;
            const char c2 = strVal[b + 2] | 0x20;
            const char c3 = strVal[b + 3] | 0x20;
            const char c4 = strVal[b + 4] | 0x20;
            if (c0 != 'r' || c1 != 'e' || c2 != 'l' || c3 != 'a' || c4 != 'y') return false;
            isRelayType = true;
        } else if (key == "target") {
            if (raw[i] == '"') {
                if (!readSimpleJsonString(raw, i, strVal)) return false;
                out.target = strVal;
            } else if (!skipJsonValue(raw, i, 1)) {
                return false;
            }
        } else if (key == "dropIfBusy") {
            const std::size_t valStart = i;
            if (!skipJsonValue(raw, i, 1)) return false;
            auto tok = raw.substr(valStart, i - valStart);
            if (tok == "true") out.dropIfBusy = true;
            else if (tok == "false") out.dropIfBusy = false;
        } else if (key == "includeChat") {
            const std::size_t valStart = i;
            if (!skipJsonValue(raw, i, 1)) return false;
            auto tok = raw.substr(valStart, i - valStart);
            if (tok == "true") out.includeChat = true;
            else if (tok == "false") out.includeChat = false;
        } else if (key == "payload") {
            const std::size_t valStart = i;
            if (!skipJsonValue(raw, i, 1)) return false;
            out.payloadJson = raw.substr(valStart, i - valStart);
            out.hasPayload = (out.payloadJson != "null");
        } else {
            if (!skipJsonValue(raw, i, 1)) return false;
        }

        skipWs(raw, i);
        if (i < raw.size() && raw[i] == ',') {
            ++i;
            continue;
        }
        if (i < raw.size() && raw[i] == '}') {
            ++i;
            break;
        }
        return false;
    }

    skipWs(raw, i);
    if (i != raw.size()) return false;
    return isRelayType;
}

void appendJsonEscaped(std::string& out, std::string_view s) {
    out.push_back('"');
    for (unsigned char c : s) {
        switch (c) {
            case '"': out.append("\\\""); break;
            case '\\': out.append("\\\\"); break;
            case '\b': out.append("\\b"); break;
            case '\f': out.append("\\f"); break;
            case '\n': out.append("\\n"); break;
            case '\r': out.append("\\r"); break;
            case '\t': out.append("\\t"); break;
            default:
                if (c < 0x20) {
                    char hex[8];
                    std::snprintf(hex, sizeof(hex), "\\u%04x", static_cast<unsigned int>(c));
                    out.append(hex);
                } else {
                    out.push_back(static_cast<char>(c));
                }
                break;
        }
    }
    out.push_back('"');
}

} // namespace

RelayServerService::RelayServerService(QaEventLogService& qaLog) : qaLog_(qaLog) {
    const std::vector<std::pair<std::string, std::string>> defaults = {
        {"server-1", "1서버 · 초원 무대"},
        {"server-2", "2서버 · 디저트 무대"},
        {"server-3", "3서버 · 별빛 무대"}
    };
    for (const auto& [id, label] : defaults) {
        RoomState r;
        r.id = id;
        r.label = label;
        r.isDefault = true;
        rooms_[id] = std::move(r);
    }
}

int64_t RelayServerService::nowMs() {
    return QaEventLogService::nowMs();
}

std::string RelayServerService::generateId(size_t hexLen) {
    static thread_local std::mt19937_64 rng{std::random_device{}()};
    static constexpr char kHex[] = "0123456789abcdef";
    std::string out;
    out.reserve(hexLen);
    for (size_t i = 0; i < hexLen; ++i) {
        out.push_back(kHex[rng() & 0xF]);
    }
    return out;
}

int RelayServerService::connectedCount() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return static_cast<int>(connections_.size());
}

int RelayServerService::gameClientCount() const {
    std::lock_guard<std::mutex> lock(mutex_);
    int count = 0;
    for (const auto& [_, p] : peers_) {
        if (p.isJoined && p.clientType == "game") ++count;
    }
    return count;
}

int RelayServerService::chatClientCount() const {
    std::lock_guard<std::mutex> lock(mutex_);
    int count = 0;
    for (const auto& [_, p] : peers_) {
        if (p.isJoined && p.clientType == "chat") ++count;
    }
    return count;
}

int RelayServerService::activeRoomCount() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return static_cast<int>(rooms_.size());
}

void RelayServerService::addConnection(const std::shared_ptr<IRelayConnection>& conn, const std::string& defaultClientType) {
    std::lock_guard<std::mutex> lock(mutex_);
    connections_[conn->id()] = conn;
    PeerState p;
    p.id = conn->id();
    p.connection = conn;
    p.clientType = normalizeClientType(defaultClientType);
    peers_[conn->id()] = std::move(p);
}

void RelayServerService::removeConnection(const std::string& clientId) {
    const int64_t ms = nowMs();
    std::vector<OutboundBatch> outbound;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        connections_.erase(clientId);
        auto it = peers_.find(clientId);
        if (it == peers_.end()) return;

        PeerState peer = std::move(it->second);
        peers_.erase(it);

        if (peer.isJoined) {
            leaveRoomLocked(peer, outbound, ms);
            queueRoomListBroadcastLocked(outbound, ms);
        }
    }
    dispatchOutbound(outbound);
}

nlohmann::json RelayServerService::createOrGetRoom(
    const std::optional<std::string>& requestedId,
    const std::optional<std::string>& requestedLabel) {
    std::lock_guard<std::mutex> lock(mutex_);
    std::string id = (!requestedId || trim(*requestedId).empty())
        ? ("room-" + generateId(5))
        : sanitizeRoomId(requestedId);

    auto it = rooms_.find(id);
    if (it == rooms_.end()) {
        std::string label = (!requestedLabel || trim(*requestedLabel).empty())
            ? ("#" + id + " 무대")
            : trim(*requestedLabel);
        if (label.size() > 84) label.resize(84);

        RoomState r;
        r.id = id;
        r.label = label;
        r.isDefault = false;
        it = rooms_.emplace(id, std::move(r)).first;
    }
    return buildRoomSummaryLocked(it->second);
}

nlohmann::json RelayServerService::getRooms() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return buildRoomSummariesLocked();
}

void RelayServerService::handleMessage(const std::shared_ptr<IRelayConnection>& conn, const std::string& rawText) {
    // Fast zero-copy path for high-frequency 20Hz "relay" packets:
    // Validates RFC-8259 JSON in a single linear pass without allocating thousands of
    // nlohmann::json DOM nodes or re-formatting floating-point arrays.
    FastRelaySlice fastRelay;
    if (tryExtractFastRelaySlice(rawText, fastRelay)) {
        if (fastRelay.hasPayload) {
            std::string targetSpec = trim(fastRelay.target);
            if (targetSpec.empty()) targetSpec = "others";
            handleRelayRawSlice(
                conn->id(),
                targetSpec,
                fastRelay.dropIfBusy,
                fastRelay.includeChat,
                fastRelay.payloadJson);
        }
        return;
    }

    nlohmann::json doc;
    try {
        doc = nlohmann::json::parse(rawText);
    } catch (...) {
        return;
    }
    if (!doc.is_object()) return;

    auto typeOpt = getOptString(doc, "type");
    if (!typeOpt || trim(*typeOpt).empty()) return;

    const std::string type = toLowerAscii(trim(*typeOpt));
    auto roomOpt = getOptString(doc, "room");
    if (!roomOpt || trim(*roomOpt).empty()) {
        roomOpt = getOptString(doc, "server");
    }

    if (type == "join") {
        handleJoin(
            conn,
            getOptString(doc, "nickname"),
            roomOpt,
            getOptString(doc, "clientType"),
            getOptString(doc, "sessionToken"));
    } else if (type == "change_room" || type == "switch_server") {
        handleChangeRoom(conn, roomOpt);
    } else if (type == "relay") {
        handleRelay(conn->id(), doc);
    } else if (type == "room_meta") {
        handleRoomMeta(conn->id(), doc);
    } else if (type == "chat") {
        // [CHAT DISABLED] handleChat(conn->id(), getOptString(doc, "content"));
    } else if (type == "ping") {
        std::optional<int64_t> clientTimeMs;
        if (doc.contains("clientTimeMs") && doc["clientTimeMs"].is_number_integer()) {
            clientTimeMs = doc["clientTimeMs"].get<int64_t>();
        }
        sendPong(conn, clientTimeMs);
    } else if (type == "qa_log") {
        handleQaLog(conn->id(), doc);
    } else {
        handleRawEcho(conn->id(), doc);
    }
}

void RelayServerService::handleJoin(
    const std::shared_ptr<IRelayConnection>& conn,
    const std::optional<std::string>& nickname,
    const std::optional<std::string>& requestedRoom,
    const std::optional<std::string>& requestedClientType,
    const std::optional<std::string>& requestedSessionToken) {
    const std::string safeNick = sanitizeNickname(nickname, conn->id());
    const std::string targetRoomId = sanitizeRoomId(requestedRoom);
    const auto safeToken = sanitizeSessionToken(requestedSessionToken);
    const int64_t ms = nowMs();
    const std::string ts = QaEventLogService::currentUtcIsoString();

    std::vector<OutboundBatch> outbound;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(conn->id());
        if (pit == peers_.end()) return;
        PeerState& peer = pit->second;

        if (requestedClientType && !trim(*requestedClientType).empty()) {
            peer.clientType = normalizeClientType(requestedClientType);
        }
        if (safeToken) {
            peer.sessionToken = safeToken;
        }

        RoomState& targetRoom = getOrCreateRoomLocked(targetRoomId);
        const bool alreadyInSameRoom = peer.isJoined && equalsIgnoreCase(peer.room, targetRoom.id);
        const bool canRejoin = peer.sessionToken.has_value() &&
            targetRoom.lockedMemberTokens.count(*peer.sessionToken) > 0;

        if (peer.clientType == "game" && !alreadyInSameRoom && targetRoom.locked && !canRejoin) {
            auto summaries = buildRoomSummariesLocked();
            nlohmann::json reject = {
                {"type", "join_rejected"},
                {"code", "ROOM_ALREADY_STARTED"},
                {"room", targetRoom.id},
                {"roomLabel", targetRoom.label},
                {"locked", true},
                {"servers", summaries},
                {"rooms", summaries},
                {"serverTimeMs", ms},
                {"timestamp", ts},
                {"content", "🔒 " + targetRoom.label + "(#" + targetRoom.id + ") 방은 이미 게임이 시작되어 입장할 수 없습니다."}
            };
            if (!targetRoom.meta.is_null()) reject["meta"] = targetRoom.meta;
            outbound.push_back({{conn}, serialize(reject), false});
            goto dispatch;
        }

        const bool isRejoin = peer.clientType == "game" && !alreadyInSameRoom && targetRoom.locked && canRejoin;
        if (peer.isJoined && !alreadyInSameRoom) {
            leaveRoomLocked(peer, outbound, ms);
        }

        // Re-fetch room reference in case leaveRoomLocked erased another room
        RoomState& room = getOrCreateRoomLocked(targetRoomId);
        peer.nickname = safeNick;
        peer.room = room.id;
        peer.isJoined = true;
        if (!alreadyInSameRoom) {
            peer.joinedOrder = joinSequence_.fetch_add(1) + 1;
        }

        if (peer.clientType == "game" && !room.hostId.has_value()) {
            room.hostId = peer.id;
        }

        const auto roomPeers = buildRoomPeersLocked(room);
        const auto roomUsers = buildRoomUsersLocked(room);
        const auto roomSummaries = buildRoomSummariesLocked();
        const bool isHost = room.hostId.has_value() && *room.hostId == peer.id;

        nlohmann::json welcome = {
            {"type", peer.clientType == "chat" ? "joined" : "relay_welcome"},
            {"clientId", peer.id},
            {"senderId", peer.id},
            {"sender", peer.nickname},
            {"clientType", peer.clientType},
            {"room", room.id},
            {"roomLabel", room.label},
            {"isHost", peer.clientType == "chat" ? false : isHost},
            {"locked", room.locked},
            {"peers", roomPeers},
            {"users", roomUsers},
            {"rooms", roomSummaries},
            {"servers", roomSummaries},
            {"serverTimeMs", ms},
            {"timestamp", ts}
        };
        if (room.hostId) welcome["hostId"] = *room.hostId;
        if (isRejoin && peer.clientType != "chat") welcome["rejoined"] = true;
        if (!room.meta.is_null()) welcome["meta"] = room.meta;
        outbound.push_back({{conn}, serialize(welcome), false});

        if (!alreadyInSameRoom) {
            auto others = getRoomConnectionsLocked(room.id, peer.id);
            if (!others.empty()) {
                nlohmann::json peerInfo = {
                    {"id", peer.id},
                    {"nickname", peer.nickname},
                    {"clientType", peer.clientType},
                    {"isHost", isHost},
                    {"joinedOrder", peer.joinedOrder}
                };
                if (peer.sessionToken) peerInfo["sessionToken"] = *peer.sessionToken;

                nlohmann::json peerJoined = {
                    {"type", "peer_joined"},
                    {"clientId", peer.id},
                    {"senderId", peer.id},
                    {"sender", peer.nickname},
                    {"clientType", peer.clientType},
                    {"room", room.id},
                    {"peer", peerInfo},
                    {"peers", roomPeers},
                    {"users", roomUsers},
                    {"serverTimeMs", ms},
                    {"timestamp", ts},
                    {"content", peer.clientType == "chat"
                        ? ("💬 " + peer.nickname + " 님이 채팅방에 입장했습니다.")
                        : (isRejoin ? ("🔄 " + peer.nickname + " 님이 재접속했습니다.")
                                    : ("🎮 " + peer.nickname + " 님이 입장했습니다."))}
                };
                if (room.hostId) peerJoined["hostId"] = *room.hostId;
                if (isRejoin) peerJoined["rejoined"] = true;
                outbound.push_back({others, serialize(peerJoined), false});

                nlohmann::json userList = {
                    {"type", "user_list"},
                    {"room", room.id},
                    {"users", roomUsers},
                    {"peers", roomPeers},
                    {"serverTimeMs", ms},
                    {"timestamp", ts}
                };
                if (room.hostId) userList["hostId"] = *room.hostId;
                outbound.push_back({others, serialize(userList), false});
            }
        }

        queueRoomListBroadcastLocked(outbound, ms);
    }
dispatch:
    dispatchOutbound(outbound);
}

void RelayServerService::handleChangeRoom(
    const std::shared_ptr<IRelayConnection>& conn,
    const std::optional<std::string>& nextRoomId) {
    const std::string targetRoomId = sanitizeRoomId(nextRoomId);
    const int64_t ms = nowMs();
    const std::string ts = QaEventLogService::currentUtcIsoString();

    std::vector<OutboundBatch> outbound;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(conn->id());
        if (pit == peers_.end() || !pit->second.isJoined) return;
        PeerState& peer = pit->second;

        if (equalsIgnoreCase(peer.room, targetRoomId)) return;

        RoomState& targetRoom = getOrCreateRoomLocked(targetRoomId);
        const bool canRejoin = peer.sessionToken.has_value() &&
            targetRoom.lockedMemberTokens.count(*peer.sessionToken) > 0;

        if (peer.clientType == "game" && targetRoom.locked && !canRejoin) {
            nlohmann::json err = {
                {"type", "error"},
                {"code", "ROOM_ALREADY_STARTED"},
                {"room", targetRoom.id},
                {"serverTimeMs", ms},
                {"timestamp", ts},
                {"content", "🔒 " + targetRoom.label + "(#" + targetRoom.id + ") 방은 이미 게임이 시작되어 이동할 수 없습니다."}
            };
            outbound.push_back({{conn}, serialize(err), false});
            goto dispatch;
        }

        const bool isRejoin = peer.clientType == "game" && targetRoom.locked && canRejoin;
        leaveRoomLocked(peer, outbound, ms);

        RoomState& room = getOrCreateRoomLocked(targetRoomId);
        peer.room = room.id;
        peer.isJoined = true;
        peer.joinedOrder = joinSequence_.fetch_add(1) + 1;

        if (peer.clientType == "game" && !room.hostId.has_value()) {
            room.hostId = peer.id;
        }

        const auto roomPeers = buildRoomPeersLocked(room);
        const auto roomUsers = buildRoomUsersLocked(room);
        const auto roomSummaries = buildRoomSummariesLocked();
        const bool isHost = room.hostId.has_value() && *room.hostId == peer.id;

        nlohmann::json reply = {
            {"type", peer.clientType == "chat" ? "room_changed" : "relay_welcome"},
            {"clientId", peer.id},
            {"senderId", peer.id},
            {"sender", peer.nickname},
            {"clientType", peer.clientType},
            {"room", room.id},
            {"roomLabel", room.label},
            {"isHost", isHost},
            {"locked", room.locked},
            {"peers", roomPeers},
            {"users", roomUsers},
            {"rooms", roomSummaries},
            {"servers", roomSummaries},
            {"serverTimeMs", ms},
            {"timestamp", ts}
        };
        if (room.hostId) reply["hostId"] = *room.hostId;
        if (isRejoin) reply["rejoined"] = true;
        if (!room.meta.is_null()) reply["meta"] = room.meta;
        outbound.push_back({{conn}, serialize(reply), false});

        auto others = getRoomConnectionsLocked(room.id, peer.id);
        if (!others.empty()) {
            nlohmann::json peerInfo = {
                {"id", peer.id},
                {"nickname", peer.nickname},
                {"clientType", peer.clientType},
                {"isHost", isHost},
                {"joinedOrder", peer.joinedOrder}
            };
            if (peer.sessionToken) peerInfo["sessionToken"] = *peer.sessionToken;

            nlohmann::json peerJoined = {
                {"type", "peer_joined"},
                {"clientId", peer.id},
                {"senderId", peer.id},
                {"sender", peer.nickname},
                {"clientType", peer.clientType},
                {"room", room.id},
                {"peer", peerInfo},
                {"peers", roomPeers},
                {"users", roomUsers},
                {"serverTimeMs", ms},
                {"timestamp", ts},
                {"content", peer.clientType == "chat"
                    ? ("💬 " + peer.nickname + " 님이 채팅방에 입장했습니다.")
                    : (isRejoin ? ("🔄 " + peer.nickname + " 님이 재접속했습니다.")
                                : ("🎮 " + peer.nickname + " 님이 입장했습니다."))}
            };
            if (room.hostId) peerJoined["hostId"] = *room.hostId;
            if (isRejoin) peerJoined["rejoined"] = true;
            outbound.push_back({others, serialize(peerJoined), false});

            nlohmann::json userList = {
                {"type", "user_list"},
                {"room", room.id},
                {"users", roomUsers},
                {"peers", roomPeers},
                {"serverTimeMs", ms},
                {"timestamp", ts}
            };
            if (room.hostId) userList["hostId"] = *room.hostId;
            outbound.push_back({others, serialize(userList), false});
        }

        queueRoomListBroadcastLocked(outbound, ms);
    }
dispatch:
    dispatchOutbound(outbound);
}

void RelayServerService::handleRelayRawSlice(
    const std::string& senderId,
    const std::string& targetSpec,
    bool dropIfBusy,
    bool includeChat,
    std::string_view rawPayloadJson) {
    if (rawPayloadJson.empty()) return;

    std::vector<std::shared_ptr<IRelayConnection>> targets;
    std::string sId;
    std::string sNick;
    std::string sClientType;
    std::string roomId;
    std::optional<std::string> hostId;

    // Hold mutex_ ONLY for minimal metadata lookup & target vector copy (<1 microsecond)
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(senderId);
        if (pit == peers_.end() || !pit->second.isJoined) return;
        const PeerState& sender = pit->second;

        auto rit = rooms_.find(sender.room);
        if (rit == rooms_.end()) return;
        const RoomState& room = rit->second;

        targets = resolveRelayTargetsLocked(room, sender, targetSpec, includeChat);
        if (targets.empty()) return;

        sId = sender.id;
        sNick = sender.nickname;
        sClientType = sender.clientType;
        roomId = room.id;
        hostId = room.hostId;
    }

    // Build outbound UTF-8 JSON frame completely outside mutex_ with 1 single allocation + memcpy
    const int64_t ms = nowMs();
    const std::string ts = QaEventLogService::currentUtcIsoString();

    auto out = std::make_shared<std::string>();
    out->reserve(rawPayloadJson.size() + 240);
    out->append("{\"type\":\"relay\",\"senderId\":");
    appendJsonEscaped(*out, sId);
    out->append(",\"sender\":");
    appendJsonEscaped(*out, sNick);
    out->append(",\"clientType\":");
    appendJsonEscaped(*out, sClientType);
    out->append(",\"room\":");
    appendJsonEscaped(*out, roomId);
    if (hostId) {
        out->append(",\"hostId\":");
        appendJsonEscaped(*out, *hostId);
    }
    out->append(",\"serverTimeMs\":");
    out->append(std::to_string(ms));
    out->append(",\"timestamp\":");
    appendJsonEscaped(*out, ts);
    out->append(",\"payload\":");
    out->append(rawPayloadJson.data(), rawPayloadJson.size());
    out->push_back('}');

    const std::string coalesceKey = dropIfBusy ? ("relay:" + sId) : std::string{};
    for (const auto& t : targets) {
        t->send(out, dropIfBusy, coalesceKey);
    }
}

void RelayServerService::handleRelay(const std::string& senderId, const nlohmann::json& envelope) {
    if (!envelope.contains("payload") || envelope["payload"].is_null()) return;

    const bool dropIfBusy = envelope.contains("dropIfBusy") && envelope["dropIfBusy"].is_boolean()
        ? envelope["dropIfBusy"].get<bool>() : false;
    const bool includeChat = envelope.contains("includeChat") && envelope["includeChat"].is_boolean()
        ? envelope["includeChat"].get<bool>() : false;
    auto targetOpt = getOptString(envelope, "target");
    const std::string targetSpec = (targetOpt && !trim(*targetOpt).empty()) ? trim(*targetOpt) : "others";

    const std::string rawPayload = envelope["payload"].dump();
    handleRelayRawSlice(senderId, targetSpec, dropIfBusy, includeChat, rawPayload);
}

void RelayServerService::handleRawEcho(const std::string& senderId, const nlohmann::json& rawElement) {
    std::vector<std::shared_ptr<IRelayConnection>> targets;
    std::string sId;
    std::string sNick;
    std::string sClientType;
    std::string roomId;
    std::optional<std::string> hostId;

    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(senderId);
        if (pit == peers_.end() || !pit->second.isJoined) return;
        const PeerState& sender = pit->second;

        auto rit = rooms_.find(sender.room);
        if (rit == rooms_.end()) return;
        const RoomState& room = rit->second;

        targets = getRoomConnectionsLocked(room.id, sender.id, true);
        if (targets.empty()) return;

        sId = sender.id;
        sNick = sender.nickname;
        sClientType = sender.clientType;
        roomId = room.id;
        hostId = room.hostId;
    }

    nlohmann::json msg = {
        {"type", "relay"},
        {"senderId", sId},
        {"sender", sNick},
        {"clientType", sClientType},
        {"room", roomId},
        {"payload", rawElement},
        {"serverTimeMs", nowMs()},
        {"timestamp", QaEventLogService::currentUtcIsoString()}
    };
    if (hostId) msg["hostId"] = *hostId;
    auto payloadBytes = serialize(msg);

    const std::string coalesceKey = "echo:" + sId;
    for (const auto& t : targets) {
        t->send(payloadBytes, true, coalesceKey);
    }
}

void RelayServerService::handleRoomMeta(const std::string& senderId, const nlohmann::json& envelope) {
    const int64_t ms = nowMs();
    std::vector<OutboundBatch> outbound;

    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(senderId);
        if (pit == peers_.end() || !pit->second.isJoined) return;
        const PeerState& sender = pit->second;

        auto rit = rooms_.find(sender.room);
        if (rit == rooms_.end()) return;
        RoomState& room = rit->second;

        if (!room.hostId || *room.hostId != sender.id) return;

        bool changed = false;
        if (envelope.contains("locked") && envelope["locked"].is_boolean()) {
            bool newLocked = envelope["locked"].get<bool>();
            if (room.locked != newLocked) {
                bool wasLocked = room.locked;
                room.locked = newLocked;
                if (!wasLocked && room.locked) {
                    room.lockedMemberTokens.clear();
                    for (const auto& [_, p] : peers_) {
                        if (p.isJoined && p.clientType == "game" &&
                            equalsIgnoreCase(p.room, room.id) &&
                            p.sessionToken.has_value()) {
                            room.lockedMemberTokens.insert(*p.sessionToken);
                        }
                    }
                } else if (wasLocked && !room.locked) {
                    room.lockedMemberTokens.clear();
                }
                changed = true;
            }
        }

        if (envelope.contains("meta")) {
            room.meta = envelope["meta"].is_null() ? nlohmann::json(nullptr) : envelope["meta"];
            changed = true;
        }

        if (changed) {
            queueRoomListBroadcastLocked(outbound, ms);
        }
    }

    dispatchOutbound(outbound);
}

void RelayServerService::handleChat(const std::string& senderId, const std::optional<std::string>& content) {
    if (!content) return;
    std::string text = trim(*content);
    if (text.empty()) return;
    if (text.size() > 900) text.resize(900);

    const int64_t ms = nowMs();
    std::vector<std::shared_ptr<IRelayConnection>> targets;
    std::shared_ptr<const std::string> payloadBytes;

    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(senderId);
        if (pit == peers_.end() || !pit->second.isJoined) return;
        const PeerState& sender = pit->second;

        targets = getRoomConnectionsLocked(sender.room);
        nlohmann::json msg = {
            {"type", "chat"},
            {"senderId", sender.id},
            {"sender", sender.nickname},
            {"clientType", sender.clientType},
            {"room", sender.room},
            {"content", text},
            {"serverTimeMs", ms},
            {"timestamp", QaEventLogService::currentUtcIsoString()}
        };
        payloadBytes = serialize(msg);
    }

    for (const auto& t : targets) {
        t->send(payloadBytes, false);
    }
}

void RelayServerService::sendPong(const std::shared_ptr<IRelayConnection>& conn, const std::optional<int64_t>& clientTimeMs) {
    nlohmann::json msg = {
        {"type", "pong"},
        {"serverTimeMs", nowMs()},
        {"timestamp", QaEventLogService::currentUtcIsoString()}
    };
    if (clientTimeMs) msg["clientTimeMs"] = *clientTimeMs;
    conn->send(serialize(msg), false);
}

void RelayServerService::handleQaLog(const std::string& senderId, const nlohmann::json& envelope) {
    std::optional<std::string> roomId;
    std::optional<std::string> nickname;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        auto pit = peers_.find(senderId);
        if (pit != peers_.end()) {
            if (pit->second.isJoined) roomId = pit->second.room;
            nickname = pit->second.nickname;
        }
    }

    auto evOpt = getOptString(envelope, "event");
    if (!evOpt || trim(*evOpt).empty()) evOpt = getOptString(envelope, "content");
    std::string eventName = (evOpt && !trim(*evOpt).empty()) ? *evOpt : "client_event";
    if (!roomId) roomId = getOptString(envelope, "room");

    nlohmann::json data = nullptr;
    if (envelope.contains("data") && !envelope["data"].is_null()) {
        data = envelope["data"];
    } else if (envelope.contains("payload") && !envelope["payload"].is_null()) {
        data = envelope["payload"];
    }

    qaLog_.record("ws", eventName, roomId, senderId, nickname, data);
}

void RelayServerService::leaveRoomLocked(
    PeerState& peer,
    std::vector<OutboundBatch>& outbound,
    int64_t ms) {
    const std::string oldRoomId = peer.room;
    peer.isJoined = false;
    peer.room.clear();

    if (oldRoomId.empty()) return;
    auto rit = rooms_.find(oldRoomId);
    if (rit == rooms_.end()) return;
    RoomState& room = rit->second;

    const bool wasHost = room.hostId.has_value() && *room.hostId == peer.id;
    std::optional<std::string> newHostId = room.hostId;

    if (wasHost) {
        const PeerState* nextHost = nullptr;
        for (const auto& [_, p] : peers_) {
            if (p.isJoined && p.clientType == "game" && equalsIgnoreCase(p.room, room.id)) {
                if (!nextHost || p.joinedOrder < nextHost->joinedOrder) {
                    nextHost = &p;
                }
            }
        }
        room.hostId = nextHost ? std::optional<std::string>(nextHost->id) : std::nullopt;
        newHostId = room.hostId;
    }

    auto remainingAll = getRoomConnectionsLocked(room.id);
    int remainingGameCount = 0;
    for (const auto& [_, p] : peers_) {
        if (p.isJoined && p.clientType == "game" && equalsIgnoreCase(p.room, room.id)) {
            ++remainingGameCount;
        }
    }

    if (remainingGameCount == 0) {
        if (peer.clientType == "game") {
            nlohmann::json summary = {
                {"wasHost", wasHost},
                {"wasLocked", room.locked},
                {"roomMeta", room.meta}
            };
            qaLog_.record("server", "last_peer_disconnected", room.id, peer.id, peer.nickname, summary);
        }
        room.hostId.reset();
        room.locked = false;
        room.lockedMemberTokens.clear();
        room.meta = nullptr;
        newHostId.reset();
    }

    if (remainingAll.empty() && !room.isDefault) {
        rooms_.erase(rit);
        return;
    }

    if (!remainingAll.empty()) {
        const auto roomPeers = buildRoomPeersLocked(room);
        const auto roomUsers = buildRoomUsersLocked(room);
        const std::string ts = QaEventLogService::currentUtcIsoString();

        nlohmann::json leftMsg = {
            {"type", "peer_left"},
            {"clientId", peer.id},
            {"senderId", peer.id},
            {"sender", peer.nickname},
            {"clientType", peer.clientType},
            {"room", room.id},
            {"peers", roomPeers},
            {"users", roomUsers},
            {"serverTimeMs", ms},
            {"timestamp", ts},
            {"content", peer.clientType == "chat"
                ? ("💬 " + peer.nickname + " 님이 채팅방을 나갔습니다.")
                : ("👋 " + peer.nickname + " 님이 퇴장했습니다.")}
        };
        if (room.hostId) leftMsg["hostId"] = *room.hostId;
        outbound.push_back({remainingAll, serialize(leftMsg), false});

        if (wasHost && newHostId.has_value()) {
            nlohmann::json hostChanged = {
                {"type", "host_changed"},
                {"room", room.id},
                {"hostId", *newHostId},
                {"previousHostId", peer.id},
                {"peers", roomPeers},
                {"users", roomUsers},
                {"serverTimeMs", ms},
                {"timestamp", ts}
            };
            outbound.push_back({remainingAll, serialize(hostChanged), false});
        }

        nlohmann::json userList = {
            {"type", "user_list"},
            {"room", room.id},
            {"users", roomUsers},
            {"peers", roomPeers},
            {"serverTimeMs", ms},
            {"timestamp", ts}
        };
        if (room.hostId) userList["hostId"] = *room.hostId;
        outbound.push_back({remainingAll, serialize(userList), false});
    }
}

std::vector<std::shared_ptr<IRelayConnection>> RelayServerService::resolveRelayTargetsLocked(
    const RoomState& room,
    const PeerState& sender,
    const std::string& targetSpec,
    bool includeChat) const {
    if (equalsIgnoreCase(targetSpec, "all")) {
        return getRoomConnectionsLocked(room.id, std::nullopt, !includeChat);
    }
    if (equalsIgnoreCase(targetSpec, "others")) {
        return getRoomConnectionsLocked(room.id, sender.id, !includeChat);
    }
    if (equalsIgnoreCase(targetSpec, "host")) {
        if (room.hostId) {
            auto it = peers_.find(*room.hostId);
            if (it != peers_.end() && it->second.isJoined) {
                return {it->second.connection};
            }
        }
        return {};
    }

    auto it = peers_.find(targetSpec);
    if (it != peers_.end() && it->second.isJoined && equalsIgnoreCase(it->second.room, room.id)) {
        return {it->second.connection};
    }
    return {};
}

RelayServerService::RoomState& RelayServerService::getOrCreateRoomLocked(const std::string& roomId) {
    auto it = rooms_.find(roomId);
    if (it != rooms_.end()) return it->second;
    RoomState created;
    created.id = roomId;
    created.label = "#" + roomId + " 무대";
    created.isDefault = false;
    return rooms_.emplace(roomId, std::move(created)).first->second;
}

std::vector<std::shared_ptr<IRelayConnection>> RelayServerService::getRoomConnectionsLocked(
    const std::string& roomId,
    const std::optional<std::string>& excludeId,
    bool gameOnly) const {
    std::vector<std::shared_ptr<IRelayConnection>> list;
    for (const auto& [_, p] : peers_) {
        if (!p.isJoined) continue;
        if (!equalsIgnoreCase(p.room, roomId)) continue;
        if (gameOnly && p.clientType != "game") continue;
        if (excludeId && p.id == *excludeId) continue;
        list.push_back(p.connection);
    }
    return list;
}

nlohmann::json RelayServerService::buildRoomPeersLocked(const RoomState& room) const {
    std::vector<const PeerState*> sorted;
    for (const auto& [_, p] : peers_) {
        if (p.isJoined && equalsIgnoreCase(p.room, room.id)) {
            sorted.push_back(&p);
        }
    }
    std::sort(sorted.begin(), sorted.end(), [](const PeerState* a, const PeerState* b) {
        return a->joinedOrder < b->joinedOrder;
    });

    nlohmann::json arr = nlohmann::json::array();
    for (const PeerState* p : sorted) {
        nlohmann::json item = {
            {"id", p->id},
            {"nickname", p->nickname},
            {"clientType", p->clientType},
            {"isHost", room.hostId.has_value() && *room.hostId == p->id},
            {"joinedOrder", p->joinedOrder}
        };
        if (p->sessionToken) item["sessionToken"] = *p->sessionToken;
        arr.push_back(std::move(item));
    }
    return arr;
}

nlohmann::json RelayServerService::buildRoomUsersLocked(const RoomState& room) const {
    std::vector<const PeerState*> sorted;
    for (const auto& [_, p] : peers_) {
        if (p.isJoined && equalsIgnoreCase(p.room, room.id)) {
            sorted.push_back(&p);
        }
    }
    std::sort(sorted.begin(), sorted.end(), [](const PeerState* a, const PeerState* b) {
        return a->joinedOrder < b->joinedOrder;
    });

    nlohmann::json arr = nlohmann::json::array();
    for (const PeerState* p : sorted) {
        arr.push_back({
            {"id", p->id},
            {"nickname", p->nickname},
            {"clientType", p->clientType},
            {"isHost", room.hostId.has_value() && *room.hostId == p->id}
        });
    }
    return arr;
}

nlohmann::json RelayServerService::buildRoomSummaryLocked(const RoomState& room) const {
    int gameCount = 0;
    int chatCount = 0;
    for (const auto& [_, p] : peers_) {
        if (!p.isJoined || !equalsIgnoreCase(p.room, room.id)) continue;
        if (p.clientType == "game") ++gameCount;
        else ++chatCount;
    }

    return {
        {"id", room.id},
        {"name", room.id},
        {"label", room.label},
        {"isDefault", room.isDefault},
        {"locked", room.locked},
        {"joinable", !room.locked},
        {"hostId", room.hostId ? nlohmann::json(*room.hostId) : nlohmann::json(nullptr)},
        {"gamePlayers", gameCount},
        {"chatUsers", chatCount},
        {"userCount", gameCount + chatCount},
        {"meta", room.meta}
    };
}

nlohmann::json RelayServerService::buildRoomSummariesLocked() const {
    std::vector<const RoomState*> sorted;
    sorted.reserve(rooms_.size());
    for (const auto& [_, r] : rooms_) {
        sorted.push_back(&r);
    }
    std::sort(sorted.begin(), sorted.end(), [](const RoomState* a, const RoomState* b) {
        if (a->isDefault != b->isDefault) return a->isDefault > b->isDefault;
        return toLowerAscii(a->id) < toLowerAscii(b->id);
    });

    nlohmann::json arr = nlohmann::json::array();
    for (const RoomState* r : sorted) {
        arr.push_back(buildRoomSummaryLocked(*r));
    }
    return arr;
}

void RelayServerService::queueRoomListBroadcastLocked(std::vector<OutboundBatch>& outbound, int64_t ms) const {
    std::vector<std::shared_ptr<IRelayConnection>> allJoined;
    for (const auto& [_, p] : peers_) {
        if (p.isJoined) allJoined.push_back(p.connection);
    }
    if (allJoined.empty()) return;

    auto summaries = buildRoomSummariesLocked();
    nlohmann::json msg = {
        {"type", "room_list"},
        {"rooms", summaries},
        {"servers", summaries},
        {"serverTimeMs", ms},
        {"timestamp", QaEventLogService::currentUtcIsoString()}
    };
    outbound.push_back({std::move(allJoined), serialize(msg), true, "room_list"});
}

void RelayServerService::dispatchOutbound(const std::vector<OutboundBatch>& outbound) {
    for (const auto& batch : outbound) {
        for (const auto& conn : batch.targets) {
            if (conn) conn->send(batch.payload, batch.dropIfBusy, batch.coalesceKey);
        }
    }
}

std::shared_ptr<const std::string> RelayServerService::serialize(const nlohmann::json& msg) {
    return std::make_shared<const std::string>(msg.dump());
}

bool RelayServerService::equalsIgnoreCase(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i) {
        if (std::tolower(static_cast<unsigned char>(a[i])) != std::tolower(static_cast<unsigned char>(b[i]))) {
            return false;
        }
    }
    return true;
}

std::string RelayServerService::toLowerAscii(const std::string& s) {
    std::string out = s;
    for (char& ch : out) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return out;
}

std::string RelayServerService::trim(const std::string& s) {
    size_t b = 0;
    while (b < s.size() && std::isspace(static_cast<unsigned char>(s[b]))) ++b;
    size_t e = s.size();
    while (e > b && std::isspace(static_cast<unsigned char>(s[e - 1]))) --e;
    return s.substr(b, e - b);
}

std::string RelayServerService::normalizeClientType(const std::optional<std::string>& raw) {
    if (raw && equalsIgnoreCase(trim(*raw), "chat")) return "chat";
    return "game";
}

std::string RelayServerService::sanitizeNickname(const std::optional<std::string>& raw, const std::string& fallbackId) {
    std::string nick = raw ? trim(*raw) : "";
    if (nick.empty()) {
        return "유저-" + fallbackId.substr(0, std::min<size_t>(4, fallbackId.size()));
    }
    // UTF-8 safe truncation at ~20 characters (max 60 bytes)
    size_t chars = 0;
    size_t i = 0;
    while (i < nick.size() && chars < 20) {
        unsigned char c = static_cast<unsigned char>(nick[i]);
        size_t step = (c < 0x80) ? 1 : (c < 0xE0) ? 2 : (c < 0xF0) ? 3 : 4;
        if (i + step > nick.size()) break;
        i += step;
        ++chars;
    }
    return nick.substr(0, i);
}

std::string RelayServerService::sanitizeRoomId(const std::optional<std::string>& raw) {
    std::string input = raw ? toLowerAscii(trim(*raw)) : "";
    std::string out;
    bool prevDash = false;
    for (size_t i = 0; i < input.size(); ) {
        unsigned char c = static_cast<unsigned char>(input[i]);
        if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
            out.push_back(static_cast<char>(c));
            prevDash = false;
            ++i;
        } else if (c >= 0x80) {
            // Preserve UTF-8 multibyte chars (e.g. Korean)
            size_t step = (c < 0xE0) ? 2 : (c < 0xF0) ? 3 : 4;
            if (i + step <= input.size()) {
                out.append(input, i, step);
                prevDash = false;
                i += step;
            } else {
                break;
            }
        } else {
            if (!out.empty() && !prevDash) {
                out.push_back('-');
                prevDash = true;
            }
            ++i;
        }
        if (out.size() >= 48) break;
    }
    while (!out.empty() && out.front() == '-') out.erase(out.begin());
    while (!out.empty() && out.back() == '-') out.pop_back();
    return out.empty() ? "server-1" : out;
}

std::optional<std::string> RelayServerService::sanitizeSessionToken(const std::optional<std::string>& raw) {
    if (!raw) return std::nullopt;
    std::string out;
    for (unsigned char c : trim(*raw)) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
            (c >= '0' && c <= '9') || c == '_' || c == '-') {
            out.push_back(static_cast<char>(c));
            if (out.size() >= 64) break;
        }
    }
    if (out.empty()) return std::nullopt;
    return out;
}

std::optional<std::string> RelayServerService::getOptString(const nlohmann::json& obj, const char* key) {
    if (!obj.contains(key) || !obj[key].is_string()) return std::nullopt;
    return obj[key].get<std::string>();
}

} // namespace jelly
