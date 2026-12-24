#include "ClientSessionController.h"
#include "ConnectionRouter.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <ctime>
#include <iostream>
#include <stdexcept>

#if defined(__linux__)
#include <sys/resource.h>
#if defined(__GLIBC__)
#include <malloc.h>
#endif
#endif

namespace {
using namespace StageFive;
using namespace JellyCore;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;

void Require(bool ok, const char* message)
{
    if (!ok) {
        throw std::runtime_error(message);
    }
}

// Fixed memory regardless of the length of the run. Buckets are 10 microseconds wide.
struct Timings {
    std::array<std::uint64_t, 4001> buckets{};
    std::uint64_t count = 0;

    void Add(TimePoint begin)
    {
        const auto elapsed = std::chrono::duration_cast<std::chrono::microseconds>(Clock::now() - begin).count();
        ++buckets[std::min<std::size_t>(elapsed / 10, buckets.size() - 1)];
        ++count;
    }

    std::size_t Percentile(int percentile) const
    {
        std::uint64_t total = 0;
        for (std::size_t i = 0; i < buckets.size(); ++i) {
            total += buckets[i];
            if (total * 100 >= count * percentile) {
                return (i + 1) * 10;
            }
        }
        return 0;
    }
};

struct Measurements {
    Timings advance, encoding, decoding;
    std::uint64_t bytes = 0, ticks = 0, jumps = 0;
    std::size_t largest = 0;

    void Print(const std::string& mode) const
    {
        std::cout << mode << " ticks=" << ticks << " states=" << encoding.count
            << " hostP95Us=" << advance.Percentile(95) << " hostP99Us=" << advance.Percentile(99)
            << " encodeP95Us=" << encoding.Percentile(95) << " decodeP95Us=" << decoding.Percentile(95)
            << " bytesPerSimSecond=" << (ticks ? bytes * 50 / ticks : 0) << " maxBytes=" << largest
            << " jumpInputs=" << jumps << '\n';
    }
};

void Memory(int rounds)
{
    std::cout << "releasedRounds=" << rounds;
#ifdef __linux__
    rusage usage{};
    if (getrusage(RUSAGE_SELF, &usage) == 0) {
        std::cout << " peakRssKiB=" << usage.ru_maxrss;
    }
#if defined(__GLIBC__) && defined(__GLIBC_PREREQ)
#if __GLIBC_PREREQ(2, 33)
    const auto heap = mallinfo2();
    std::cout << " heapInUseKiB=" << (heap.uordblks + heap.hblkhd) / 1024;
#endif
#endif
#endif
    std::cout << std::endl;
}

void Round(ClientSessionController& host, ClientSessionController& guest, const StageAsset::ContentSource& content,
    const MatchConfig& config, Measurements& stats)
{
    host.StartHost(content, config, "a", "A");
    guest.StartGuest(config.matchId, "b");
    Require(host.AddPlayer("b", "B") && host.StartMatch() && !guest.Snapshot(), "Round initialization failed");
    Require(host.Snapshot()->tick == 0 && guest.ReceiveSnapshot(*host.Snapshot()), "Stale world at start");
    TimePoint now{};
    auto nextSend = now + 50ms;
    host.Advance(now);
    SnapshotAssembler buffer;
    Counter lastSequence = 0;
    for (int step = 1; !host.Snapshot()->result; ++step) {
        Require(step <= config.limitSeconds * 50 + 2, "Match timeout missing");
        now += 20ms;
        host.SampleFrame({step % 120 < 60 ? 1.0f : -1.0f, 0}, step % 50 == 1);
        guest.SampleFrame({0, step % 140 < 70 ? -1.0f : 1.0f}, step % 47 == 1);
        if (const auto input = guest.BuildInput()) {
            Require(input->sequence == ++lastSequence, "Input sequence carried over");
            stats.jumps += input->jumpPressed;
            host.ReceiveInput("b", *input);
            Require(!host.ReceiveInput("b", *input), "Duplicate input applied");
        }
        const auto begin = Clock::now();
        host.Advance(now);
        stats.advance.Add(begin);
        for (const auto& event : host.ConsumeEvents()) {
            Require(guest.ReceiveEvent(event) && !guest.ReceiveEvent(event), "Repeated effect");
        }
        guest.ConsumeEvents();
        if (now < nextSend && !host.Snapshot()->result) {
            continue;
        }
        nextSend += 50ms;
        const auto encodeStart = Clock::now();
        const auto frames = PackState(Encode(*host.Snapshot()), 1, 1);
        stats.encoding.Add(encodeStart);
        const auto decodeStart = Clock::now();
        std::size_t bytes = 0;
        for (const auto& text : frames) {
            bytes += text.size();
            auto frame = ParseNetworkObject(text);
            if (frame.at("type") == "snapshot_chunk") {
                auto complete = buffer.Add(frame);
                if (!complete) {
                    continue;
                }
                frame = std::move(*complete);
            }
            Require(guest.ReceiveSnapshot(ReadSnapshot(frame)), "Invalid guest state");
        }
        stats.decoding.Add(decodeStart);
        stats.bytes += bytes;
        stats.largest = std::max(stats.largest, bytes);
        Require(host.Snapshot()->tick == guest.Snapshot()->tick, "Guest missed a complete tick");
    }
    const auto& state = *host.Snapshot();
    Require(state.result->reason != "aborted" && guest.Snapshot()->result &&
        Encode(*state.result) == Encode(*guest.Snapshot()->result), "Result mismatch");
    stats.ticks += state.tick;
    host.StopSession();
    guest.StopSession();
    Require(!host.Snapshot() && !guest.Snapshot() && host.ConsumeEvents().empty() &&
        guest.ConsumeEvents().empty(), "Round state survived release");
}
}

