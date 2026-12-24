#include "GameSimulation.h"
#include "ProfileScope.h"

#include "UnitySpace.h"

#include <algorithm>
#include <cmath>
#include <utility>

namespace StageTwo {
namespace {
using namespace StageAsset;

glm::vec3 WorldVector(const Json& value)
{
    return UnitySpace::ConvertVector(Vec3(value));
}

float StepAxis(float current, float requested, float delta)
{
    if (current * requested < 0) {
        current = 0;
    }
    const float distance = requested - current;
    return current + std::clamp(distance, -3.0f * delta, 3.0f * delta);
}
}

using namespace StageAsset;

Game::Game(const std::filesystem::path& root, const Json& scene, std::uint32_t seed, EventSink report)
    : Game(ContentSource(root), scene, seed, std::move(report))
{
}

Game::Game(const ContentSource& content, const Json& scene, std::uint32_t seed, EventSink report)
    : scene(scene), report(std::move(report)), runtime(scene, seed, this->report),
      world(std::make_unique<PhysicsWorld>(content, scene, this->report, seed)),
      motor(MakeMotor(scene, WorldVector(scene.at("spawn")))), cameraRotation(Rotation(scene.at("cameraRotation")))
{
}

PlayerMotor MakeMotor(const Json& scene, glm::vec3 position)
{
    return PlayerMotor(position, UnitySpace::ConvertRotation(Rotation(scene.at("playerRotation"))),
        scene.at("playerGravity"), scene.at("terminalSpeed"), scene.at("rotateSpeed"));
}

void Game::PlacePlayer(glm::vec3 position)
{
    world->PlacePlayer(position);
    motor = MakeMotor(scene, position);
    ++placement;
}

void Game::PlaceAtScale()
{
    const auto center = WorldVector(scene.at("scaleTrigger").at("boundsCenter"));
    PlacePlayer(center + glm::vec3(0, 4, 0));
}

void Game::Restart(std::uint32_t seed)
{
    world->Restart(seed);
    const ProfileScope profile(ProfilePhase::SessionReset);
    runtime.Restart(seed);
    inputAxes = glm::vec2(0);
    fixedSteps = 0;
    PlacePlayer(WorldVector(scene.at("spawn")));
}

void Game::UpdateMovement(float delta, const Input& input)
{
    {
        const ProfileScope profile(ProfilePhase::GameMap);
        world->AdvanceMap(delta);
    }
    AdvanceMotor(motor, inputAxes, delta, input, cameraRotation, GetSession().GetState(), report,
        [&](glm::vec3 displacement) { return world->MovePlayer(displacement, delta); });
}

void AdvanceMotor(PlayerMotor& motor, glm::vec2& inputAxes, float delta, const Input& input,
    const glm::quat& cameraRotation, const Status& status, const EventSink& report,
    const std::function<MoveResult(glm::vec3)>& move)
{
    inputAxes = {StepAxis(inputAxes.x, input.axes.x, delta), StepAxis(inputAxes.y, input.axes.y, delta)};
    const auto before = motor.GetMode();
    motor.Update(delta, {inputAxes, input.jump}, cameraRotation, status.moveSpeed, status.jumpForce, move);
    if (report && before != motor.GetMode()) {
        constexpr std::array<std::string_view, 3> events{"Idle", "Move", "Jump"};
        report(events.at(static_cast<std::size_t>(motor.GetMode())), 0);
    }
}

void Game::SetPaused(bool value)
{
    runtime.SetPaused(value);
}

void Game::Advance(double seconds, const Input& input, bool suspendTimer,
    const std::function<void(float)>& lateUpdate)
{
    runtime.Advance(seconds, input, suspendTimer, [&](const FrameEvent& frame, bool playing) {
        const float delta = static_cast<float>(frame.deltaSeconds);
        switch (frame.phase) {
        case FramePhase::FixedUpdate: {
            const ProfileScope profile(ProfilePhase::PhysicsPrepare);
            const CpuWorkScope cpuWork("cpu_physics_prepare");
            world->PreparePhysics(delta);
            break;
        }
        case FramePhase::Physics: {
            const ProfileScope profile(ProfilePhase::PhysicsStep);
            const CpuWorkScope cpuWork("cpu_physics_step");
            world->Simulate(delta);
            AddCpuWorkCount(CpuWorkCounter::FixedSteps);
            ++fixedSteps;
            break;
        }
        case FramePhase::PhysicsEvents: {
            const ProfileScope profile(ProfilePhase::PhysicsContacts);
            const CpuWorkScope cpuWork("cpu_physics_contacts");
            world->DispatchContacts(delta, motor.GetRotation(), GetSession());
            break;
        }
        case FramePhase::Update:
            if (playing) {
                UpdateMovement(delta, input);
            }
            break;
        case FramePhase::LateUpdate:
            if (lateUpdate) {
                lateUpdate(delta);
            }
            break;
        case FramePhase::Ui:
        case FramePhase::Input:
            break;
        }
    }, [&](const Status& status) {
        world->SetPlayerScale(status.modelScale);
        world->SetScaleDepth(status.scaleDepth);
    });
}
}
