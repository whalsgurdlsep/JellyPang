#include "RuntimeSession.h"

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace StageTwo {
namespace {
using namespace StageAsset;

glm::ivec3 Color32(const Json& color)
{
    return {color.at("r"), color.at("g"), color.at("b")};
}
}

Rules ReadRules(const Json& source)
{
    Rules rules;
    rules.scales = source.at("scales").get<std::vector<float>>();
    if (rules.scales.size() != 5 || std::any_of(rules.scales.begin(), rules.scales.end(), [](float scale) { return scale <= 0; })) {
        throw std::runtime_error("play.json: expected five positive original level scales.");
    }
    for (const auto& effect : source.at("effects")) {
        rules.effects.at(effect.at("type").get<std::size_t>()) = glm::ivec3(Vec3(effect.at("rgb")));
    }
    for (const auto& entry : source.at("colorRules")) {
        const auto type = entry.at("type").get<std::size_t>();
        rules.colors.at(type) = {entry.at("minPrimary"), entry.at("primaryDifference"), entry.at("minComposite")};
        rules.goalColors.at(type) = glm::ivec3(glm::round(glm::vec3(Color(entry.at("color"))) * 255.0f));
    }
    rules.initialView = Color32(source.at("initialView"));
    rules.initialJudged = Color32(source.at("initialJudged"));
    rules.maxImpurity = source.at("maxImpurity");
    rules.maxDifference = source.at("maxDifference");
    rules.darkness = source.at("darkness");
    rules.growthCount = source.at("growthCount");
    rules.scorePerJelly = source.at("scorePerJelly");
    rules.targetScore = source.at("targetScore");
    rules.spawnScale = source.at("playerScale");
    rules.baseMoveSpeed = source.at("moveSpeed");
    rules.baseJumpForce = source.at("jump");
    rules.jumpBonus = source.at("jumpBonus");
    rules.initialCameraSize = source.at("cameraSize");
    rules.baseCameraSize = source.at("baseSize");
    rules.cameraStep = source.at("cameraStep");
    rules.scaleDepth = source.at("scaleDepth");
    rules.scaleSpeed = source.at("scaleSpeed");
    rules.limitSeconds = source.at("limitSeconds");
    rules.starSeconds = source.at("starSeconds");
    rules.growthSeconds = source.at("growthSeconds");
    rules.shrinkSeconds = source.at("shrinkSeconds");
    rules.cameraGrowSeconds = source.at("cameraGrowSeconds");
    rules.cameraShrinkSeconds = source.at("cameraShrinkSeconds");
    const auto& fail = source.at("failure");
    if (fail.at("callback") != "OnFailAnimationFinished") {
        throw std::runtime_error("play.json: missing original failure callback.");
    }
    rules.failEventSeconds = fail.at("eventSeconds");
    return rules;
}

RuntimeSession::RuntimeSession(const Json& scene, std::uint32_t seed, EventSink report) try
    : RuntimeSession(ReadRules(scene), scene.at("fixedSeconds"), scene.at("maximumSeconds"), seed, std::move(report))
{
}
catch (const Json::exception& error) {
    throw std::runtime_error(std::string("play.json: ") + error.what());
}
catch (const std::logic_error& error) {
    throw std::runtime_error(std::string("play.json: ") + error.what());
}

RuntimeSession::RuntimeSession(Rules rules, double fixedSeconds, double maximumSeconds, std::uint32_t seed, EventSink report)
    : report(std::move(report)), clock(fixedSeconds, maximumSeconds), session(std::move(rules), seed, this->report)
{
}

void RuntimeSession::Restart(std::uint32_t seed)
{
    session.Restart(seed);
    clock.Reset();
    paused = false;
}

void RuntimeSession::SetPaused(bool value)
{
    if (paused != value && session.GetState().outcome == Outcome::Playing) {
        paused = value;
        if (report) {
            report(paused ? "Paused" : "Resumed", 0);
        }
    }
}

void RuntimeSession::Advance(double seconds, const Input& input, bool suspendTimer,
    const FrameHook& advanceWorld, const StatusHook& applyStatus)
{
    if (input.togglePause) {
        SetPaused(!paused);
    }
    const bool playing = !paused && session.GetState().outcome == Outcome::Playing;
    clock.Advance(seconds, playing ? 1.0 : 0.0, [&](const FrameEvent& frame) {
        if (advanceWorld) {
            advanceWorld(frame, playing);
        }
        if (frame.phase == FramePhase::Update && playing) {
            session.Update(frame.deltaSeconds, input.commands, suspendTimer);
            if (applyStatus) {
                applyStatus(session.GetState());
            }
        } else if (frame.phase == FramePhase::Ui) {
            session.UpdateUnscaled(frame.deltaSeconds);
        }
    });
}
}
