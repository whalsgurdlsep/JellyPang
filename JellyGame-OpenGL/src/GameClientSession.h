#pragma once

#include "GameSimulation.h"
#include "ScreenFlow.h"

#include <optional>

namespace StageFive {
struct GameClientFrame {
    std::optional<int> resultStars;
    bool footsteps = false;
    bool steppingMilk = false;
};

class GameClientSession {
public:
    GameClientSession(StageTwo::Game& game, std::uint32_t seed);
    void Restart();
    void Advance(Screen screen, bool acceptsGameInput, bool advanceWorld, double seconds, StageTwo::Input input,
        bool subdivideFrame = false);
    void AdvanceWorld(double seconds, const StageTwo::Input& input, bool suspendTimer = false);
    glm::vec3 CameraPosition() const;
    GameClientFrame ReadFrame(Screen screen) const;
    std::uint32_t Seed() const { return seed; }

private:
    void UpdateCamera(float seconds);

    StageTwo::Game& game;
    glm::vec3 cameraOffset, cameraPosition, cameraVelocity{};
    std::size_t placement;
    float smoothSeconds;
    std::uint32_t seed;
};
}
