#pragma once

#include "GameCore.h"

#include <functional>
#include <stdexcept>

namespace JellyCore::Headless {
enum class ExitCode {
    Success = 0, Usage = 2, InvalidRequest = 3, MapError = 4, VersionMismatch = 5,
    ChannelClosed = 6, Aborted = 7, Timeout = 8, RuntimeError = 9
};

class Failure : public std::runtime_error {
public:
    Failure(ExitCode code, const std::string& reason) : std::runtime_error(reason), code(code) {}
    ExitCode code;
};

using Emit = std::function<void(Json)>;

class HeadlessMatch {
public:
    HeadlessMatch(const StageAsset::ContentSource& content, const Json& setup);
    const MatchConfig& Config() const { return config; }
    void Start(const Emit& emit);
    bool Submit(const std::string& sender, const PlayerInput& input);
    void Expire(const std::string& sender);
    bool Step(const Emit& emit, bool publish);

private:
    void Publish(const Emit& emit, bool snapshot);

    MatchConfig config;
    GameCore core;
};

Counter ReadCounter(const Json& value);
void RequireVersion(const Json& message);
void Replay(const StageAsset::ContentSource& content, const Json& recording, const Emit& emit);
void RunLive(const StageAsset::ContentSource& content);
}
