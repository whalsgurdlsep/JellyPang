#include "ProbePhysics.h"

#include <Jolt/Jolt.h>
#include <Jolt/Core/Factory.h>
#include <Jolt/Core/TempAllocator.h>
#include <Jolt/Physics/Body/BodyCreationSettings.h>
#include <Jolt/Physics/Character/CharacterVirtual.h>
#include <Jolt/Physics/Collision/BroadPhase/BroadPhaseLayerInterfaceTable.h>
#include <Jolt/Physics/Collision/BroadPhase/ObjectVsBroadPhaseLayerFilterTable.h>
#include <Jolt/Physics/Collision/CollideShape.h>
#include <Jolt/Physics/Collision/CollisionCollectorImpl.h>
#include <Jolt/Physics/Collision/ObjectLayerPairFilterTable.h>
#include <Jolt/Physics/Collision/Shape/BoxShape.h>
#include <Jolt/Physics/Collision/Shape/CapsuleShape.h>
#include <Jolt/Physics/Collision/Shape/RotatedTranslatedShape.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/RegisterTypes.h>

#include <algorithm>
#include <stdexcept>

namespace {
class JoltScope {
public:
    JoltScope()
    {
        JPH::RegisterDefaultAllocator();
        JPH::Factory::sInstance = new JPH::Factory();
        JPH::RegisterTypes();
    }

    ~JoltScope()
    {
        JPH::UnregisterTypes();
        delete JPH::Factory::sInstance;
        JPH::Factory::sInstance = nullptr;
    }

    JoltScope(const JoltScope&) = delete;
    JoltScope& operator=(const JoltScope&) = delete;
};

class SensorFilter final : public JPH::BodyFilter {
public:
    explicit SensorFilter(JPH::BodyID sensor) : sensor(sensor) {}

    bool ShouldCollide(const JPH::BodyID& body) const override
    {
        return body == sensor;
    }

private:
    const JPH::BodyID sensor;
};
}

ProbePhysicsResult VerifyProbePhysics()
{
    using namespace JPH;
    const JoltScope jolt;
    TempAllocatorImpl allocator(4 * 1024 * 1024);
    ObjectLayerPairFilterTable pairs(1);
    pairs.EnableCollision(0, 0);
    BroadPhaseLayerInterfaceTable layers(1, 1);
    layers.MapObjectToBroadPhaseLayer(0, BroadPhaseLayer(0));
    const ObjectVsBroadPhaseLayerFilterTable filters(layers, 1, pairs, 1);
    PhysicsSystem physics;
    physics.Init(32, 0, 64, 64, layers, filters, pairs);

    auto& bodies = physics.GetBodyInterface();
    const auto makeBox = [&bodies](Vec3Arg halfExtent, RVec3Arg position, QuatArg rotation, bool sensor) {
        BodyCreationSettings body(new BoxShape(halfExtent), position, rotation, EMotionType::Static, 0);
        body.mIsSensor = sensor;
        const auto id = bodies.CreateAndAddBody(body, EActivation::DontActivate);
        if (id.IsInvalid()) {
            throw std::runtime_error("Unable to create Stage 7 physics fixture body");
        }
        return id;
    };
    makeBox(Vec3(8, 0.5f, 2), RVec3(3, -0.5f, 0), Quat::sIdentity(), false);
    makeBox(Vec3(0.45f, 0.125f, 1), RVec3(1.8f, 0.125f, 0), Quat::sIdentity(), false);
    makeBox(Vec3(1.0f, 0.20f, 1), RVec3(3.8f, 0.12f, 0), Quat::sRotation(Vec3::sAxisZ(), 0.24f), false);
    const auto sensor = makeBox(Vec3(0.42f, 0.25f, 0.75f), RVec3(6, 0.25f, 0), Quat::sIdentity(), true);
    physics.OptimizeBroadPhase();

    constexpr float radius = 0.30f;
    constexpr float halfCylinder = 0.50f;
    const auto capsule = RotatedTranslatedShapeSettings(Vec3(0, radius + halfCylinder, 0), Quat::sIdentity(),
        new CapsuleShape(halfCylinder, radius)).Create();
    if (capsule.HasError()) {
        throw std::runtime_error("Unable to create Stage 7 capsule");
    }
    CharacterVirtualSettings settings;
    settings.mShape = capsule.Get();
    settings.mMaxSlopeAngle = DegreesToRadians(45.0f);
    settings.mSupportingVolume = Plane(Vec3::sAxisY(), -radius);
    CharacterVirtual character(&settings, RVec3(0, 0.03f, 0), Quat::sIdentity(), &physics);
    CharacterVirtual::ExtendedUpdateSettings movement;
    movement.mWalkStairsStepUp = Vec3(0, 0.40f, 0);
    constexpr float stepSeconds = 0.02f;
    const Vec3 gravity(0, -9.81f, 0);
    const SensorFilter sensorFilter(sensor);
    ProbePhysicsResult result{};
    bool overlapping = false;
    for (int frame = 0; frame < 230; ++frame) {
        const auto ground = character.GetGroundState() == CharacterBase::EGroundState::OnGround;
        const auto y = ground ? character.GetGroundVelocity().GetY() : character.GetLinearVelocity().GetY();
        character.SetLinearVelocity(Vec3(1.75f, y, 0) + stepSeconds * gravity);
        character.ExtendedUpdate(stepSeconds, gravity, movement, {}, {}, {}, {}, allocator);
        const auto position = character.GetPosition();
        result.finalX = position.GetX();
        if (position.GetX() > 1.55f && position.GetX() < 2.05f) {
            result.stepHeight = std::max(result.stepHeight, position.GetY());
        }
        if (position.GetX() > 3.70f && position.GetX() < 4.45f) {
            result.rampHeight = std::max(result.rampHeight, position.GetY());
        }
        AnyHitCollisionCollector<CollideShapeCollector> contacts;
        physics.GetNarrowPhaseQuery().CollideShape(character.GetShape(), Vec3::sOne(),
            character.GetCenterOfMassTransform(), CollideShapeSettings{}, RVec3::sZero(), contacts, {}, {}, sensorFilter);
        const bool nowOverlapping = contacts.HadHit();
        result.triggerEnters += nowOverlapping && !overlapping;
        result.triggerExits += !nowOverlapping && overlapping;
        result.scaleContactFrames += nowOverlapping;
        overlapping = nowOverlapping;
    }
    return result;
}