int main(int argc, char** argv)
{
    try {
        Require(argc == 3 || argc == 5, "Expected content, fixtures and optional round count and seconds");
        const auto rounds = argc == 5 ? std::stoi(argv[3]) : 8;
        const auto seconds = argc == 5 ? std::stoi(argv[4]) : 2;
        Require(rounds > 0 && seconds >= 1 && seconds <= 3600, "Invalid duration");
        const StageAsset::ContentSource content{std::filesystem::u8path(argv[1])};
        const auto scene = content.ReadJson("play.json");
        auto config = ReadConfig(StageAsset::ReadJson(std::filesystem::u8path(argv[2]) / "protocol.json").at("config"));
        config.limitSeconds = seconds;
        const std::array<std::string, 4> modes{"classic", "eat_battle", "survival", "color_paint"};
        std::array<Measurements, 4> stats;
        ClientSessionController first(scene), second(scene);
        const auto begin = Clock::now();
        const auto cpu = std::clock();
        Memory(0);
        for (int round = 0; round < rounds; ++round) {
            const auto index = round % modes.size();
            config.mode = modes[index];
            config.rulesVersion = config.mode + "-1";
            config.matchId = config.mode + "-" + std::to_string(round);
            config.seed = 47 + round;
            auto& host = round % 2 ? second : first;
            auto& guest = round % 2 ? first : second;
            if (index == 0) {
                auto& local = host.StartOffline(content, config.seed);
                local.client.AdvanceWorld(0.04, {});
                host.RefreshOfflineView();
                Require(host.GetWorldView().tick == 2 && !host.Snapshot(), "Offline re-entry failed");
            }
            Round(host, guest, content, config, stats[index]);
            if (index + 1 == modes.size() || round + 1 == rounds) {
                Memory(round + 1);
            }
        }
        for (std::size_t i = 0; i < modes.size(); ++i) {
            stats[i].Print(modes[i]);
        }
        std::cout << "cpuSeconds=" << double(std::clock() - cpu) / CLOCKS_PER_SEC
            << " wallSeconds=" << std::chrono::duration<double>(Clock::now() - begin).count() << '\n';
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
