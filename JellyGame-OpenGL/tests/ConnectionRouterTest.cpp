#include "ConnectionRouter.h"

#include <chrono>
#include <iostream>
#include <stdexcept>
#include <thread>

namespace {
using namespace StageFive;
using namespace JellyCore;
using namespace std::chrono_literals;

void Check(bool condition, const char* reason)
{
    if (!condition) {
        throw std::runtime_error(reason);
    }
}

void Routes()
{
    const TimePoint now{};
    ConnectionRouter race(now);
    Check(race.RequestRelay(now) && race.ObserveLateDirect(1) && !race.ObserveLateDirect(1) &&
        race.Recovering() && !race.Accepts(2, 1, 1) && !race.Commit(Route::Relay, 1, now) &&
        race.Commit(Route::Relay, 2, now) && !race.ObserveLateDirect(3), "Crossed route messages reopened direct");
    ConnectionRouter guest(now), other(now), refused(now), expired(now);
    Check(refused.RequestRelay(now) && !refused.RequestRelay(now) && refused.Commit(Route::Relay, 1, now) &&
        refused.Accepts(1, 1, 1) && !refused.Accepts(2, 1, 1), "Initial failure bypassed relay");
    Check(expired.Offer("short", now + 100ms) && !expired.Authenticate(4, "short", now + 101ms) &&
        !expired.TimedOut(now + 3s) && expired.TimedOut(now + 4s), "Expired offer accepted");
    Check(guest.Offer("ticket", now + 2s) && !guest.Authenticate(2, "wrong", now) &&
        !guest.Commit(Route::Direct, 1, now) && guest.Authenticate(2, "ticket", now) &&
        !guest.Authenticate(3, "ticket", now) && !guest.Accepts(2, 1, 0), "Ticket or commit guard failed");
    Check(guest.Commit(Route::Direct, 7, now) && guest.Accepts(2, 1, 7) && !guest.Accepts(1, 1, 7) &&
        other.Commit(Route::Relay, 5, now), "Wrong initial path");
    Check(guest.TimedOut(now + 3s) && guest.RequestRelay(now) && !guest.RequestRelay(now) &&
        !guest.Accepts(2, 1, 7) && !guest.Commit(Route::Direct, 8, now) &&
        !guest.Commit(Route::Relay, 7, now) && guest.Commit(Route::Relay, 8, now) &&
        !guest.Commit(Route::Relay, 8, now) && !guest.Offer("again", now + 1s) && guest.Accepts(1, 1, 8) &&
        !guest.Accepts(2, 1, 7) && other.Accepts(1, 1, 5), "Fallback changed an unrelated route");
}

void SnapshotTiming()
{
    const TimePoint start{};
    SnapshotSchedule direct, relay;
    direct.Reset(start);
    relay.Reset(start);
    Check(direct.Take(start) && relay.Take(start), "Missing initial snapshot");
    Check(!relay.Take(start + 14ms, true) && relay.Take(start + 20ms, true),
        "Relay jump ignored or sent too close to the previous state");
    Check(!direct.Take(start + 20ms) && direct.Take(start + 50ms), "Jump shifted direct sends");
    Check(!relay.Take(start + 50ms, true), "Jump spent the same snapshot slot twice");
    for (int i = 1; i <= 6; ++i) {
        const auto due = start + 20ms + i * 55ms;
        Check(!relay.Take(due - 1ms) && relay.Take(due), "Relay clock failed to recover gradually");
    }
    Check(!relay.Take(start + 399ms) && relay.Take(start + 400ms), "Relay clock drifted");
    Check(relay.Take(start + 420ms, true) && relay.Take(start + 912ms) &&
        !relay.Take(start + 912ms) && relay.Take(start + 950ms), "Catch-up burst after a stall");
    relay.Reset(start + 951ms);
    Check(relay.Take(start + 951ms) && !relay.Take(start + 1000ms), "Resync did not reset cadence");
    relay.Reset(TimePoint::max());
    Check(!relay.Take(start + 2s, true), "Late jump restarted a finished match");

    // Even if different guests take turns jumping, share at most one future slot.
    relay.Reset(start);
    int count = 0;
    for (auto elapsed = 0ms; elapsed < 10s; elapsed += 1ms) {
        if (relay.Take(start + elapsed, true)) {
            ++count;
        }
        const auto regular = 1 + elapsed / 50ms;
        Check(count >= regular && count <= regular + 1, "Repeated jumps changed the relay send budget");
    }
}

void Backlog()
{
    using Kind = NetworkEvent::Kind;
    NetworkInbox inbox;
    const TimePoint start{};
    inbox.Push({Kind::Message, 1, {{"type", "route_commit"}}, start}, 1);
    inbox.Push({Kind::Message, 2, {{"type", "player_input"}, {"jumpPressed", true}}, start}, 1);
    for (int i = 0; i < 500; ++i) {
        inbox.Push({Kind::Message, 2, {{"type", "player_input"}, {"sequence", i}}, start}, 1);
    }
    inbox.Push({Kind::Message, 1, {{"type", "match_result"}}, start}, 1);
    inbox.Push({Kind::Message, 1, {{"type", "host_revoked"}}, start}, 1);
    inbox.Push({Kind::Closed, 1, {}, start}, 1);
    const auto batch = inbox.Drain(start + 120ms);
    Check(batch.size() == 256 && inbox.stats.peakQueued == 256 && inbox.stats.discarded == 249 &&
        inbox.stats.longestWait == 120ms && batch.front().queued == 120ms &&
        batch[0].data.at("type") == "route_commit" && batch[1].data.at("jumpPressed") &&
        batch[252].data.at("sequence") == 499 && batch[253].data.at("type") == "match_result" &&
        batch[254].data.at("type") == "host_revoked" && batch.back().kind == Kind::Closed,
        "Overload discarded control, jump or newest movement");
    for (int i = 0; i < 256; ++i) {
        inbox.Push({Kind::Message, 1, {{"type", "unrecognized"}}, start}, 1);
    }
    inbox.Push({Kind::Message, 1, {{"type", "host_revoked"}}, start}, 1);
    const auto unknown = inbox.Drain(start);
    Check(unknown.size() == 256 && unknown.back().data.at("type") == "host_revoked",
        "Unknown messages displaced an authority change");
    for (int i = 0; i < 257; ++i) {
        inbox.Push({Kind::Message, 1, {{"type", "host_revoked"}}, start}, 1);
    }
    const auto saturated = inbox.Drain(start);
    Check(saturated.size() == 1 && saturated.front().kind == Kind::Overloaded && inbox.Drain(start).empty(),
        "Unrecoverable overload did not fail closed");
}

void Chunks()
{
    Json body{{"type", "world_snapshot"}, {"tick", 20}, {"matchId", "a"}, {"payload", ""}};
    std::string payload;
    for (int i = 0; i < 18000; ++i) {
        payload += u8"\uC824\uB9AC\"";
    }
    body["payload"] = payload;
    const auto chunks = PackState(body, 1, 3);
    Check(chunks.size() > 2, "Snapshot was not fragmented");
    SnapshotAssembler buffer;
    for (std::size_t i = chunks.size(); i-- > 0;) {
        const auto part = Json::parse(chunks[i]);
        Check(chunks[i].size() <= maxMessageBytes && part.at("routeVersion") == 3 &&
            part.at("hostGeneration") == 1, "Chunk size or header invalid");
        const auto assembled = buffer.Add(part);
        Check(i ? !assembled && !buffer.Add(part) : assembled && *assembled == body, "Incomplete state applied");
    }
    auto first = Json::parse(chunks.front());
    first["tick"] = 21u;
    Check(!buffer.Add(first) && !buffer.Add(Json::parse(chunks.back())), "Mixed ticks accepted");
    Check(!Json::parse(PackState(body, 1, 0).front()).contains("routeVersion"), "Relay route stamped on host");
    Check(ParseNetworkObject(std::string(64, '[') + std::string(64, ']')).is_null(), "Excessive nesting");
}

void Recovery()
{
    InputRecovery recovery;
    const TimePoint now{};
    PlayerInput frame{"a", 3, 2, {1, 0}, true};
    recovery.Record(frame, now);
    PlayerState player;
    player.lastJumpId = 1;
    player.lastSequence = 2;
    recovery.Resume(player);
    frame = {"a", 4, 2, {0, 1}, false};
    Check(recovery.Prepare(frame, now + 100ms) && frame.jumpPressed && frame.jumpId == 2 &&
        frame.axes == glm::vec2(0, 1), "Lost unacknowledged jump or repeated old direction");
    frame.jumpPressed = false;
    ++frame.sequence;
    Check(recovery.Prepare(frame, now + 120ms) && !frame.jumpPressed, "Retried twice");
    recovery.Resume(player);
    Check(recovery.Prepare(frame, now + 310ms) && !frame.jumpPressed, "Expired jump repeated");
    player.lastJumpId = 2;
    recovery.Resume(player);
    Check(recovery.Prepare(frame, now + 200ms) && !frame.jumpPressed, "Acknowledged jump repeated");
}

void DirectInputProgress()
{
    InputRecovery recovery;
    const TimePoint now{};
    // Reproduce the S22 guest receiving 20 Hz snapshots with the same input acknowledgement.
    for (Counter i = 0; i < 20; ++i) {
        Check(!recovery.DirectInputStalled(356, 235 + i, now + i * 50ms), "Premature relay request");
    }
    Check(!recovery.DirectInputStalled(356, 254, now + 1s), "Repeated frame counted as a new receipt");
    Check(recovery.DirectInputStalled(356, 255, now + 1020ms), "Unacknowledged direct stream undetected");
    Check(!recovery.DirectInputStalled(406, 256, now + 1050ms), "Acknowledgement did not clear stall");
    for (Counter i = 1; i <= 25; ++i) {
        Check(!recovery.DirectInputStalled(406, 256, now + 1050ms + i * 50ms), "Silent path counted as progress");
    }
    Check(!recovery.DirectInputStalled(406, 257, now + 2350ms), "Snapshot gap triggered relay");
    for (Counter i = 1; i <= 19; ++i) {
        Check(!recovery.DirectInputStalled(406, 257 + i, now + 2350ms + i * 50ms), "Timer was not reset");
    }
    Check(!recovery.DirectInputStalled(406, 282, now + 3600ms), "Input pause triggered relay");
    for (Counter i = 1; i <= 40; ++i) {
        Check(!recovery.DirectInputStalled(406 + i / 5, 282 + i, now + 3600ms + i * 50ms),
            "Progressing input stream triggered relay");
    }
}

void Sockets()
{
    RoomTransport host("127.0.0.1:5000"), guest("127.0.0.1:5000");
    const auto endpoint = host.Listen();
    Check(endpoint && !guest.ConnectDirect("0.0.0.0:1234") && !guest.ConnectDirect("192.168.1.1:5000") &&
        !guest.ConnectDirect("127.0.0.1:80/path"), "Bad listener or external address");
    const auto socket = guest.ConnectDirect(*endpoint);
    Check(socket, "No direct socket");
    SocketId incoming = 0;
    bool received = false;
    const auto deadline = std::chrono::steady_clock::now() + 5s;
    while (!received && std::chrono::steady_clock::now() < deadline) {
        for (const auto& event : guest.Poll()) {
            if (event.kind == NetworkEvent::Kind::Open) {
                Check(guest.Send(socket, R"({"type":"sample"})"), "Cannot write direct frame");
            }
        }
        for (const auto& event : host.Poll()) {
            if (event.kind == NetworkEvent::Kind::Message) {
                incoming = event.socket;
                received = event.data.at("type") == "sample";
            }
        }
        std::this_thread::sleep_for(2ms);
    }
    Check(received, "No real loopback delivery");
    host.Close(incoming);
    bool closed = false;
    while (!closed && std::chrono::steady_clock::now() < deadline) {
        for (const auto& event : guest.Poll()) {
            if (event.socket == socket && event.kind == NetworkEvent::Kind::Closed) {
                closed = true;
            }
        }
        std::this_thread::sleep_for(2ms);
    }
    Check(closed, "Direct disconnect missing");
    guest.CloseDirect();
    host.CloseDirect();
    const auto failed = guest.ConnectDirect(*endpoint);
    const auto timeout = std::chrono::steady_clock::now() + 5s;
    while (std::chrono::steady_clock::now() < timeout) {
        for (const auto& event : guest.Poll()) {
            if (event.socket == failed && event.kind == NetworkEvent::Kind::Closed) {
                return;
            }
        }
        std::this_thread::sleep_for(2ms);
    }
    throw std::runtime_error("Initial connection refusal missing");
}
}

int main()
{
    try {
        Routes();
        SnapshotTiming();
        Backlog();
        Chunks();
        Recovery();
        DirectInputProgress();
        Sockets();
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
