#include "QaEventLogService.hpp"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <iostream>

namespace jelly {

int64_t QaEventLogService::nowMs() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

std::string QaEventLogService::currentLocalDateString() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tmBuf{};
#ifdef _WIN32
    localtime_s(&tmBuf, &t);
#else
    localtime_r(&t, &tmBuf);
#endif
    char buf[16];
    std::snprintf(
        buf,
        sizeof(buf),
        "%04d-%02d-%02d",
        tmBuf.tm_year + 1900,
        tmBuf.tm_mon + 1,
        tmBuf.tm_mday);
    return std::string(buf);
}

std::string QaEventLogService::currentLocalTimestampString() {
    auto now = std::chrono::system_clock::now();
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()) % 1000;
    if (ms.count() < 0) ms += std::chrono::milliseconds(1000);
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tmBuf{};
#ifdef _WIN32
    localtime_s(&tmBuf, &t);
#else
    localtime_r(&t, &tmBuf);
#endif
    char buf[32];
    std::snprintf(
        buf,
        sizeof(buf),
        "%04d-%02d-%02d %02d:%02d:%02d.%03d",
        tmBuf.tm_year + 1900,
        tmBuf.tm_mon + 1,
        tmBuf.tm_mday,
        tmBuf.tm_hour,
        tmBuf.tm_min,
        tmBuf.tm_sec,
        static_cast<int>(ms.count()));
    return std::string(buf);
}

std::string QaEventLogService::currentUtcIsoString() {
    auto now = std::chrono::system_clock::now();
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()) % 1000;
    if (ms.count() < 0) ms += std::chrono::milliseconds(1000);
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tmBuf{};
#ifdef _WIN32
    gmtime_s(&tmBuf, &t);
#else
    gmtime_r(&t, &tmBuf);
#endif
    char buf[32];
    std::snprintf(
        buf,
        sizeof(buf),
        "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
        tmBuf.tm_year + 1900,
        tmBuf.tm_mon + 1,
        tmBuf.tm_mday,
        tmBuf.tm_hour,
        tmBuf.tm_min,
        tmBuf.tm_sec,
        static_cast<int>(ms.count()));
    return std::string(buf);
}

QaEventLogService::QaEventLogService(const std::filesystem::path& contentRoot, bool enabled, int retainDays)
    : enabled_(enabled), logDir_(contentRoot / "logs"), retainDays_(std::max(0, retainDays)) {
    if (enabled_) {
        std::error_code ec;
        std::filesystem::create_directories(logDir_, ec);
        if (!ec) {
            cleanupOldFiles();
            std::cout << "[INFO] QA event logging enabled. Directory=" << logDir_.string()
                      << ", RetainDays=" << retainDays_ << "\n";
        } else {
            std::cerr << "[WARN] Failed to initialize QA log directory: " << logDir_.string() << "\n";
        }
    }
}

void QaEventLogService::record(
    const std::string& source,
    const std::string& eventName,
    const std::optional<std::string>& room,
    const std::optional<std::string>& senderId,
    const std::optional<std::string>& sender,
    const nlohmann::json& data) {
    if (!enabled_) return;

    const std::string cleanEvent = sanitizeEventName(eventName);
    const std::string ts = currentLocalTimestampString();
    const std::string dateStr = currentLocalDateString();
    const int64_t ms = nowMs();

    nlohmann::json entry = {
        {"timestamp", ts},
        {"serverTimeMs", ms},
        {"source", source.empty() ? "client" : source},
        {"event", cleanEvent},
        {"room", (room && !room->empty()) ? nlohmann::json(*room) : nlohmann::json(nullptr)},
        {"senderId", (senderId && !senderId->empty()) ? nlohmann::json(*senderId) : nlohmann::json(nullptr)},
        {"sender", (sender && !sender->empty()) ? nlohmann::json(*sender) : nlohmann::json(nullptr)},
        {"data", (!data.is_null() && !data.is_discarded()) ? data : nlohmann::json(nullptr)}
    };

    const std::string jsonLine = entry.dump();
    const auto filePath = logDir_ / ("qa-" + dateStr + ".jsonl");

    try {
        std::lock_guard<std::mutex> lock(writeMutex_);
        std::error_code ec;
        std::filesystem::create_directories(logDir_, ec);
        std::ofstream ofs(filePath, std::ios::app | std::ios::binary);
        if (ofs) {
            ofs << jsonLine << "\n";
        }
    } catch (const std::exception& ex) {
        std::cerr << "[WARN] Failed to append QA log entry: " << ex.what() << "\n";
    }

    std::string preview = (!data.is_null() && !data.is_discarded()) ? data.dump() : "{}";
    if (preview.size() > 400) {
        preview.resize(400);
        preview += "...";
    }

    std::cout << "[QA][" << cleanEvent << "] room=" << (room ? *room : "-")
              << " sender=" << (sender ? *sender : "-")
              << "(" << (senderId ? *senderId : "-") << ") data=" << preview << "\n";
}

