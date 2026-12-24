#pragma once

#include <algorithm>
#include <cstdint>
#include <stdexcept>

enum class FramePhase { Input, FixedUpdate, Physics, PhysicsEvents, Update, LateUpdate, Ui };

struct FrameEvent {
    FramePhase phase;
    std::uint64_t frame, fixedStep;
    double deltaSeconds, gameSeconds, uiSeconds;
};

class FrameClock {
public:
    FrameClock(double fixedSeconds, double maximumDeltaSeconds)
        : fixedSeconds(fixedSeconds), maximumDeltaSeconds(maximumDeltaSeconds)
    {
        if (!(fixedSeconds > 0.0 && maximumDeltaSeconds >= fixedSeconds)) {
            throw std::invalid_argument("Invalid fixed delta or maximum frame delta.");
        }
    }

    void Reset()
    {
        accumulator = gameSeconds = uiSeconds = 0;
        frame = fixedStep = 0;
    }

    template<typename Callback>
    void Advance(double realDeltaSeconds, double timeScale, Callback&& callback)
    {
        const double uiDelta = std::max(realDeltaSeconds, 0.0);
        const double gameDelta = std::min(uiDelta * std::max(timeScale, 0.0), maximumDeltaSeconds);
        ++frame;
        gameSeconds += gameDelta;
        uiSeconds += uiDelta;
        accumulator += gameDelta;

        const auto emit = [&](FramePhase phase, double delta) {
            callback(FrameEvent{phase, frame, fixedStep, delta, gameSeconds, uiSeconds});
        };
        emit(FramePhase::Input, uiDelta);
        while (gameDelta > 0.0 && accumulator + 1e-12 >= fixedSeconds) {
            accumulator = std::max(0.0, accumulator - fixedSeconds);
            ++fixedStep;
            emit(FramePhase::FixedUpdate, fixedSeconds);
            emit(FramePhase::Physics, fixedSeconds);
            emit(FramePhase::PhysicsEvents, fixedSeconds);
        }
        emit(FramePhase::Update, gameDelta);
        emit(FramePhase::LateUpdate, gameDelta);
        emit(FramePhase::Ui, uiDelta);
    }

private:
    double fixedSeconds, maximumDeltaSeconds;
    double accumulator = 0.0, gameSeconds = 0.0, uiSeconds = 0.0;
    std::uint64_t frame = 0, fixedStep = 0;
};
