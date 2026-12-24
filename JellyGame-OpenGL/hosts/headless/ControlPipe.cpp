#include "ControlPipe.h"

#include <algorithm>
#include <array>
#include <thread>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <cerrno>
#include <fcntl.h>
#include <poll.h>
#include <unistd.h>
#endif

namespace JellyCore::Headless {
using namespace std::chrono_literals;
namespace {
constexpr std::size_t maxRequest = 65536;
constexpr std::size_t maxResponse = 1024 * 1024;
constexpr auto writeTimeout = 2s;

[[noreturn]] void Closed()
{
    throw Failure(ExitCode::ChannelClosed, "Control channel closed");
}

std::size_t ReadAvailable(char* buffer, std::size_t capacity)
{
#ifdef _WIN32
    const auto handle = GetStdHandle(STD_INPUT_HANDLE);
    DWORD available = 0, count = 0;
    if (!PeekNamedPipe(handle, nullptr, 0, nullptr, &available, nullptr)) {
        Closed();
    }
    if (!available) {
        return 0;
    }
    if (!ReadFile(handle, buffer, std::min(available, static_cast<DWORD>(capacity)), &count, nullptr)) {
        Closed();
    }
#else
    const auto count = read(STDIN_FILENO, buffer, capacity);
    if (count < 0 && (errno == EAGAIN || errno == EINTR)) {
        return 0;
    }
#endif
    if (count <= 0) {
        Closed();
    }
    return static_cast<std::size_t>(count);
}

std::size_t WriteAvailable(const char* buffer, std::size_t size)
{
#ifdef _WIN32
    DWORD count = 0;
    if (!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), buffer, static_cast<DWORD>(size), &count, nullptr)) {
        Closed();
    }
#else
    const auto count = write(STDOUT_FILENO, buffer, size);
    if (count < 0) {
        if (errno == EAGAIN || errno == EINTR) {
            return 0;
        }
        Closed();
    }
#endif
    return static_cast<std::size_t>(count);
}
}

ControlPipe::ControlPipe()
{
#ifdef _WIN32
    DWORD mode = PIPE_NOWAIT;
    if (!SetNamedPipeHandleState(GetStdHandle(STD_OUTPUT_HANDLE), &mode, nullptr, nullptr)) {
        Closed();
    }
#else
    for (const int fd : {STDIN_FILENO, STDOUT_FILENO}) {
        const int flags = fcntl(fd, F_GETFL);
        if (flags < 0 || fcntl(fd, F_SETFL, flags | O_NONBLOCK) < 0) {
            Closed();
        }
    }
#endif
}

std::optional<Json> ControlPipe::Receive()
{
    // Read at most one chunk per call, including when a sender stalls mid-frame.
    for (int attempt = 0; attempt < 2; ++attempt) {
        const auto available = incoming.size() - consumed;
        if (available >= 4) {
            std::size_t length = 0;
            for (int index = 0; index < 4; ++index) {
                length = length * 256 + static_cast<unsigned char>(incoming[consumed + index]);
            }
            if (!length || length > maxRequest) {
                throw Failure(ExitCode::InvalidRequest, "Invalid control frame length");
            }
            if (available - 4 >= length) {
                const auto* begin = incoming.data() + consumed + 4;
                consumed += 4 + length;
                return Json::parse(begin, begin + length);
            }
        }
        if (attempt == 0) {
            incoming.erase(0, consumed);
            consumed = 0;
            std::array<char, 16384> buffer;
            const auto count = ReadAvailable(buffer.data(), buffer.size());
            if (count == 0) {
                break;
            }
            incoming.append(buffer.data(), count);
        }
    }
    return std::nullopt;
}

void ControlPipe::Send(const Json& message)
{
    const auto body = message.dump();
    if (body.size() > maxResponse || outgoing.size() - sent + 4 + body.size() > 4 * maxResponse) {
        throw Failure(ExitCode::ChannelClosed, "Output capacity exceeded");
    }
    if (outgoing.empty()) {
        lastProgress = Clock::now();
    } else if (sent > maxResponse) {
        outgoing.erase(0, sent);
        sent = 0;
    }
    for (int shift = 24; shift >= 0; shift -= 8) {
        outgoing.push_back(static_cast<char>((body.size() >> shift) & 255));
    }
    outgoing += body;
    Flush();
}

void ControlPipe::Flush()
{
    if (outgoing.empty()) {
        return;
    }
    const auto count = WriteAvailable(outgoing.data() + sent, outgoing.size() - sent);
    if (count) {
        lastProgress = Clock::now();
        sent += count;
        if (sent == outgoing.size()) {
            outgoing.clear();
            sent = 0;
        }
    } else if (Clock::now() - lastProgress >= writeTimeout) {
        throw Failure(ExitCode::Timeout, "Control output stalled");
    }
}

void ControlPipe::Wait(Clock::time_point until)
{
    Flush();
    const auto remaining = until - Clock::now();
    if (remaining <= Clock::duration::zero()) {
        return;
    }
#ifdef _WIN32
    std::this_thread::sleep_for(std::min(remaining, Clock::duration(1ms)));
#else
    pollfd handles[] = {{STDIN_FILENO, POLLIN, 0}, {STDOUT_FILENO, POLLOUT, 0}};
    const auto ms = std::chrono::ceil<std::chrono::milliseconds>(remaining);
    if (poll(handles, outgoing.empty() ? 1 : 2, static_cast<int>(std::min(100ms, ms).count())) < 0 &&
        errno != EINTR) {
        Closed();
    }
#endif
}

void ControlPipe::Finish()
{
    const auto deadline = Clock::now() + writeTimeout;
    while (!outgoing.empty()) {
        if (Clock::now() >= deadline) {
            throw Failure(ExitCode::Timeout, "Final output stalled");
        }
        Flush();
        if (!outgoing.empty()) {
            std::this_thread::sleep_for(1ms);
        }
    }
}
}