std::vector<std::string> QaEventLogService::listLogDates() const {
    std::vector<std::string> dates;
    std::error_code ec;
    if (!std::filesystem::exists(logDir_, ec)) return dates;

    for (const auto& entry : std::filesystem::directory_iterator(logDir_, ec)) {
        if (!entry.is_regular_file()) continue;
        auto name = entry.path().stem().string();
        if (entry.path().extension() != ".jsonl") continue;
        if (name.size() == 13 && name.rfind("qa-", 0) == 0) {
            auto datePart = name.substr(3);
            if (isSafeDate(datePart)) {
                dates.push_back(datePart);
            }
        }
    }

    std::sort(dates.begin(), dates.end(), std::greater<std::string>());
    return dates;
}

std::optional<std::filesystem::path> QaEventLogService::tryGetLogFilePath(const std::optional<std::string>& date) const {
    std::string targetDate = (date && !date->empty()) ? *date : currentLocalDateString();
    if (!isSafeDate(targetDate)) return std::nullopt;
    auto path = logDir_ / ("qa-" + targetDate + ".jsonl");
    std::error_code ec;
    if (std::filesystem::exists(path, ec) && std::filesystem::is_regular_file(path, ec)) {
        return path;
    }
    return std::nullopt;
}

std::vector<nlohmann::json> QaEventLogService::readRecent(const std::optional<std::string>& date, int limit) const {
    std::vector<nlohmann::json> result;
    auto pathOpt = tryGetLogFilePath(date);
    if (!pathOpt) return result;

    int clampedLimit = std::clamp(limit, 1, 2000);
    std::vector<std::string> lines;
    {
        std::lock_guard<std::mutex> lock(writeMutex_);
        std::ifstream ifs(*pathOpt, std::ios::binary);
        std::string line;
        while (std::getline(ifs, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (!line.empty()) lines.push_back(std::move(line));
        }
    }

    size_t start = lines.size() > static_cast<size_t>(clampedLimit)
        ? lines.size() - static_cast<size_t>(clampedLimit)
        : 0;
    result.reserve(lines.size() - start);
    for (size_t i = start; i < lines.size(); ++i) {
        try {
            result.push_back(nlohmann::json::parse(lines[i]));
        } catch (...) {
            // skip malformed line
        }
    }
    return result;
}

void QaEventLogService::cleanupOldFiles() {
    if (retainDays_ <= 0) return;
    std::error_code ec;
    if (!std::filesystem::exists(logDir_, ec)) return;

    auto cutoff = std::filesystem::file_time_type::clock::now() - std::chrono::hours(24LL * retainDays_);
    for (const auto& entry : std::filesystem::directory_iterator(logDir_, ec)) {
        if (!entry.is_regular_file()) continue;
        auto name = entry.path().stem().string();
        if (entry.path().extension() == ".jsonl" && name.size() == 13 && name.rfind("qa-", 0) == 0) {
            auto ftime = entry.last_write_time(ec);
            if (!ec && ftime < cutoff) {
                std::filesystem::remove(entry.path(), ec);
            }
        }
    }
}

bool QaEventLogService::isSafeDate(const std::string& s) {
    if (s.size() != 10) return false;
    for (size_t i = 0; i < 10; ++i) {
        if (i == 4 || i == 7) {
            if (s[i] != '-') return false;
        } else {
            if (s[i] < '0' || s[i] > '9') return false;
        }
    }
    return true;
}

std::string QaEventLogService::sanitizeEventName(const std::string& raw) {
    std::string out;
    out.reserve(std::min<size_t>(raw.size(), 48));
    bool prevUnderscore = false;
    for (unsigned char ch : raw) {
        bool ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                  (ch >= '0' && ch <= '9') || ch == '_' || ch == '.' || ch == ':' || ch == '-';
        if (ok) {
            out.push_back(static_cast<char>(ch));
            prevUnderscore = false;
        } else if (!out.empty() && !prevUnderscore) {
            out.push_back('_');
            prevUnderscore = true;
        }
        if (out.size() >= 48) break;
    }
    while (!out.empty() && out.back() == '_') out.pop_back();
    return out.empty() ? "event" : out;
}

} // namespace jelly
