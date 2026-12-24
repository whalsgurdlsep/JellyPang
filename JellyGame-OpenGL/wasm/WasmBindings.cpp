#include "GameCore.h"
#include "SingleGame.h"

#include <emscripten/emscripten.h>

#include <cstdint>
#include <limits>
#include <malloc.h>
#include <map>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>

namespace {
using namespace JellyCore;

enum class Error : int {
    InvalidHandle = -1, WrongState = -2, InvalidRequest = -3, LoadFailed = -4, RuntimeFailure = -5
};

struct Instance {
    // Jolt keeps a copy of the opener. The map node and its assets outlive the world.
    std::map<std::string, std::string> assets;
    std::string input, output;
    std::unique_ptr<GameCore> core;
    std::unique_ptr<SingleGame> single;

    StageAsset::ContentSource Content() const
    {
        return StageAsset::ContentSource([this](const auto& path) -> std::unique_ptr<std::istream> {
            const auto key = path.generic_u8string();
            const auto found = assets.find(key);
            if (found == assets.end()) {
                throw std::runtime_error("Missing content: " + key);
            }
            return std::make_unique<std::istringstream>(found->second, std::ios::in | std::ios::binary);
        });
    }

    Json Snapshot() const
    {
        return Encode(single ? single->Snapshot() : core->GetSnapshot());
    }

    int Fail(Error error, const char* detail)
    {
        output = detail;
        return static_cast<int>(error);
    }

    Json ConsumeEvents()
    {
        auto events = Json::array();
        for (const auto& event : single ? single->ConsumeEvents() : core->ConsumeEvents()) {
            events.push_back(Encode(event));
        }
        return events;
    }

    std::string ReadPlayerId() const
    {
        auto id = Json::parse(input).at("playerId").get<std::string>();
        if (id.empty()) {
            throw std::invalid_argument("Expected a non-empty player ID");
        }
        return id;
    }

    int Initialize()
    {
        if (core || single) {
            return Fail(Error::WrongState, "Reset before initializing another match");
        }
        const auto request = Json::parse(input);
        const auto& settings = request.at("config");
        const auto config = ReadConfig(settings);
        const auto& players = request.at("participants");
        if (config.mapVersion != "stage9" || config.rulesVersion != config.mode + "-1" ||
            !settings.at("limitSeconds").is_number() || !settings.at("fixedSeconds").is_number() ||
            !players.is_array() || players.empty()) {
            return Fail(Error::InvalidRequest, "Incompatible match configuration or roster");
        }
        // Publish only a fully initialized world. A failed load may be retried on this handle.
        auto next = std::make_unique<GameCore>();
        try {
            next->Initialize(Content(), config);
        } catch (const std::exception& error) {
            return Fail(Error::LoadFailed, error.what());
        }
        for (const auto& player : players) {
            if (!next->AddPlayer(player.at("id"), player.at("name"))) {
                return Fail(Error::InvalidRequest, "Invalid or duplicate participant");
            }
        }
        core = std::move(next);
        return 0;
    }
};

// A module runs on one JS thread. Handles are never recycled within the module.
std::map<int, Instance> instances;
int nextHandle = 1;

template<class Operation>
int Call(int handle, Operation operation)
{
    const auto it = instances.find(handle);
    if (it == instances.end()) {
        return static_cast<int>(Error::InvalidHandle);
    }
    auto& instance = it->second;
    instance.output.clear();
    try {
        return operation(instance);
    } catch (const Json::exception& error) {
        return instance.Fail(Error::InvalidRequest, error.what());
    } catch (const std::invalid_argument& error) {
        return instance.Fail(Error::InvalidRequest, error.what());
    } catch (const std::exception& error) {
        return instance.Fail(Error::RuntimeFailure, error.what());
    }
}

template<class Operation>
int ReadMatch(int handle, Operation operation)
{
    return Call(handle, [operation](Instance& instance) {
        if (!instance.single && (!instance.core || (!instance.core->IsPlaying() && !instance.core->IsEnded()))) {
            return instance.Fail(Error::WrongState, "No started match");
        }
        return operation(instance);
    });
}
}

