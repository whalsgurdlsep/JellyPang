#pragma once

#include <filesystem>
#include <mutex>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace jelly {

class QaEventLogService {
public:
    QaEventLogService(const std::filesystem::path& contentRoot, bool enabled = true, int retainDays = 7);

    bool enabled() const { return enabled_; }
    std::string logDirectory() const { return logDir_.string(); }

    void record(
        const std::string& source,
        const std::string& eventName,
        const std::optional<std::string>& room,
        const std::optional<std::string>& senderId,
        const std::optional<std::string>& sender,
        const nlohmann::json& data);

    std::vector<std::string> listLogDates() const;
    std::optional<std::filesystem::path> tryGetLogFilePath(const std::optional<std::string>& date) const;
    std::vector<nlohmann::json> readRecent(const std::optional<std::string>& date, int limit = 200) const;

    static std::string currentLocalDateString();
    static std::string currentLocalTimestampString();
    static std::string currentUtcIsoString();
    static int64_t nowMs();

private:
    void cleanupOldFiles();
    static bool isSafeDate(const std::string& s);
    static std::string sanitizeEventName(const std::string& raw);

    mutable std::mutex writeMutex_;
    bool enabled_;
    std::filesystem::path logDir_;
    int retainDays_;
};

} // namespace jelly
