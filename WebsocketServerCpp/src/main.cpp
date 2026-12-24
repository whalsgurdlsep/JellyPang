#include "HttpWsServer.hpp"
#include "QaEventLogService.hpp"
#include "RelayServerService.hpp"

#include <algorithm>
#include <csignal>
#include <filesystem>
#include <iostream>
#include <memory>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include <boost/asio/io_context.hpp>
#include <boost/asio/ip/host_name.hpp>
#include <boost/asio/ip/tcp.hpp>
#include <boost/asio/ip/udp.hpp>
#include <boost/asio/signal_set.hpp>

#ifdef _WIN32
#include <windows.h>
#endif

namespace {

std::optional<std::filesystem::path> resolveClientDistPath(const std::filesystem::path& startDir) {
    auto dir = startDir;
    for (int i = 0; i < 6 && !dir.empty(); ++i) {
        std::error_code ec;
        auto dist = dir / "JellyGameWeb-main" / "dist";
        if (std::filesystem::exists(dist / "index.html", ec)) {
            return dist;
        }
        auto parent = dir.parent_path();
        if (parent == dir) break;
        dir = parent;
    }
    return std::nullopt;
}

std::optional<std::filesystem::path> resolveClientPublicPath(const std::filesystem::path& startDir) {
    auto dir = startDir;
    for (int i = 0; i < 6 && !dir.empty(); ++i) {
        std::error_code ec;
        auto pub = dir / "JellyGameWeb-main" / "public";
        if (std::filesystem::exists(pub / "content", ec)) {
            return pub;
        }
        auto parent = dir.parent_path();
        if (parent == dir) break;
        dir = parent;
    }
    return std::nullopt;
}

std::optional<std::filesystem::path> resolveWwwrootPath(const std::filesystem::path& startDir) {
    auto dir = startDir;
    for (int i = 0; i < 6 && !dir.empty(); ++i) {
        std::error_code ec;
        auto www = dir / "WebsocketServer" / "WebsocketServer" / "wwwroot";
        if (std::filesystem::exists(www, ec)) {
            return www;
        }
        auto localWww = dir / "wwwroot";
        if (std::filesystem::exists(localWww, ec)) {
            return localWww;
        }
        auto parent = dir.parent_path();
        if (parent == dir) break;
        dir = parent;
    }
    return std::nullopt;
}

std::vector<std::string> detectLocalIpv4Addresses(boost::asio::io_context& ioc) {
    std::vector<std::string> ips;
    auto addUniqueValidIpv4 = [&](const boost::asio::ip::address& addr) {
        if (!addr.is_v4()) return;
        const auto v4 = addr.to_v4();
        if (v4.is_loopback() || v4.is_unspecified() || v4.is_multicast()) return;
        const auto bytes = v4.to_bytes();
        // Skip APIPA link-local 169.254.x.x
        if (bytes[0] == 169 && bytes[1] == 254) return;
        const std::string s = v4.to_string();
        if (std::find(ips.begin(), ips.end(), s) == ips.end()) {
            ips.push_back(s);
        }
    };

    // 1) Primary outbound interface IP via OS routing table lookup (sends no packets)
    {
        boost::system::error_code ec;
        boost::asio::ip::udp::socket sock(ioc);
        sock.open(boost::asio::ip::udp::v4(), ec);
        if (!ec) {
            sock.connect(
                boost::asio::ip::udp::endpoint(boost::asio::ip::make_address_v4("8.8.8.8", ec), 53),
                ec);
            if (!ec) {
                auto localEp = sock.local_endpoint(ec);
                if (!ec) addUniqueValidIpv4(localEp.address());
            }
            sock.close(ec);
        }
    }

    // 2) Enumerate any additional local IPv4 adapters registered under the host name
    {
        boost::system::error_code ec;
        const std::string host = boost::asio::ip::host_name(ec);
        if (!ec && !host.empty()) {
            boost::asio::ip::tcp::resolver resolver(ioc);
            auto results = resolver.resolve(host, "", ec);
            if (!ec) {
                for (const auto& entry : results) {
                    addUniqueValidIpv4(entry.endpoint().address());
                }
            }
        }
    }

    return ips;
}

} // namespace

