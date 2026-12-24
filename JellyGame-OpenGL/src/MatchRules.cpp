#include "MatchRules.h"

#include "GameRandom.h"
#include "UnitySpace.h"

#include <algorithm>
#include <cmath>
#include <random>
#include <utility>

namespace StageTwo {
namespace {
glm::ivec3 Saturate(glm::ivec3 color)
{
    return glm::clamp(color, glm::ivec3(0), glm::ivec3(255));
}
}

float Session::Tween::Advance(double delta)
{
    elapsed = std::min(elapsed + delta, seconds);
    active = elapsed < seconds;
    const float progress = seconds > 0 ? static_cast<float>(elapsed / seconds) : 1;
    return start + (end - start) * progress;
}

Session::Session(Rules rules, std::uint32_t seed, EventSink report)
    : rules(std::move(rules)), report(std::move(report))
{
    Restart(seed);
}

void Session::Restart(std::uint32_t seed, std::optional<Goal> goal)
{
    std::mt19937 random(seed);
    const auto color = GameRandom::Below(random, 6);
    const auto level = static_cast<int>(GameRandom::Below(random, 2)) + 4;
    const auto selected = goal.value_or(Goal{static_cast<ColorType>(color), level});
    status = {};
    status.targetType = selected.color;
    status.targetLevel = selected.level;
    status.systemColor = rules.initialView;
    status.renderedColor = rules.initialView;
    status.judgedColor = rules.initialJudged;
    status.modelScale = rules.spawnScale;
    status.cameraSize = rules.initialCameraSize;
    status.moveSpeed = rules.baseMoveSpeed;
    status.jumpForce = rules.baseJumpForce;
    status.remaining = rules.limitSeconds;
    scaleContacts.clear();
    queuedScale.clear();
    scaleDirection = 0;
    directLevel = 0;
    queuedCamera.clear();
    colorTween = {};
    colorCommitPending = false;
    modelTween = {};
    cameraTween = {};
    Emit("SessionStarted", seed);
}

void Session::Respawn()
{
    const auto previous = status;
    Session fresh(rules, 0);
    fresh.status.targetType = previous.targetType;
    fresh.status.targetLevel = previous.targetLevel;
    fresh.status.score = previous.score;
    fresh.status.scoreMission = previous.scoreMission;
    fresh.status.remaining = previous.remaining;
    fresh.report = std::move(report);
    *this = std::move(fresh);
}

ColorType Session::Classify(glm::ivec3 color) const
{
    for (int channel = 0; channel < 3; ++channel) {
        const auto& rule = rules.colors[channel];
        const int impurities = std::max(color[(channel + 1) % 3], color[(channel + 2) % 3]);
        if (color[channel] >= rule.minPrimary && color[channel] - impurities >= rule.primaryDifference &&
            impurities <= rules.maxImpurity) {
            return static_cast<ColorType>(channel);
        }
    }
    for (int excluded = 0; excluded < 3; ++excluded) {
        const int a = color[(excluded + 1) % 3], b = color[(excluded + 2) % 3];
        if (std::min(a, b) >= rules.colors[excluded + 3].minComposite &&
            std::abs(a - b) <= rules.maxDifference && color[excluded] <= rules.maxImpurity) {
            return static_cast<ColorType>(excluded + 3);
        }
    }
    return ColorType::None;
}

void Session::Emit(std::string_view event, std::size_t value) const
{
    if (report) {
        report(event, value);
    }
}

void Session::BeginColor(glm::ivec3 target, double seconds)
{
    colorStart = status.renderedColor;
    colorEnd = target;
    colorTween = {0, 1, seconds, 0, true};
    colorCommitPending = false;
}

void Session::Absorb(ColorType type, std::size_t jelly)
{
    if (status.outcome != Outcome::Playing) {
        return;
    }
    ++status.absorbedSinceGrowth;
    status.score += rules.scorePerJelly;
    status.scoreMission = status.score >= rules.targetScore;
    Emit("JellyAbsorbed", jelly);

    if (type == ColorType::White) {
        status.systemColor = status.judgedColor = glm::ivec3(255);
        BeginColor(glm::ivec3(255), 0.5);
    } else {
        status.systemColor = Saturate(status.systemColor + rules.effects.at(static_cast<std::size_t>(type)));
        const auto classified = Classify(status.systemColor);
        const auto target = classified == ColorType::None ? status.systemColor :
            rules.goalColors.at(static_cast<std::size_t>(classified));
        BeginColor(Saturate(target + glm::ivec3(rules.darkness)), 0.5);
    }
    if (status.absorbedSinceGrowth >= rules.growthCount) {
        status.absorbedSinceGrowth = 0;
        queuedScale.push_back(1);
        BeginScaleChange();
        queuedCamera.emplace_back(rules.cameraStep, rules.cameraGrowSeconds);
        status.jumpForce = rules.baseJumpForce + (status.level >= 3 ? rules.jumpBonus : 0);
    }
}

bool Session::DrinkMilk()
{
    if (status.level <= 1 || status.outcome != Outcome::Playing) {
        return false;
    }
    queuedScale.push_back(-1);
    BeginScaleChange();
    queuedCamera.emplace_back(-rules.cameraStep, rules.cameraShrinkSeconds);
    return true;
}

void Session::BeginScaleChange()
{
    while (!queuedScale.empty() && !modelTween.active) {
        const int direction = queuedScale.front();
        queuedScale.pop_front();
        const int next = status.level + direction;
        if (next < 1 || next > static_cast<int>(rules.scales.size())) {
            continue;
        }
        status.level = next;
        scaleDirection = direction;
        modelTween = {status.modelScale, rules.scales.at(status.level - 1),
            direction > 0 ? rules.growthSeconds : rules.shrinkSeconds, 0, true};
        Emit(direction > 0 ? "GrowthStarted" : "ShrinkStarted", status.level);
    }
}

void Session::SetDirectLevel(int level)
{
    const int previous = status.level;
    status.level = level;
    status.moveSpeed *= std::pow(1.2f, level - previous);
    status.jumpForce = rules.baseJumpForce + (level >= 3 ? rules.jumpBonus : 0);
    Emit("LevelChanged", level);
}

void Session::ContactScale(std::size_t collider, bool entered)
{
    const bool changed = entered ? scaleContacts.insert(collider).second : scaleContacts.erase(collider) != 0;
    if (changed) {
        Emit(entered ? "ScaleEnter" : "ScaleExit", collider);
    }
}

void Session::Update(double seconds, const Commands& commands, bool suspendTimer)
{
    if (status.outcome != Outcome::Playing) {
        return;
    }
    if (commands.reset) {
        status.absorbedSinceGrowth = 0;
        // The reference build writes level 1 before starting DecreaseScale, which then exits.
        status.level = 1;
        status.cameraSize = rules.baseCameraSize;
        BeginColor(rules.initialView, 0.25);
        Emit("ResetColorAndLevel");
    }
    if (commands.directLevel > 0 && commands.directLevel != status.level) {
        directLevel = std::clamp(commands.directLevel, 1, static_cast<int>(rules.scales.size()));
        modelTween = {status.modelScale, rules.scales.at(directLevel - 1), rules.growthSeconds, 0, true};
    }
    if (colorCommitPending) {
        // BlendColor yields after painting the last sample and publishes the judged color on resume.
        status.judgedColor = colorEnd;
        colorCommitPending = false;
        Emit("ColorCommitted", static_cast<std::size_t>(Classify(colorEnd)));
    }
    if (colorTween.active) {
        const float factor = colorTween.Advance(seconds);
        status.renderedColor = glm::ivec3(glm::round(glm::mix(glm::vec3(colorStart), glm::vec3(colorEnd), factor)));
        colorCommitPending = !colorTween.active;
    }
    if (modelTween.active) {
        status.modelScale = modelTween.Advance(seconds);
        if (!modelTween.active) {
            if (directLevel > 0) {
                SetDirectLevel(directLevel);
                directLevel = 0;
            } else if (scaleDirection != 0) {
                status.moveSpeed *= scaleDirection > 0 ? 1.2f : 1.0f / 1.2f;
                Emit(scaleDirection > 0 ? "GrowthFinished" : "ShrinkFinished", status.level);
            }
            scaleDirection = 0;
            BeginScaleChange();
        }
    }
    if (commands.setTarget) {
        status.judgedColor = rules.goalColors.at(static_cast<std::size_t>(status.targetType));
        status.level = status.targetLevel;
        Emit("TargetOverride");
    }

    const bool wasPressed = status.scaleDepth > rules.scaleDepth - 0.01f && !scaleContacts.empty();
    const float scaleDelta = rules.scaleSpeed * static_cast<float>(seconds);
    status.scaleDepth = scaleContacts.empty() ? std::max(0.0f, status.scaleDepth - scaleDelta) :
        std::min(rules.scaleDepth, status.scaleDepth + scaleDelta);
    if (status.scaleDepth > rules.scaleDepth - 0.01f && !scaleContacts.empty()) {
        if (!wasPressed) {
            Emit("ScalePressed");
        }
        if (Classify(status.judgedColor) == status.targetType && status.level == status.targetLevel) {
            const double elapsed = rules.limitSeconds - status.remaining;
            status.stars = elapsed <= rules.starSeconds ? 3 : 2;
            status.outcome = Outcome::Success;
            Emit("ClearJudgementMs", static_cast<std::size_t>(std::llround(elapsed * 1000.0)));
            Emit("SuccessResult", status.stars);
            return;
        }
    }
    if (suspendTimer) {
        return;
    }
    if (status.remaining <= 0) {
        status.outcome = Outcome::Failing;
        status.stars = 0;
        queuedCamera.clear();
        cameraTween = {status.cameraSize, status.cameraSize * 0.5f, 0.5, 0, true};
        Emit("FailureAnimationStarted");
    } else {
        status.remaining = std::max(0.0, status.remaining - seconds);
    }
}

void Session::UpdateUnscaled(double seconds)
{
    if (!cameraTween.active && !queuedCamera.empty()) {
        const auto [change, secondsForChange] = queuedCamera.front();
        cameraTween = {status.cameraSize, std::max(0.01f, status.cameraSize + change), secondsForChange, 0, true};
        queuedCamera.pop_front();
    }
    if (cameraTween.active) {
        status.cameraSize = cameraTween.Advance(seconds);
    }
    if (status.outcome == Outcome::Failing) {
        status.failAnimationTime += seconds;
        if (status.failAnimationTime >= rules.failEventSeconds) {
            status.failAnimationTime = rules.failEventSeconds;
            Emit("OnFailAnimationFinished", static_cast<std::size_t>(std::llround(status.failAnimationTime * 1000.0)));
            status.outcome = Outcome::Failure;
            Emit("FailureResult", 0);
        }
    }
}

std::string_view ColorName(ColorType type)
{
    constexpr std::array<std::string_view, 10> names{
        "RED", "GREEN", "BLUE", "CYAN", "MAGENTA", "YELLOW", "WHITE", "BLACK", "TEMP", "NONE"};
    return names.at(static_cast<std::size_t>(type));
}
}
