#include "HttpWsServer.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <deque>
#include <fstream>
#include <iostream>
#include <sstream>
#include <unordered_map>

#include <boost/asio/dispatch.hpp>
#include <boost/asio/post.hpp>
#include <boost/asio/strand.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/version.hpp>
#include <boost/beast/websocket.hpp>

namespace beast = boost::beast;
namespace http = beast::http;
namespace websocket = beast::websocket;
namespace net = boost::asio;
using tcp = net::ip::tcp;

namespace jelly {

namespace {

std::string toLowerAscii(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

std::string mimeTypeForPath(const std::filesystem::path& path) {
    const std::string ext = toLowerAscii(path.extension().string());
    if (ext == ".html" || ext == ".htm") return "text/html; charset=utf-8";
    if (ext == ".js" || ext == ".mjs") return "application/javascript; charset=utf-8";
    if (ext == ".css") return "text/css; charset=utf-8";
    if (ext == ".json") return "application/json; charset=utf-8";
    if (ext == ".webmanifest") return "application/manifest+json";
    if (ext == ".png") return "image/png";
    if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
    if (ext == ".gif") return "image/gif";
    if (ext == ".webp") return "image/webp";
    if (ext == ".svg") return "image/svg+xml";
    if (ext == ".ico") return "image/x-icon";
    if (ext == ".mp3") return "audio/mpeg";
    if (ext == ".wav") return "audio/wav";
    if (ext == ".m4a") return "audio/mp4";
    if (ext == ".ogg") return "audio/ogg";
    if (ext == ".otf") return "font/otf";
    if (ext == ".ttf") return "font/ttf";
    if (ext == ".woff") return "font/woff";
    if (ext == ".woff2") return "font/woff2";
    if (ext == ".wasm") return "application/wasm";
    if (ext == ".jgmpak" || ext == ".rgba16fz" || ext == ".jgm" || ext == ".fbx") {
        return "application/octet-stream";
    }
    return "application/octet-stream";
}

bool isNoCacheEntryAsset(const std::string& reqPath) {
    const std::string p = toLowerAscii(reqPath);
    return p == "/" ||
           p == "/index.html" ||
           p == "/mp/jelly-mp-bridge.css" ||
           p == "/mp/jelly-mp-bridge.js" ||
           p == "/mp/jelly-host-engine.js";
}

std::string urlDecode(std::string_view in) {
    std::string out;
    out.reserve(in.size());
    for (size_t i = 0; i < in.size(); ++i) {
        if (in[i] == '%' && i + 2 < in.size()) {
            auto hexVal = [](char c) -> int {
                if (c >= '0' && c <= '9') return c - '0';
                if (c >= 'a' && c <= 'f') return c - 'a' + 10;
                if (c >= 'A' && c <= 'F') return c - 'A' + 10;
                return -1;
            };
            int hi = hexVal(in[i + 1]);
            int lo = hexVal(in[i + 2]);
            if (hi >= 0 && lo >= 0) {
                out.push_back(static_cast<char>((hi << 4) | lo));
                i += 2;
                continue;
            }
        } else if (in[i] == '+') {
            out.push_back(' ');
            continue;
        }
        out.push_back(in[i]);
    }
    return out;
}

std::unordered_map<std::string, std::string> parseQueryString(std::string_view qs) {
    std::unordered_map<std::string, std::string> params;
    size_t pos = 0;
    while (pos < qs.size()) {
        size_t amp = qs.find('&', pos);
        if (amp == std::string_view::npos) amp = qs.size();
        auto pair = qs.substr(pos, amp - pos);
        if (!pair.empty()) {
            size_t eq = pair.find('=');
            if (eq == std::string_view::npos) {
                params[urlDecode(pair)] = "";
            } else {
                params[urlDecode(pair.substr(0, eq))] = urlDecode(pair.substr(eq + 1));
            }
        }
        pos = amp + 1;
    }
    return params;
}

std::optional<std::filesystem::path> resolveSafeFile(
    const std::filesystem::path& root,
    const std::string& decodedReqPath) {
    if (decodedReqPath.empty() || decodedReqPath[0] != '/') return std::nullopt;
    if (decodedReqPath.find("..") != std::string::npos || decodedReqPath.find('\\') != std::string::npos) {
        return std::nullopt;
    }

    std::string rel = decodedReqPath.substr(1);
    if (rel.empty()) rel = "index.html";

    std::error_code ec;
    auto u8Rel = std::u8string(rel.begin(), rel.end());
    auto full = (root / std::filesystem::path(u8Rel)).lexically_normal();
    if (std::filesystem::exists(full, ec) && std::filesystem::is_regular_file(full, ec)) {
        return full;
    }
    return std::nullopt;
}

std::string pathToUtf8(const std::filesystem::path& p) {
    auto u8 = p.u8string();
    return std::string(reinterpret_cast<const char*>(u8.data()), u8.size());
}

struct FileCacheMeta {
    std::string etag;
    std::string lastModified;
};

FileCacheMeta buildFileCacheMeta(const std::filesystem::path& filePath, uint64_t fileSize) {
    FileCacheMeta meta;
    std::error_code ec;
    auto ftime = std::filesystem::last_write_time(filePath, ec);
    auto sysTime = ec
        ? std::chrono::system_clock::now()
        : std::chrono::clock_cast<std::chrono::system_clock>(ftime);
    const auto sec = std::chrono::duration_cast<std::chrono::seconds>(sysTime.time_since_epoch()).count();

    char etagBuf[64];
    std::snprintf(
        etagBuf,
        sizeof(etagBuf),
        "\"%llx-%llx\"",
        static_cast<unsigned long long>(sec),
        static_cast<unsigned long long>(fileSize));
    meta.etag = etagBuf;

    std::time_t tt = static_cast<std::time_t>(sec);
    std::tm gmt{};
#ifdef _WIN32
    gmtime_s(&gmt, &tt);
#else
    gmtime_r(&tt, &gmt);
#endif
    static constexpr const char* kDays[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"};
    static constexpr const char* kMonths[] = {
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    };
    char dateBuf[64];
    std::snprintf(
        dateBuf,
        sizeof(dateBuf),
        "%s, %02d %s %04d %02d:%02d:%02d GMT",
        kDays[(gmt.tm_wday >= 0 && gmt.tm_wday < 7) ? gmt.tm_wday : 0],
        gmt.tm_mday,
        kMonths[(gmt.tm_mon >= 0 && gmt.tm_mon < 12) ? gmt.tm_mon : 0],
        gmt.tm_year + 1900,
        gmt.tm_hour,
        gmt.tm_min,
        gmt.tm_sec);
    meta.lastModified = dateBuf;
    return meta;
}

bool parseSingleByteRange(std::string_view rangeHeader, uint64_t fileSize, uint64_t& outStart, uint64_t& outEnd) {
    if (fileSize == 0 || rangeHeader.size() < 7) return false;
    if (rangeHeader.substr(0, 6) != "bytes=") return false;
    auto spec = rangeHeader.substr(6);
    if (spec.find(',') != std::string_view::npos) return false; // skip multipart ranges
    auto dash = spec.find('-');
    if (dash == std::string_view::npos) return false;

    auto startPart = spec.substr(0, dash);
    auto endPart = spec.substr(dash + 1);
    try {
        if (startPart.empty()) {
            if (endPart.empty()) return false;
            uint64_t suffixLen = std::stoull(std::string(endPart));
            if (suffixLen == 0) return false;
            outStart = (suffixLen >= fileSize) ? 0 : (fileSize - suffixLen);
            outEnd = fileSize - 1;
        } else {
            outStart = std::stoull(std::string(startPart));
            if (outStart >= fileSize) return false;
            if (endPart.empty()) {
                outEnd = fileSize - 1;
            } else {
                outEnd = std::min<uint64_t>(fileSize - 1, std::stoull(std::string(endPart)));
            }
        }
        return outStart <= outEnd;
    } catch (...) {
        return false;
    }
}

void applyCorsHeaders(http::response<http::string_body>& res) {
    res.set(http::field::access_control_allow_origin, "*");
    res.set(http::field::access_control_allow_headers, "*");
    res.set(http::field::access_control_allow_methods, "GET, POST, OPTIONS");
}

void applyCorsHeaders(http::response<http::file_body>& res) {
    res.set(http::field::access_control_allow_origin, "*");
    res.set(http::field::access_control_allow_headers, "*");
    res.set(http::field::access_control_allow_methods, "GET, POST, OPTIONS");
}

// ============================================================================
// WebSocketSession: Boost.Beast WebSocket with per-socket strand + send queue
// ============================================================================
class WebSocketSession
    : public IRelayConnection,
      public std::enable_shared_from_this<WebSocketSession> {
public:
    WebSocketSession(
        tcp::socket&& socket,
        RelayServerService& relayService,
        std::string defaultClientType)
        : ws_(std::move(socket)),
          relayService_(relayService),
          id_(RelayServerService::generateId(8)),
          defaultClientType_(std::move(defaultClientType)) {}

    const std::string& id() const override { return id_; }

    void run(http::request<http::string_body> req) {
        net::dispatch(
            ws_.get_executor(),
            beast::bind_front_handler(&WebSocketSession::onRun, shared_from_this(), std::move(req)));
    }

    void send(
        std::shared_ptr<const std::string> utf8Payload,
        bool dropIfBusy,
        std::string coalesceKey = {}) override {
        if (!utf8Payload) return;
        net::post(
            ws_.get_executor(),
            [self = shared_from_this(),
             payload = std::move(utf8Payload),
             dropIfBusy,
             key = std::move(coalesceKey)]() mutable {
                if (self->closed_) return;

                constexpr std::size_t kCoalesceThreshold = 4;
                constexpr std::size_t kMaxDroppableQueue = 48;
                constexpr std::size_t kMaxDroppableBytes = 512 * 1024;
                constexpr std::size_t kHardQueueCap = 512;

                // Never touch sendQueue_[0], which is currently in-flight inside async_write.
                // When multiple frames queue up behind the in-flight write, coalesce older
                // unsent droppable frames from the SAME sender/topic in-place so no player
                // starves another player's updates.
                if (dropIfBusy && self->sendQueue_.size() >= kCoalesceThreshold && !key.empty()) {
                    for (std::size_t i = 1; i < self->sendQueue_.size(); ++i) {
                        auto& existing = self->sendQueue_[i];
                        if (existing.droppable && existing.coalesceKey == key) {
                            self->queuedBytes_ -= existing.payload->size();
                            self->queuedBytes_ += payload->size();
                            existing.payload = std::move(payload);
                            return;
                        }
                    }
                }

                if (dropIfBusy &&
                    (self->sendQueue_.size() >= kMaxDroppableQueue ||
                     self->queuedBytes_ >= kMaxDroppableBytes)) {
                    return; // Genuine slow-client backpressure
                }

                if (self->sendQueue_.size() >= kHardQueueCap) {
                    return; // Hard safety cap
                }

                const bool writing = !self->sendQueue_.empty();
                self->queuedBytes_ += payload->size();
                self->sendQueue_.push_back(QueuedFrame{
                    std::move(payload),
                    dropIfBusy,
                    std::move(key)
                });
                if (!writing) {
                    self->doWrite();
                }
            });
    }

private:
    struct QueuedFrame {
        std::shared_ptr<const std::string> payload;
        bool droppable = false;
        std::string coalesceKey;
    };

    void onRun(http::request<http::string_body> req) {
        beast::error_code ec;
        beast::get_lowest_layer(ws_).socket().set_option(tcp::no_delay(true), ec);

        ws_.set_option(websocket::stream_base::timeout::suggested(beast::role_type::server));
        ws_.read_message_max(131072);
        // Send complete WebSocket frames in a single scatter-gather WSASend instead of
        // splitting >4KB snapshots into multiple 4KB async_write fragments (avoids Nagle/ACK stalls).
        ws_.auto_fragment(false);
        ws_.write_buffer_bytes(65536);
        ws_.set_option(websocket::stream_base::decorator([](websocket::response_type& res) {
            res.set(http::field::server, "JellyPang-BoostAsio/1.1");
        }));

        ws_.async_accept(
            req,
            beast::bind_front_handler(&WebSocketSession::onAccept, shared_from_this()));
    }

    void onAccept(beast::error_code ec) {
        if (ec) return;
        relayService_.addConnection(shared_from_this(), defaultClientType_);
        doRead();
    }

    void doRead() {
        ws_.async_read(
            readBuffer_,
            beast::bind_front_handler(&WebSocketSession::onRead, shared_from_this()));
    }

    void onRead(beast::error_code ec, std::size_t /*bytesTransferred*/) {
        if (ec) {
            cleanup();
            return;
        }

        if (ws_.got_text()) {
            std::string raw = beast::buffers_to_string(readBuffer_.data());
            readBuffer_.consume(readBuffer_.size());
            relayService_.handleMessage(shared_from_this(), raw);
        } else {
            readBuffer_.consume(readBuffer_.size());
        }

        doRead();
    }

    void doWrite() {
        if (closed_ || sendQueue_.empty()) return;
        ws_.text(true);
        ws_.async_write(
            net::buffer(*sendQueue_.front().payload),
            beast::bind_front_handler(&WebSocketSession::onWrite, shared_from_this()));
    }

    void onWrite(beast::error_code ec, std::size_t /*bytesTransferred*/) {
        if (ec) {
            cleanup();
            return;
        }
        if (!sendQueue_.empty()) {
            queuedBytes_ -= sendQueue_.front().payload->size();
            sendQueue_.pop_front();
        }
        if (!sendQueue_.empty()) {
            doWrite();
        }
    }

    void cleanup() {
        closed_ = true;
        sendQueue_.clear();
        queuedBytes_ = 0;
        bool expected = false;
        if (removed_.compare_exchange_strong(expected, true)) {
            relayService_.removeConnection(id_);
        }
    }

    websocket::stream<beast::tcp_stream> ws_;
    beast::flat_buffer readBuffer_;
    std::deque<QueuedFrame> sendQueue_;
    std::size_t queuedBytes_ = 0;
    RelayServerService& relayService_;
    std::string id_;
    std::string defaultClientType_;
    bool closed_ = false;
    std::atomic<bool> removed_{false};
};

// ============================================================================
// HttpSession: Boost.Beast HTTP/1.1 router + static file server + WS upgrader
// ============================================================================
class HttpSession : public std::enable_shared_from_this<HttpSession> {
public:
    HttpSession(tcp::socket&& socket, std::shared_ptr<HttpWsServer> server)
        : stream_(std::move(socket)), server_(std::move(server)) {}

    void run() {
        net::dispatch(
            stream_.get_executor(),
            beast::bind_front_handler(&HttpSession::doRead, shared_from_this()));
    }

private:
    void doRead() {
        req_ = {};
        stream_.expires_after(std::chrono::seconds(30));
        http::async_read(
            stream_,
            buffer_,
            req_,
            beast::bind_front_handler(&HttpSession::onRead, shared_from_this()));
    }

    void onRead(beast::error_code ec, std::size_t /*bytesTransferred*/) {
        if (ec == http::error::end_of_stream) {
            doClose();
            return;
        }
        if (ec) return;

        // Parse target path + query string
        std::string_view targetView = req_.target();
        std::string_view pathView = targetView;
        std::string_view queryView;
        if (auto qpos = targetView.find('?'); qpos != std::string_view::npos) {
            pathView = targetView.substr(0, qpos);
            queryView = targetView.substr(qpos + 1);
        }
        const std::string path = urlDecode(pathView);
        const std::string pathLower = toLowerAscii(path);

        // WebSocket upgrade check
        if (websocket::is_upgrade(req_)) {
            if (pathLower == "/ws/relay" || pathLower == "/ws/jelly") {
                std::make_shared<WebSocketSession>(
                    stream_.release_socket(),
                    server_->relayService(),
                    "game")
                    ->run(std::move(req_));
                return;
            }
            // [CHAT DISABLED] /ws endpoint disabled to match C# Program.cs
            sendJson(http::status::not_found, {{"error", "WebSocket endpoint not found"}});
            return;
        }

        // CORS preflight
        if (req_.method() == http::verb::options) {
            http::response<http::string_body> res{http::status::no_content, req_.version()};
            res.keep_alive(req_.keep_alive());
            applyCorsHeaders(res);
            res.prepare_payload();
            sendStringResponse(std::move(res));
            return;
        }

        // REST API routes
        if (req_.method() == http::verb::get && pathLower == "/api/time") {
            sendJson(http::status::ok, {
                {"serverTimeMs", RelayServerService::nowMs()},
                {"iso", QaEventLogService::currentUtcIsoString()}
            });
            return;
        }

        if (req_.method() == http::verb::get && pathLower == "/api/rooms") {
            auto& rs = server_->relayService();
            sendJson(http::status::ok, {
                {"serverTimeMs", RelayServerService::nowMs()},
                {"totalConnections", rs.connectedCount()},
                {"gamePlayers", rs.gameClientCount()},
                {"chatUsers", rs.chatClientCount()},
                {"rooms", rs.getRooms()}
            });
            return;
        }

        if (req_.method() == http::verb::post && pathLower == "/api/rooms") {
            std::optional<std::string> roomId;
            std::optional<std::string> label;
            if (!req_.body().empty()) {
                try {
                    auto j = nlohmann::json::parse(req_.body());
                    if (j.is_object()) {
                        if (j.contains("roomId") && j["roomId"].is_string()) roomId = j["roomId"].get<std::string>();
                        if (j.contains("label") && j["label"].is_string()) label = j["label"].get<std::string>();
                    }
                } catch (...) {}
            }
            auto created = server_->relayService().createOrGetRoom(roomId, label);
            sendJson(http::status::ok, {
                {"serverTimeMs", RelayServerService::nowMs()},
                {"room", created}
            });
            return;
        }

        if (req_.method() == http::verb::get && pathLower == "/api/servers") {
            auto& rs = server_->relayService();
            sendJson(http::status::ok, {
                {"serverTimeMs", RelayServerService::nowMs()},
                {"totalConnections", rs.connectedCount()},
                {"gamePlayers", rs.gameClientCount()},
                {"chatUsers", rs.chatClientCount()},
                {"servers", rs.getRooms()}
            });
            return;
        }

        if (req_.method() == http::verb::get && pathLower == "/api/jelly/rooms") {
            auto& rs = server_->relayService();
            sendJson(http::status::ok, {
                {"serverTimeMs", RelayServerService::nowMs()},
                {"players", rs.gameClientCount()},
                {"totalConnections", rs.connectedCount()},
                {"rooms", rs.getRooms()}
            });
            return;
        }

        if (req_.method() == http::verb::post && pathLower == "/api/qa-log") {
            auto& qa = server_->qaLog();
            if (!qa.enabled()) {
                sendJson(http::status::ok, {{"logged", false}});
                return;
            }
            if (req_.body().empty() || req_.body().size() > 32768) {
                sendJson(http::status::bad_request, {{"error", "Invalid QA log payload"}});
                return;
            }
            try {
                auto root = nlohmann::json::parse(req_.body());
                if (!root.is_object()) {
                    sendJson(http::status::bad_request, {{"error", "JSON object required"}});
                    return;
                }
                std::string eventName = (root.contains("event") && root["event"].is_string())
                    ? root["event"].get<std::string>() : "http_event";
                std::optional<std::string> room, senderId, sender;
                if (root.contains("room") && root["room"].is_string()) room = root["room"].get<std::string>();
                if (root.contains("senderId") && root["senderId"].is_string()) senderId = root["senderId"].get<std::string>();
                if (root.contains("sender") && root["sender"].is_string()) sender = root["sender"].get<std::string>();
                nlohmann::json data = root.contains("data") ? root["data"] : root;
                qa.record("http", eventName, room, senderId, sender, data);
                sendJson(http::status::ok, {{"logged", true}});
            } catch (...) {
                sendJson(http::status::bad_request, {{"error", "Invalid JSON"}});
            }
            return;
        }

        if (req_.method() == http::verb::get && pathLower == "/api/qa-logs") {
            auto& qa = server_->qaLog();
            auto params = parseQueryString(queryView);
            std::optional<std::string> dateOpt;
            if (auto it = params.find("date"); it != params.end() && !it->second.empty()) {
                dateOpt = it->second;
            }
            int limit = 200;
            if (auto it = params.find("limit"); it != params.end()) {
                try { limit = std::stoi(it->second); } catch (...) {}
            }
            bool download = false;
            if (auto it = params.find("download"); it != params.end() && it->second == "1") {
                download = true;
            }

            if (download) {
                auto filePath = qa.tryGetLogFilePath(dateOpt);
                if (!filePath) {
                    sendJson(http::status::not_found, {{"error", "Log file not found"}});
                    return;
                }
                sendFile(*filePath, "application/x-ndjson", false, filePath->filename().string());
                return;
            }

            auto dates = qa.listLogDates();
            std::string targetDate = dateOpt ? *dateOpt
                : (!dates.empty() ? dates[0] : QaEventLogService::currentLocalDateString());
            auto events = qa.readRecent(targetDate, limit);
            sendJson(http::status::ok, {
                {"enabled", qa.enabled()},
                {"directory", qa.logDirectory()},
                {"date", targetDate},
                {"dates", dates},
                {"count", events.size()},
                {"events", events}
            });
            return;
        }

        if (req_.method() == http::verb::get && pathLower == "/api/status") {
            auto& rs = server_->relayService();
            auto& qa = server_->qaLog();
            sendJson(http::status::ok, {
                {"status", "running"},
                {"architecture", "pure-room-echo-relay-cpp-boost-asio"},
                {"serverTimeMs", RelayServerService::nowMs()},
                {"ready", server_->config().clientDistPath.has_value()},
                {"qaLogEnabled", qa.enabled()},
                {"totalConnections", rs.connectedCount()},
                {"gamePlayers", rs.gameClientCount()},
                {"chatUsers", rs.chatClientCount()},
                {"roomCount", rs.activeRoomCount()},
                {"rooms", rs.getRooms()},
                {"endpoints", {
                    {"gameUrl", "/"},
                    {"chatUrl", "/chat.html"},
                    {"wsRelay", "/ws/relay"},
                    {"wsJellyAlias", "/ws/jelly"},
                    {"wsChat", "/ws"},
                    {"timeApi", "/api/time"},
                    {"roomsApi", "/api/rooms"},
                    {"qaLogApi", "/api/qa-log"},
                    {"qaLogsApi", "/api/qa-logs"}
                }}
            });
            return;
        }

        // Static file serving (GET / HEAD)
        if (req_.method() == http::verb::get || req_.method() == http::verb::head) {
            const auto& cfg = server_->config();
            std::optional<std::filesystem::path> found;
            if (cfg.clientDistPath) found = resolveSafeFile(*cfg.clientDistPath, path);
            if (!found && cfg.clientPublicPath) found = resolveSafeFile(*cfg.clientPublicPath, path);
            if (!found && cfg.wwwrootPath) found = resolveSafeFile(*cfg.wwwrootPath, path);

            if (found) {
                sendFile(*found, mimeTypeForPath(*found), isNoCacheEntryAsset(path), std::nullopt);
                return;
            }
        }

        sendJson(http::status::not_found, {{"error", "Not found"}});
    }

    void sendJson(http::status status, const nlohmann::json& body) {
        http::response<http::string_body> res{status, req_.version()};
        res.set(http::field::server, "JellyPang-BoostAsio/1.0");
        res.set(http::field::content_type, "application/json; charset=utf-8");
        applyCorsHeaders(res);
        res.keep_alive(req_.keep_alive());
        res.body() = body.dump();
        res.prepare_payload();
        sendStringResponse(std::move(res));
    }

    void sendStringResponse(http::response<http::string_body>&& res) {
        auto sp = std::make_shared<http::response<http::string_body>>(std::move(res));
        http::async_write(
            stream_,
            *sp,
            [self = shared_from_this(), sp](beast::error_code ec, std::size_t) {
                self->onWrite(ec, sp->need_eof());
            });
    }

    void sendFile(
        const std::filesystem::path& filePath,
        const std::string& mime,
        bool noCache,
        const std::optional<std::string>& downloadFilename) {
        const std::string utf8Path = pathToUtf8(filePath);
        beast::error_code ec;
        http::file_body::value_type body;
        body.open(utf8Path.c_str(), beast::file_mode::scan, ec);
        if (ec) {
            sendJson(http::status::internal_server_error, {{"error", "Failed to read file"}});
            return;
        }
        const uint64_t size = body.size();
        const auto cacheMeta = buildFileCacheMeta(filePath, size);

        // Conditional GET/HEAD: 304 Not Modified via ETag (If-None-Match)
        if (!downloadFilename) {
            auto inmIt = req_.find(http::field::if_none_match);
            if (inmIt != req_.end()) {
                std::string_view inm = inmIt->value();
                if (inm == "*" || inm.find(cacheMeta.etag) != std::string_view::npos) {
                    body.close();
                    http::response<http::string_body> res{http::status::not_modified, req_.version()};
                    res.set(http::field::server, "JellyPang-BoostAsio/1.1");
                    res.set(http::field::etag, cacheMeta.etag);
                    res.set(http::field::last_modified, cacheMeta.lastModified);
                    res.set(http::field::accept_ranges, "bytes");
                    if (noCache) res.set(http::field::cache_control, "no-cache");
                    applyCorsHeaders(res);
                    res.keep_alive(req_.keep_alive());
                    sendStringResponse(std::move(res));
                    return;
                }
            }
        }

        if (req_.method() == http::verb::head) {
            body.close();
            http::response<http::string_body> res{http::status::ok, req_.version()};
            res.set(http::field::server, "JellyPang-BoostAsio/1.1");
            res.set(http::field::content_type, mime);
            res.set(http::field::etag, cacheMeta.etag);
            res.set(http::field::last_modified, cacheMeta.lastModified);
            res.set(http::field::accept_ranges, "bytes");
            res.content_length(size);
            if (noCache) res.set(http::field::cache_control, "no-cache");
            applyCorsHeaders(res);
            res.keep_alive(req_.keep_alive());
            sendStringResponse(std::move(res));
            return;
        }

        // Byte-range requests (HTML5 <audio> streaming for BGM_1.m4a, etc.)
        auto rangeIt = req_.find(http::field::range);
        if (rangeIt != req_.end() && !downloadFilename) {
            uint64_t rStart = 0;
            uint64_t rEnd = 0;
            if (parseSingleByteRange(rangeIt->value(), size, rStart, rEnd)) {
                const uint64_t rLen = (rEnd - rStart) + 1;
                if (rLen <= 32ULL * 1024ULL * 1024ULL) {
                    body.close();
                    std::ifstream ifs(filePath, std::ios::binary);
                    if (ifs) {
                        std::string slice(static_cast<std::size_t>(rLen), '\0');
                        ifs.seekg(static_cast<std::streamoff>(rStart), std::ios::beg);
                        ifs.read(slice.data(), static_cast<std::streamsize>(rLen));
                        const auto got = static_cast<std::size_t>(ifs.gcount());
                        slice.resize(got);

                        http::response<http::string_body> res{http::status::partial_content, req_.version()};
                        res.set(http::field::server, "JellyPang-BoostAsio/1.1");
                        res.set(http::field::content_type, mime);
                        res.set(http::field::etag, cacheMeta.etag);
                        res.set(http::field::last_modified, cacheMeta.lastModified);
                        res.set(http::field::accept_ranges, "bytes");
                        res.set(
                            http::field::content_range,
                            "bytes " + std::to_string(rStart) + "-" +
                            std::to_string(rStart + (got > 0 ? got - 1 : 0)) + "/" +
                            std::to_string(size));
                        if (noCache) res.set(http::field::cache_control, "no-cache");
                        applyCorsHeaders(res);
                        res.keep_alive(req_.keep_alive());
                        res.body() = std::move(slice);
                        res.prepare_payload();
                        sendStringResponse(std::move(res));
                        return;
                    }
                }
            }
        }

        // Disable the 30s header-read timeout while streaming multi-megabyte static assets (e.g. 22MB meshes.jgmpak)
        stream_.expires_after(std::chrono::seconds(120));

        auto sp = std::make_shared<http::response<http::file_body>>(
            std::piecewise_construct,
            std::make_tuple(std::move(body)),
            std::make_tuple(http::status::ok, req_.version()));
        sp->set(http::field::server, "JellyPang-BoostAsio/1.1");
        sp->set(http::field::content_type, mime);
        sp->set(http::field::etag, cacheMeta.etag);
        sp->set(http::field::last_modified, cacheMeta.lastModified);
        sp->set(http::field::accept_ranges, "bytes");
        sp->content_length(size);
        if (noCache) sp->set(http::field::cache_control, "no-cache");
        if (downloadFilename) {
            sp->set(http::field::content_disposition, "attachment; filename=\"" + *downloadFilename + "\"");
        }
        applyCorsHeaders(*sp);
        sp->keep_alive(req_.keep_alive());

        http::async_write(
            stream_,
            *sp,
            [self = shared_from_this(), sp](beast::error_code wec, std::size_t) {
                self->onWrite(wec, sp->need_eof());
            });
    }

    void onWrite(beast::error_code ec, bool close) {
        if (ec) return;
        if (close) {
            doClose();
            return;
        }
        doRead();
    }

    void doClose() {
        beast::error_code ec;
        stream_.socket().shutdown(tcp::socket::shutdown_send, ec);
    }

    beast::tcp_stream stream_;
    beast::flat_buffer buffer_;
    http::request<http::string_body> req_;
    std::shared_ptr<HttpWsServer> server_;
};

} // namespace

// ============================================================================
// HttpWsServer
// ============================================================================
HttpWsServer::HttpWsServer(
    net::io_context& ioc,
    const ServerConfig& config,
    RelayServerService& relayService,
    QaEventLogService& qaLog)
    : ioc_(ioc),
      acceptor_(net::make_strand(ioc)),
      config_(config),
      relayService_(relayService),
      qaLog_(qaLog) {}

bool HttpWsServer::start() {
    beast::error_code ec;
    auto addr = net::ip::make_address(config_.bindHost, ec);
    if (ec) {
        std::cerr << "[ERROR] Invalid bind host '" << config_.bindHost << "': " << ec.message() << "\n";
        return false;
    }

    tcp::endpoint endpoint{addr, config_.port};
    acceptor_.open(endpoint.protocol(), ec);
    if (ec) {
        std::cerr << "[ERROR] Acceptor open failed: " << ec.message() << "\n";
        return false;
    }

    acceptor_.set_option(net::socket_base::reuse_address(true), ec);
    acceptor_.bind(endpoint, ec);
    if (ec) {
        std::cerr << "[ERROR] Bind failed on " << config_.bindHost << ":" << config_.port
                  << " - " << ec.message() << "\n";
        return false;
    }

    acceptor_.listen(net::socket_base::max_listen_connections, ec);
    if (ec) {
        std::cerr << "[ERROR] Listen failed: " << ec.message() << "\n";
        return false;
    }

    doAccept();
    return true;
}

void HttpWsServer::stop() {
    beast::error_code ec;
    acceptor_.close(ec);
}

void HttpWsServer::doAccept() {
    acceptor_.async_accept(
        net::make_strand(ioc_),
        [self = shared_from_this()](beast::error_code ec, tcp::socket socket) {
            if (!ec) {
                beast::error_code optEc;
                socket.set_option(tcp::no_delay(true), optEc);
                std::make_shared<HttpSession>(std::move(socket), self)->run();
            }
            if (self->acceptor_.is_open()) {
                self->doAccept();
            }
        });
}

} // namespace jelly
