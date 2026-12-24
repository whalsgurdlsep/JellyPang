#pragma once

#include "HeadlessMatch.h"

#include <chrono>
#include <optional>
#include <string>

namespace JellyCore::Headless {
// One reader and writer per child process. Both streams use a uint32 big-endian byte count.
class ControlPipe {
public:
    using Clock = std::chrono::steady_clock;
    ControlPipe();
    std::optional<Json> Receive();
    void Send(const Json& message);
    void Wait(Clock::time_point until);
    void Finish();

private:
    void Flush();
    std::string incoming, outgoing;
    std::size_t consumed = 0, sent = 0;
    Clock::time_point lastProgress{};
};
}