extern "C" {
EMSCRIPTEN_KEEPALIVE int JellyApiVersion()
{
    return 1;
}

EMSCRIPTEN_KEEPALIVE int JellyCreate()
{
    if (nextHandle == std::numeric_limits<int>::max()) {
        return static_cast<int>(Error::RuntimeFailure);
    }
    instances.try_emplace(nextHandle);
    return nextHandle++;
}

EMSCRIPTEN_KEEPALIVE int JellyDestroy(int handle)
{
    return instances.erase(handle) ? 0 : static_cast<int>(Error::InvalidHandle);
}

EMSCRIPTEN_KEEPALIVE int JellyReset(int handle)
{
    return Call(handle, [](Instance& instance) {
        instance.core.reset();
        instance.single.reset();
        instance.input.clear();
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyReserve(int handle, int bytes)
{
    return Call(handle, [=](Instance& instance) {
        if (bytes <= 0 || bytes > 64 * 1024 * 1024) {
            return instance.Fail(Error::InvalidRequest, "Invalid upload length");
        }
        instance.input.resize(static_cast<std::size_t>(bytes));
        return static_cast<int>(reinterpret_cast<std::uintptr_t>(instance.input.data()));
    });
}

EMSCRIPTEN_KEEPALIVE int JellyPutAsset(int handle, int pathBytes)
{
    return Call(handle, [=](Instance& instance) {
        if (instance.core || instance.single) {
            return instance.Fail(Error::WrongState, "Cannot replace content of an active world");
        }
        const auto& input = instance.input;
        if (pathBytes <= 0 || static_cast<std::size_t>(pathBytes) >= input.size()) {
            return instance.Fail(Error::InvalidRequest, "Missing asset name or body");
        }
        const auto path = input.substr(0, pathBytes);
        if (path.front() == '/' || path.find_first_of("\\:") != std::string::npos ||
            path.find('\0') != std::string::npos || path.find("..") != std::string::npos) {
            return instance.Fail(Error::InvalidRequest, "Expected a relative asset path");
        }
        instance.assets.insert_or_assign(path, input.substr(pathBytes));
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyInitialize(int handle)
{
    return Call(handle, [](Instance& instance) {
        return instance.Initialize();
    });
}

EMSCRIPTEN_KEEPALIVE int JellyStartSingle(int handle, std::uint32_t seed)
{
    return Call(handle, [=](Instance& instance) {
        if (instance.core || instance.single) {
            return instance.Fail(Error::WrongState, "Reset before starting a single-player game");
        }
        try {
            instance.single = std::make_unique<SingleGame>(instance.Content(), seed);
        } catch (const std::exception& error) {
            return instance.Fail(Error::LoadFailed, error.what());
        }
        instance.output = Json{{"fixedSeconds", instance.single->FixedSeconds()}}.dump();
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyStepSingle(int handle, int ticks, double x, double y, int jump, int help)
{
    return Call(handle, [=](Instance& instance) {
        if (!instance.single || instance.single->Ended()) {
            return instance.Fail(Error::WrongState, "Expected a running single-player game");
        }
        if (ticks < 1 || ticks > 50 || !(x >= -1 && x <= 1 && y >= -1 && y <= 1) ||
            (jump != 0 && jump != 1) || (help != 0 && help != 1)) {
            return instance.Fail(Error::InvalidRequest, "Invalid single-player input");
        }
        StageTwo::Input input;
        input.axes = {float(x), float(y)};
        input.jump = jump != 0;
        int advanced = 0;
        while (advanced < ticks && instance.single->Step(input, help != 0)) {
            input.jump = false;
            ++advanced;
        }
        return advanced;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyStart(int handle)
{
    return Call(handle, [](Instance& instance) {
        if (!instance.core || !instance.core->StartMatch()) {
            return instance.Fail(Error::WrongState, "Expected an initialized match");
        }
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellySubmit(int handle)
{
    return Call(handle, [](Instance& instance) {
        if (!instance.core || !instance.core->IsPlaying()) {
            return instance.Fail(Error::WrongState, "Expected a running match");
        }
        const auto packet = Json::parse(instance.input);
        return instance.core->SubmitInput(packet.at("senderId"), ReadInput(packet)) ? 1 : 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyExpireMovement(int handle)
{
    return Call(handle, [](Instance& instance) {
        if (!instance.core || !instance.core->IsPlaying()) {
            return instance.Fail(Error::WrongState, "Expected a running match");
        }
        instance.core->ExpireMovement(instance.ReadPlayerId());
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyRemovePlayer(int handle)
{
    return Call(handle, [](Instance& instance) {
        if (!instance.core || !instance.core->IsPlaying()) {
            return instance.Fail(Error::WrongState, "Expected a running match");
        }
        return instance.core->RemovePlayer(instance.ReadPlayerId()) ? 1 : 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyStep(int handle, int ticks)
{
    return Call(handle, [=](Instance& instance) {
        if (!instance.core || !instance.core->IsPlaying()) {
            return instance.Fail(Error::WrongState, "Expected a running match");
        }
        if (ticks < 1 || ticks > 50) {
            return instance.Fail(Error::InvalidRequest, "Expected 1 to 50 fixed ticks");
        }
        int advanced = 0;
        while (advanced < ticks && instance.core->FixedUpdate()) {
            ++advanced;
        }
        return advanced;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyReadFrame(int handle)
{
    return ReadMatch(handle, [](Instance& instance) {
        Json frame;
        frame["snapshot"] = instance.Snapshot();
        frame["events"] = instance.ConsumeEvents();
        instance.output = frame.dump();
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyReadSnapshot(int handle)
{
    return ReadMatch(handle, [](Instance& instance) {
        instance.output = instance.Snapshot().dump();
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyReadEvents(int handle)
{
    return ReadMatch(handle, [](Instance& instance) {
        instance.output = instance.ConsumeEvents().dump();
        return 0;
    });
}

EMSCRIPTEN_KEEPALIVE int JellyIsEnded(int handle)
{
    return ReadMatch(handle, [](const Instance& instance) {
        return (instance.single ? instance.single->Ended() : instance.core->IsEnded()) ? 1 : 0;
    });
}

EMSCRIPTEN_KEEPALIVE const char* JellyOutput(int handle)
{
    const auto it = instances.find(handle);
    return it == instances.end() ? nullptr : it->second.output.data();
}

EMSCRIPTEN_KEEPALIVE int JellyOutputSize(int handle)
{
    const auto it = instances.find(handle);
    return it == instances.end() ? 0 : static_cast<int>(it->second.output.size());
}

EMSCRIPTEN_KEEPALIVE int JellyAllocatedBytes()
{
    return mallinfo().uordblks;
}
}
