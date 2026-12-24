#pragma once

#include <glm/gtc/quaternion.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <optional>
#include <string_view>
#include <unordered_set>
#include <vector>

namespace StageTwo {
enum class ColorType { Red, Green, Blue, Cyan, Magenta, Yellow, White, Black, Temp, None };
enum class Outcome { Playing, Failing, Success, Failure };

struct ColorRule {
    int minPrimary = 0, primaryDifference = 0, minComposite = 0;
};

struct Rules {
    std::array<glm::ivec3, 10> effects{};
    std::array<ColorRule, 6> colors{};
    std::array<glm::ivec3, 6> goalColors{{{255, 0, 0}, {0, 255, 0}, {0, 0, 255},
        {0, 255, 255}, {255, 0, 255}, {255, 255, 0}}};
    std::vector<float> scales;
    glm::ivec3 initialView{255}, initialJudged{255};
    int maxImpurity = 0, maxDifference = 0, darkness = -20, growthCount = 5, scorePerJelly = 100, targetScore = 1000;
    float spawnScale = 2, baseMoveSpeed = 14, baseJumpForce = 10, jumpBonus = 5;
    float initialCameraSize = 9, baseCameraSize = 6.1f, cameraStep = 7;
    float scaleDepth = 1, scaleSpeed = 1.5f;
    double limitSeconds = 150, starSeconds = 120, growthSeconds = 1.5, shrinkSeconds = 2;
    double cameraGrowSeconds = 1.5, cameraShrinkSeconds = 2, failEventSeconds = 1.5;
};

struct Commands {
    bool setTarget = false, reset = false;
    int directLevel = 0;
};

struct Goal {
    ColorType color;
    int level;
};

struct Status {
    Outcome outcome = Outcome::Playing;
    ColorType targetType = ColorType::None;
    int targetLevel = 1, level = 1, score = 0, stars = 0, absorbedSinceGrowth = 0;
    bool scoreMission = false;
    glm::ivec3 systemColor{255}, renderedColor{255}, judgedColor{255};
    float modelScale = 2, cameraSize = 9, scaleDepth = 0, moveSpeed = 14, jumpForce = 10;
    double remaining = 150, failAnimationTime = 0;
};

using EventSink = std::function<void(std::string_view, std::size_t)>;

class Session {
public:
    Session(Rules rules, std::uint32_t seed, EventSink report = {});
    void Restart(std::uint32_t seed, std::optional<Goal> goal = {});
    void Respawn();
    void Absorb(ColorType type, std::size_t jelly = 0);
    void ContactScale(std::size_t collider, bool entered);
    bool DrinkMilk();
    void Update(double seconds, const Commands& commands, bool suspendTimer = false);
    void UpdateUnscaled(double seconds);
    ColorType Classify(glm::ivec3 color) const;
    const Status& GetState() const { return status; }
    const Rules& GetRules() const { return rules; }
    bool IsScaleBlending() const { return modelTween.active; }

private:
    struct Tween {
        float start = 0, end = 0;
        double seconds = 0, elapsed = 0;
        bool active = false;
        float Advance(double delta);
    };

    void BeginColor(glm::ivec3 target, double seconds);
    void BeginScaleChange();
    void SetDirectLevel(int level);
    void Emit(std::string_view event, std::size_t value = 0) const;

    Rules rules;
    EventSink report;
    Status status;
    std::unordered_set<std::size_t> scaleContacts;
    int scaleDirection = 0, directLevel = 0;
    std::deque<int> queuedScale;
    std::deque<std::pair<float, double>> queuedCamera;
    Tween colorTween, modelTween, cameraTween;
    glm::ivec3 colorStart{255}, colorEnd{255};
    bool colorCommitPending = false;
};

std::string_view ColorName(ColorType type);
}
