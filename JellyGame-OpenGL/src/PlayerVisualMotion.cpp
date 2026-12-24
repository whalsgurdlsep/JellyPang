#include "PlayerVisualMotion.h"
#include "ProfileScope.h"

#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace StageFour {
using namespace StageAsset;
using StageTwo::MoveMode;

PlayerVisualMotion::PlayerVisualMotion(const ContentSource& content, const Json& player, const Json& visual)
    : content(content), visual(visual), rest(content.LoadGeometry(std::filesystem::u8path(player.at("meshFile").get<std::string>()), "player")),
      cloth(rest, visual.at("cloth").at("distances").get<std::vector<float>>(),
          visual.at("cloth").at("damping"), visual.at("cloth").at("stretching"), visual.at("cloth").at("bending"),
          visual.at("cloth").at("rebuildFrames"))
{
}

const std::vector<Vertex>& PlayerVisualMotion::Update(MoveMode next, float delta, const glm::mat4& model, glm::vec3 gravity,
    bool scaling, bool paused)
{
    if (paused && !vertices.empty()) {
        return vertices;
    }
    const bool jumpTriggered = next == MoveMode::Jump && motorMode != MoveMode::Jump;
    motorMode = next;
    if (!jumpTriggered) {
        if (mode == MoveMode::Jump && time + delta < ExitTime(mode)) {
            next = MoveMode::Jump;
        } else if (next == MoveMode::Jump) {
            next = MoveMode::Idle;
        }
        if (mode == MoveMode::Move && next == MoveMode::Idle && !AtWalkExit(delta)) {
            next = MoveMode::Move;
        }
    }
    if (next != mode) {
        // Cross-fade the previous sampled pose when the controller changes clips.
        blendFrom = pose;
        transition = visual.contains("playerTransitions") ?
            visual.at("playerTransitions").at(static_cast<std::size_t>(mode)).at("blendSeconds").get<float>() : 0.25f;
        mode = next;
        time = 0;
    } else {
        time += delta;
    }
    const bool startingRebuild = wasScaling && !scaling;
    if (startingRebuild) {
        time = 0;
        blendFrom.clear();
    }
    wasScaling = scaling;
    const bool rebinding = startingRebuild || cloth.RebuildFrames() > 1;
    const auto& animation = visual.at(rebinding || mode == MoveMode::Idle ? "idle" :
        mode == MoveMode::Move ? "walk" : "jump");
    const bool loop = visual.contains("playerTransitions") ?
        visual.at("playerTransitions").at(static_cast<std::size_t>(mode)).at("looping").get<bool>() : mode != MoveMode::Jump;
    pose = Sample(animation, rebinding ? 0 : time, loop);
    if (!rebinding && time < transition && blendFrom.size() == pose.size()) {
        const CpuWorkScope blend("cpu_pose_crossfade");
        AddCpuWorkCount(CpuWorkCounter::PoseVertices, pose.size());
        const float mix = time / transition;
        for (std::size_t index = 0; index < pose.size(); ++index) {
            Interpolate(pose[index], blendFrom[index], pose[index], mix);
        }
    }
    vertices = cloth.Update(pose, delta, glm::inverse(glm::mat3(model)) * gravity, scaling, false);
    return vertices;
}

void PlayerVisualMotion::Reset()
{
    cloth.Reset();
    pose.clear();
    blendFrom.clear();
    vertices.clear();
    mode = motorMode = MoveMode::Idle;
    wasScaling = false;
    time = 0;
    transition = 0;
    failed = false;
}

void PlayerVisualMotion::DisableCloth()
{
    if (!failed) {
        cloth.Update(pose, 0, glm::vec3(0), false, true);
        failed = true;
    }
}

std::vector<Vertex> PlayerVisualMotion::SampleReference(const Json& comparison)
{
    const std::string clip = comparison.at("clip");
    const auto& animation = visual.at(clip.find("Jump") != std::string::npos ? "jump" : "idle");
    return Sample(animation, comparison.at("time"), false);
}

float PlayerVisualMotion::ExitTime(MoveMode selected) const
{
    return visual.contains("playerTransitions") ?
        visual.at("playerTransitions").at(static_cast<std::size_t>(selected)).at("exitSeconds").get<float>() : 0.0f;
}

bool PlayerVisualMotion::AtWalkExit(float delta) const
{
    const float exit = ExitTime(MoveMode::Move);
    if (exit <= 0) {
        return true;
    }
    const float duration = visual.at("walk").at("seconds");
    return std::floor((time - exit) / duration) != std::floor((time + delta - exit) / duration);
}

void PlayerVisualMotion::Interpolate(Vertex& result, const Vertex& from, const Vertex& to, float mix)
{
    result.position = glm::mix(from.position, to.position, mix);
    const auto normal = glm::mix(from.normal, to.normal, mix);
    if (glm::dot(normal, normal) > 1e-9f) {
        result.normal = glm::normalize(normal);
    }
    const glm::vec3 tangent = glm::mix(glm::vec3(from.tangent), glm::vec3(to.tangent), mix);
    if (glm::dot(tangent, tangent) > 1e-9f) {
        result.tangent = glm::vec4(glm::normalize(tangent), to.tangent.w);
    }
}

const Geometry& PlayerVisualMotion::Pose(const Json& frame, const std::string& id)
{
    const std::string file = frame;
    const auto found = frames.find(file);
    if (found != frames.end()) {
        return found->second;
    }
    return frames.emplace(file, content.LoadGeometry(std::filesystem::u8path(file), id)).first->second;
}

std::vector<Vertex> PlayerVisualMotion::Sample(const Json& animation, float seconds, bool loop)
{
    const CpuWorkScope cpuWork("cpu_pose_sample");
    const auto& sequence = animation.at("frames");
    const float duration = animation.at("seconds"), samples = animation.at("frequency");
    const float frame = (loop ? std::fmod(seconds, duration) : std::clamp(seconds, 0.0f, duration)) * samples;
    const auto firstIndex = std::min(sequence.size() - 1, static_cast<std::size_t>(frame));
    const auto secondIndex = std::min(sequence.size() - 1, firstIndex + 1);
    const auto& first = Pose(sequence.at(firstIndex), animation.at("clipId"));
    const auto& second = Pose(sequence.at(secondIndex), animation.at("clipId"));
    if (first.vertices.size() != rest.vertices.size() || second.vertices.size() != rest.vertices.size()) {
        throw std::runtime_error("Stage 4 player poses have inconsistent topology.");
    }
    auto result = first.vertices;
    if (secondIndex != firstIndex) {
        const CpuWorkScope interpolation("cpu_pose_interpolate");
        AddCpuWorkCount(CpuWorkCounter::PoseVertices, result.size());
        for (std::size_t index = 0; index < result.size(); ++index) {
            Interpolate(result[index], first.vertices[index], second.vertices[index], frame - firstIndex);
        }
    }
    return result;
}
}
