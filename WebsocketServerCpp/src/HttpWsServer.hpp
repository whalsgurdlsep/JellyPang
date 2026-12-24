#pragma once

#include <cstdint>
#include <filesystem>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/tcp.hpp>

#include "QaEventLogService.hpp"
#include "RelayServerService.hpp"

namespace jelly {

struct ServerConfig {
    std::string bindHost = "0.0.0.0";
    uint16_t port = 5000;
    int threads = 0; // 0 = hardware_concurrency
    std::optional<std::filesystem::path> clientDistPath;
    std::optional<std::filesystem::path> clientPublicPath;
    std::optional<std::filesystem::path> wwwrootPath;
};

class HttpWsServer : public std::enable_shared_from_this<HttpWsServer> {
public:
    HttpWsServer(
        boost::asio::io_context& ioc,
        const ServerConfig& config,
        RelayServerService& relayService,
        QaEventLogService& qaLog);

    bool start();
    void stop();

    const ServerConfig& config() const { return config_; }
    RelayServerService& relayService() { return relayService_; }
    QaEventLogService& qaLog() { return qaLog_; }

private:
    void doAccept();

    boost::asio::io_context& ioc_;
    boost::asio::ip::tcp::acceptor acceptor_;
    ServerConfig config_;
    RelayServerService& relayService_;
    QaEventLogService& qaLog_;
};

} // namespace jelly