int main(int argc, char* argv[]) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
#endif

    jelly::ServerConfig config;
    config.bindHost = "0.0.0.0";
    config.port = 5000;
    config.threads = std::max(2, static_cast<int>(std::thread::hardware_concurrency()));

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if ((arg == "--host" || arg == "-h") && i + 1 < argc) {
            config.bindHost = argv[++i];
        } else if ((arg == "--port" || arg == "-p") && i + 1 < argc) {
            config.port = static_cast<uint16_t>(std::stoi(argv[++i]));
        } else if ((arg == "--threads" || arg == "-t") && i + 1 < argc) {
            config.threads = std::max(1, std::stoi(argv[++i]));
        }
    }

    const auto cwd = std::filesystem::current_path();
    config.clientDistPath = resolveClientDistPath(cwd);
    config.clientPublicPath = resolveClientPublicPath(cwd);
    config.wwwrootPath = resolveWwwrootPath(cwd);

    if (config.clientDistPath) {
        std::cout << "[INFO] Serving client static build. Dist=" << config.clientDistPath->string()
                  << ", Public=" << (config.clientPublicPath ? config.clientPublicPath->string() : "-") << "\n";
    } else {
        std::cout << "[WARN] Client dist folder not found. Run 'npm run build' in JellyGameWeb-main.\n";
    }

    jelly::QaEventLogService qaLog(cwd, true, 7);
    jelly::RelayServerService relayService(qaLog);

    boost::asio::io_context ioc{config.threads};

    auto server = std::make_shared<jelly::HttpWsServer>(ioc, config, relayService, qaLog);
    if (!server->start()) {
        return 1;
    }

    boost::asio::signal_set signals(ioc, SIGINT, SIGTERM);
    signals.async_wait([&](const boost::system::error_code&, int) {
        std::cout << "\n[INFO] Shutting down C++ Boost.Asio server...\n";
        server->stop();
        ioc.stop();
    });

    const auto lanIps = detectLocalIpv4Addresses(ioc);

    std::cout << "[INFO] JellyPang C++ Relay Server (Boost.Asio + Boost.Beast)\n"
              << "[INFO] Now listening on: http://" << config.bindHost << ":" << config.port
              << " (Worker threads: " << config.threads << ")\n"
              << "[INFO] --------------------------------------------------------\n"
              << "[INFO] 내 컴퓨터 접속 주소   : http://localhost:" << config.port << "\n";
    if (config.bindHost == "0.0.0.0" || config.bindHost == "::") {
        if (!lanIps.empty()) {
            for (size_t i = 0; i < lanIps.size(); ++i) {
                std::cout << "[INFO] 다른 컴퓨터 접속 주소 : http://" << lanIps[i] << ":" << config.port;
                if (i == 0 && lanIps.size() > 1) std::cout << " (기본 네트워크)";
                std::cout << "\n";
            }
        } else {
            std::cout << "[WARN] 활성화된 LAN IPv4 주소를 찾지 못했습니다 (네트워크 연결을 확인하세요).\n";
        }
    } else {
        std::cout << "[INFO] 지정 호스트 접속 주소 : http://" << config.bindHost << ":" << config.port << "\n";
    }
    std::cout << "[INFO] --------------------------------------------------------\n"
              << "[INFO] Press Ctrl+C to shut down.\n"
              << std::flush;

    std::vector<std::thread> workers;
    workers.reserve(static_cast<size_t>(config.threads - 1));
    for (int i = 0; i < config.threads - 1; ++i) {
        workers.emplace_back([&ioc]() { ioc.run(); });
    }
    ioc.run();

    for (auto& w : workers) {
        if (w.joinable()) w.join();
    }

    return 0;
}
