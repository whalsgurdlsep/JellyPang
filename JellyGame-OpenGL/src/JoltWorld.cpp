#include "PhysicsWorld.h"
#include "ProfileScope.h"

#include "GameRandom.h"
#include "JellyAgent.h"
#include "UnitySpace.h"
#include "WorldDefinition.h"

#include <Jolt/Jolt.h>
#include <Jolt/Core/Factory.h>
#include <Jolt/Core/JobSystemSingleThreaded.h>
#include <Jolt/Core/TempAllocator.h>
#include <Jolt/Geometry/AABox.h>
#include <Jolt/Physics/Body/BodyCreationSettings.h>
#include <Jolt/Physics/Body/BodyLock.h>
#include <Jolt/Physics/Character/CharacterVirtual.h>
#include <Jolt/Physics/Collision/BroadPhase/BroadPhaseLayerInterfaceTable.h>
#include <Jolt/Physics/Collision/BroadPhase/ObjectVsBroadPhaseLayerFilterTable.h>
#include <Jolt/Physics/Collision/CastResult.h>
#include <Jolt/Physics/Collision/CollisionCollectorImpl.h>
#include <Jolt/Physics/Collision/CollisionDispatch.h>
#include <Jolt/Physics/Collision/ObjectLayerPairFilterTable.h>
#include <Jolt/Physics/Collision/RayCast.h>
#include <Jolt/Physics/Collision/Shape/BoxShape.h>
#include <Jolt/Physics/Collision/Shape/CapsuleShape.h>
#include <Jolt/Physics/Collision/Shape/ConvexHullShape.h>
#include <Jolt/Physics/Collision/Shape/MeshShape.h>
#include <Jolt/Physics/Collision/Shape/SphereShape.h>
#include <Jolt/Physics/Collision/Shape/StaticCompoundShape.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/RegisterTypes.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <limits>
#include <map>
#include <set>
#include <stdexcept>
#include <tuple>
#include <utility>

namespace StageTwo {
namespace {
using namespace StageAsset;
using namespace StageThree;
namespace fs = std::filesystem;

constexpr JPH::ObjectLayer terrainLayer = 0;
constexpr JPH::ObjectLayer dynamicLayer = 1;
constexpr JPH::ObjectLayer absorptionLayer = 2;
constexpr unsigned layerCount = 3;

class JoltLibrary {
public:
    JoltLibrary()
    {
        JPH::RegisterDefaultAllocator();
        factory = std::make_unique<JPH::Factory>();
        JPH::Factory::sInstance = factory.get();
        JPH::RegisterTypes();
    }

    ~JoltLibrary()
    {
        JPH::UnregisterTypes();
        JPH::Factory::sInstance = nullptr;
    }

private:
    std::unique_ptr<JPH::Factory> factory;
};

const JoltLibrary& GetJoltLibrary()
{
    static const JoltLibrary library;
    return library;
}

JPH::Vec3 Jolt(glm::vec3 value)
{
    return {value.x, value.y, value.z};
}

JPH::Quat Jolt(glm::quat value)
{
    return {value.x, value.y, value.z, value.w};
}

glm::vec3 Glm(JPH::Vec3Arg value)
{
    return {value.GetX(), value.GetY(), value.GetZ()};
}

glm::quat Glm(JPH::QuatArg value)
{
    return {value.GetW(), value.GetX(), value.GetY(), value.GetZ()};
}

glm::vec3 WorldVector(const Json& value)
{
    return UnitySpace::ConvertVector(Vec3(value));
}

struct Pose {
    glm::vec3 position{};
    glm::quat rotation{1, 0, 0, 0};
};

using Shape = JPH::RefConst<JPH::Shape>;

struct WorldResources {
    using MeshKey = std::tuple<std::string, bool, std::array<std::uint32_t, 16>>;
    std::map<MeshKey, Shape> meshes;
    std::unique_ptr<Navigation> navigation;
};

struct ShapeGeometry {
    Shape geometry;
    Pose pose;
};

struct MovingActor {
    JPH::BodyID actor;
    Pose initial;
};

struct Character final : JPH::CharacterContactListener {
    void Observe(const JPH::CharacterContact& contact)
    {
        hits.insert(contact.mBodyB);
        hitCeiling |= contact.mContactNormal.GetY() < -0.5f;
    }

    void OnContactAdded(const JPH::CharacterVirtual* source, const JPH::CharacterContact& contact,
        JPH::CharacterContactSettings& settings) override
    {
        settings.mCanReceiveImpulses = false;
        if (moving && source == player.get()) {
            Observe(contact);
        }
    }

    void OnContactPersisted(const JPH::CharacterVirtual* source, const JPH::CharacterContact& contact,
        JPH::CharacterContactSettings& settings) override
    {
        OnContactAdded(source, contact, settings);
    }

    float scale = 1;
    bool onScale = false, supportedByScale = false, moving = false, hitCeiling = false;
    std::set<JPH::BodyID> hits;
    EventSink report;
    std::unique_ptr<JPH::CharacterVirtual> player;
};

struct Reservation {
    Jelly original;
    Pose pose;
    JPH::EMotionType motion;
    JPH::Vec3 angular;
};

struct JellyActor {
    std::unique_ptr<Reservation> reservation;
    JPH::BodyID actor;
    std::vector<ShapeGeometry> shapes;
    float speed = 30, duration = 0.6f;
    bool inScene = true;
    bool useChocolateBodyBounds = false;
    std::optional<Agent> agent;
    std::vector<std::size_t> fluids;
};

struct AgentNeighborCandidate {
    std::size_t index;
    AgentNeighbor neighbor;
};

struct MilkVolume {
    ShapeGeometry shape;
    MilkContact contact;
};

struct ChocolateVolume {
    ShapeGeometry shape;
    JPH::AABox bounds;
    FluidFlow flow;
    float y, viscosity;
};

struct PuddingVolume {
    ShapeGeometry shape;
    float duration, elapsed = -1;
    std::set<std::string> touching;
};

Shape RequireShape(JPH::ShapeSettings::ShapeResult result, const std::string& id)
{
    if (result.HasError()) {
        throw std::runtime_error("Jolt collider (" + id + "): " + result.GetError().c_str());
    }
    return result.Get();
}

JPH::Mat44 CenterOfMass(const ShapeGeometry& shape, float scale)
{
    return JPH::Mat44::sRotationTranslation(Jolt(shape.pose.rotation), Jolt(shape.pose.position))
        .PreTranslated(shape.geometry->GetCenterOfMass() * scale);
}

ShapeGeometry At(const ShapeGeometry& local, const Pose& pose)
{
    return {local.geometry, {pose.position + pose.rotation * local.pose.position, pose.rotation * local.pose.rotation}};
}

bool Overlaps(const ShapeGeometry& volume, const ShapeGeometry& other, float scale = 1, float separation = 0)
{
    JPH::AnyHitCollisionCollector<JPH::CollideShapeCollector> contacts;
    JPH::CollideShapeSettings settings;
    settings.mMaxSeparationDistance = separation;
    JPH::CollisionDispatch::sCollideShapeVsShape(other.geometry.GetPtr(), volume.geometry.GetPtr(),
        JPH::Vec3::sReplicate(scale), JPH::Vec3::sOne(), CenterOfMass(other, scale),
        CenterOfMass(volume, 1), {}, {}, settings, contacts);
    return contacts.HadHit();
}

class CharacterLayers final : public JPH::ObjectLayerFilter {
public:
    bool ShouldCollide(JPH::ObjectLayer layer) const override { return layer != absorptionLayer; }
};
}

struct PhysicsWorld::Impl {
    Impl(const ContentSource& content, const Json& source, EventSink report, std::uint32_t seed,
        std::unique_ptr<WorldResources> resources)
        : library(GetJoltLibrary()), allocator(16 * 1024 * 1024), jobs(2048),
          layers(layerCount, layerCount), pairs(layerCount),
          content(content), resources(std::move(resources)), report(std::move(report)), spawn(WorldVector(source.at("spawn"))),
          pushPower(source.at("pushPower")), random(seed)
    {
        for (unsigned index = 0; index < layerCount; ++index) {
            layers.MapObjectToBroadPhaseLayer(index, JPH::BroadPhaseLayer(static_cast<JPH::uint8>(index)));
        }
        pairs.EnableCollision(terrainLayer, dynamicLayer);
        pairs.EnableCollision(dynamicLayer, dynamicLayer);
        filters = std::make_unique<JPH::ObjectVsBroadPhaseLayerFilterTable>(layers, layerCount, pairs, layerCount);
        physics.Init(2048, 0, 16384, 8192, layers, *filters, pairs);
        physics.SetGravity(Jolt(WorldVector(source.at("gravity"))));
        LoadWorld(source.at("colliders"));
        if (source.value("wholeMap", false)) {
            LoadMap(source.at("map"));
        }
        {
            const ProfileScope profile(ProfilePhase::SpawnJellies);
            for (const auto& jelly : source.at("jellies")) {
                AddJelly(jelly);
            }
        }
        {
            const ProfileScope profile(ProfilePhase::OptimizeBroadPhase);
            physics.OptimizeBroadPhase();
        }
        scaleTrigger = MakeShape(source.at("scaleTrigger"), {}, true);
        const auto& mesh = source.at("playerMesh");
        const auto model = UnitySpace::MakeTransform(spawn,
            UnitySpace::ConvertRotation(Rotation(source.at("playerRotation"))), glm::vec3(1));
        playerTrigger = CookMesh(mesh, glm::inverse(model) * ModelMatrix(mesh.at("localToWorld")), true);
        const auto& config = source.at("playerCollider");
        originalScale = source.at("playerScale").get<float>();
        baseRadius = config.at("radius");
        baseHeight = config.at("height");
        stepOffset = config.at("step");
        skinWidth = config.at("skin");
        minimumMove = config.at("minimumMove");
        center = WorldVector(config.at("center"));
        slope = config.at("slope");
        auto& local = characters[""];
        local.report = this->report;
        CreatePlayer(local, spawn, originalScale);
    }

    void CreatePlayer(Character& character, glm::vec3 position, float playerScale)
    {
        const auto radius = baseRadius * playerScale;
        const auto halfCylinder = std::max(0.0f, (baseHeight * 0.5f - baseRadius) * playerScale);
        JPH::CharacterVirtualSettings config;
        config.mShape = RequireShape(JPH::CapsuleShapeSettings(halfCylinder, radius).Create(), "player capsule");
        config.mShapeOffset = Jolt(center * playerScale);
        config.mMaxSlopeAngle = glm::radians(std::min(slope, 89.9f));
        config.mSupportingVolume = JPH::Plane(JPH::Vec3::sAxisY(), radius * 0.5f);
        config.mCharacterPadding = skinWidth * playerScale;
        config.mPredictiveContactDistance = std::max(0.04f, config.mCharacterPadding);
        config.mMaxStrength = 0;
        config.mEnhancedInternalEdgeRemoval = true;
        character.player = std::make_unique<JPH::CharacterVirtual>(&config, Jolt(position), JPH::Quat::sIdentity(), &physics);
        character.player->SetListener(&character);
        character.scale = playerScale;
        character.hits.clear();
        character.hitCeiling = character.supportedByScale = false;
    }

    Shape CookMesh(const Json& source, const glm::mat4& transform, bool convex)
    {
        std::array<std::uint32_t, 16> matrixBits{};
        static_assert(sizeof(float) == sizeof(std::uint32_t));
        for (std::size_t column = 0; column < 4; ++column) {
            std::memcpy(matrixBits.data() + column * 4, &transform[column][0], 4 * sizeof(float));
        }
        auto key = WorldResources::MeshKey(source.at("meshFile").get<std::string>(), convex, matrixBits);
        const auto cached = resources->meshes.find(key);
        if (cached != resources->meshes.end()) {
            return cached->second;
        }
        return resources->meshes.emplace(std::move(key), BuildMesh(source, transform, convex)).first->second;
    }

    Shape BuildMesh(const Json& source, const glm::mat4& transform, bool convex)
    {
        const auto id = source.at("id").get<std::string>();
        auto mesh = [&] {
            const ProfileScope profile(ProfilePhase::ReadCollisionMesh);
            return content.LoadGeometry(fs::u8path(source.at("meshFile").get<std::string>()), id);
        }();
        const ProfileScope profile(ProfilePhase::CookCollisionMesh);
        if (convex) {
            JPH::Array<JPH::Vec3> points;
            points.reserve(mesh.vertices.size());
            for (const auto& vertex : mesh.vertices) {
                points.push_back(Jolt(glm::vec3(transform * glm::vec4(vertex.position, 1))));
            }
            return RequireShape(JPH::ConvexHullShapeSettings(points, 0.01f).Create(), id);
        }
        if (UnitySpace::ReversesWinding(transform)) {
            UnitySpace::ConvertTriangles(mesh.indices);
        }
        JPH::VertexList points;
        points.reserve(mesh.vertices.size());
        for (const auto& vertex : mesh.vertices) {
            const auto point = glm::vec3(transform * glm::vec4(vertex.position, 1));
            points.emplace_back(point.x, point.y, point.z);
        }
        JPH::IndexedTriangleList triangles;
        triangles.reserve(mesh.indices.size() / 3);
        for (std::size_t i = 0; i < mesh.indices.size(); i += 3) {
            triangles.emplace_back(mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2], 0);
        }
        return RequireShape(JPH::MeshShapeSettings(std::move(points), std::move(triangles)).Create(), id);
    }

    ShapeGeometry MakeShape(const Json& source, glm::vec3 actorOrigin, bool forceConvex = false)
    {
        const auto type = source.at("type").get<std::string>();
        const auto id = source.at("id").get<std::string>();
        const auto model = ModelMatrix(source.at("localToWorld"));
        const auto size = glm::abs(Vec3(source.at("worldScale")));
        const auto center = WorldVector(source.at("center"));
        ShapeGeometry result;
        result.pose.position = glm::vec3(model * glm::vec4(center, 1)) - actorOrigin;
        result.pose.rotation = glm::normalize(UnitySpace::ConvertRotation(Rotation(source.at("rotation"))));
        if (type == "BoxCollider") {
            const auto half = glm::max(Vec3(source.at("size")) * size * 0.5f, glm::vec3(0.002f));
            result.geometry = RequireShape(JPH::BoxShapeSettings(Jolt(half), std::min(0.01f,
                std::min({half.x, half.y, half.z}) * 0.5f)).Create(), id);
        } else if (type == "SphereCollider") {
            const float radius = source.at("radius");
            result.geometry = RequireShape(JPH::SphereShapeSettings(radius * std::max({size.x, size.y, size.z})).Create(), id);
        } else if (type == "CapsuleCollider") {
            const int axis = source.at("axis");
            if (axis < 0 || axis > 2) {
                throw std::runtime_error("Invalid capsule axis (" + id + ")");
            }
            const float radius = source.at("radius"), height = source.at("height");
            glm::vec3 vertical(0);
            vertical[axis] = 1;
            if (axis != 1) {
                result.pose.rotation *= glm::angleAxis(glm::half_pi<float>(), glm::cross(glm::vec3(0, 1, 0), vertical));
            }
            const float worldRadius = radius * std::max(size[(axis + 1) % 3], size[(axis + 2) % 3]);
            result.geometry = RequireShape(JPH::CapsuleShapeSettings(
                std::max(0.0f, height * size[axis] * 0.5f - worldRadius), worldRadius).Create(), id);
        } else if (type == "MeshCollider") {
            result.pose = {};
            result.geometry = CookMesh(source, glm::translate(glm::mat4(1), -actorOrigin) * model,
                forceConvex || source.at("convex").get<bool>());
        } else {
            throw std::runtime_error("Unsupported collider " + type + " (" + id + ")");
        }
        return result;
    }

    JPH::BodyID MakeBody(const std::vector<ShapeGeometry>& shapes, Pose pose, JPH::EMotionType motion,
        JPH::ObjectLayer layer, float mass, const std::string& id)
    {
        using namespace JPH;
        const auto& first = shapes.at(0);
        const bool single = shapes.size() == 1;
        Shape shape = first.geometry;
        if (!single) {
            StaticCompoundShapeSettings compound;
            for (const auto& child : shapes) {
                compound.AddShape(Jolt(child.pose.position), Jolt(child.pose.rotation), child.geometry.GetPtr());
            }
            shape = RequireShape(compound.Create(), id);
        } else {
            pose = At(first, pose).pose;
        }

        BodyCreationSettings settings(shape.GetPtr(), Jolt(pose.position), Jolt(pose.rotation), motion, layer);
        settings.mFriction = 0.6f;
        settings.mNumVelocityStepsOverride = 6;
        settings.mNumPositionStepsOverride = 1;
        if (mass > 0) {
            settings.mAllowDynamicOrKinematic = true;
            settings.mOverrideMassProperties = EOverrideMassProperties::CalculateInertia;
            settings.mMassPropertiesOverride.mMass = mass;
        }
        const ProfileScope profile(ProfilePhase::CreateBody);
        const auto actor = Bodies().CreateAndAddBody(settings,
            motion == EMotionType::Dynamic ? EActivation::Activate : EActivation::DontActivate);
        if (actor.IsInvalid()) {
            throw std::runtime_error("Unable to create Jolt body (" + id + ")");
        }
        if (single) {
            offsets.emplace(actor, first.pose);
        }
        return actor;
    }

    void LoadWorld(const Json& colliders)
    {
        const ProfileScope profile(ProfilePhase::LoadColliders);
        using namespace JPH;
        struct Group {
            glm::vec3 origin;
            float mass;
            std::vector<ShapeGeometry> shapes;
            std::vector<std::string> ids;
        };
        std::map<std::string, Group> dynamic;
        for (const auto& source : colliders) {
            const auto id = source.at("id").get<std::string>();
            const auto bodyId = source.at("bodyId").get<std::string>();
            const auto origin = glm::vec3(ModelMatrix(source.at("localToWorld"))[3]);
            if (!bodyId.empty()) {
                auto& group = dynamic.try_emplace(bodyId, Group{origin, source.at("mass"), {}, {}}).first->second;
                group.shapes.push_back(MakeShape(source, group.origin, true));
                group.ids.push_back(id);
                continue;
            }
            const auto shape = MakeShape(source, origin);
            const bool scale = source.at("scale");
            const auto actor = MakeBody({shape}, {origin}, scale ? EMotionType::Kinematic : EMotionType::Static,
                terrainLayer, 0, id);
            worldShapes.emplace(id, std::make_pair(actor, shape));
            if (scale) {
                scaleBodies.push_back({actor, {origin}});
                scaleActors.insert(actor);
            }
        }
        for (const auto& [id, group] : dynamic) {
            const auto actor = MakeBody(group.shapes, {group.origin}, EMotionType::Dynamic, dynamicLayer, group.mass, id);
            moving.emplace(id, MovingActor{actor, {group.origin}});
            pushables.insert(actor);
            for (std::size_t index = 0; index < group.ids.size(); ++index) {
                worldShapes.emplace(group.ids[index], std::make_pair(actor, group.shapes[index]));
            }
        }
    }

    JPH::BodyInterface& Bodies() { return physics.GetBodyInterface(); }
    const JPH::BodyInterface& Bodies() const { return physics.GetBodyInterface(); }

    Pose ReadPose(JPH::BodyID actor) const
    {
        JPH::RVec3 position;
        JPH::Quat rotation;
        Bodies().GetPositionAndRotation(actor, position, rotation);
        const auto found = offsets.find(actor);
        if (found != offsets.end()) {
            rotation = rotation * Jolt(glm::conjugate(found->second.rotation));
            position -= rotation * Jolt(found->second.position);
        }
        return {Glm(position), Glm(rotation)};
    }

    void PlaceBody(JPH::BodyID actor, const Pose& root)
    {
        const auto found = offsets.find(actor);
        const auto pose = found == offsets.end() ? root : At({{}, found->second}, root).pose;
        Bodies().SetPositionAndRotation(actor, Jolt(pose.position), Jolt(pose.rotation), JPH::EActivation::DontActivate);
    }

    void MoveBody(JPH::BodyID actor, const Pose& root, float seconds)
    {
        const auto found = offsets.find(actor);
        const auto pose = found == offsets.end() ? root : At({{}, found->second}, root).pose;
        Bodies().MoveKinematic(actor, Jolt(pose.position), Jolt(pose.rotation), seconds);
    }

    void DisableGravity(JPH::BodyID actor, float viscosity)
    {
        using namespace JPH;
        Bodies().SetMotionType(actor, EMotionType::Dynamic, EActivation::Activate);
        Bodies().SetGravityFactor(actor, 0);
        SetDamping(actor, viscosity);
    }

    void SetDamping(JPH::BodyID actor, float viscosity)
    {
        JPH::BodyLockWrite lock(physics.GetBodyLockInterface(), actor);
        if (lock.Succeeded()) {
            auto* motion = lock.GetBody().GetMotionProperties();
            motion->SetLinearDamping(viscosity);
            motion->SetAngularDamping(viscosity);
        }
    }

    void StartAbsorption(std::size_t index, const std::string& id)
    {
        auto& jelly = jellies[index];
        auto& entry = jellyActors[index];
        if (!entry.inScene || jelly.absorbing || jelly.consumed) {
            return;
        }
        const auto actor = entry.actor;
        if (!id.empty()) {
            entry.reservation = std::make_unique<Reservation>(Reservation{
                jelly, ReadPose(actor), Bodies().GetMotionType(actor), Bodies().GetAngularVelocity(actor)});
        }
        jelly.Begin(id);
        DisableGravity(actor, 0.05f);
        Bodies().SetLinearAndAngularVelocity(actor, JPH::Vec3::sZero(), JPH::Vec3::sZero());
        Bodies().SetObjectLayer(actor, absorptionLayer);
        const auto& notify = characters.at(id).report;
        if (notify) {
            notify("AbsorptionStarted", index);
        }
    }

    void CancelAbsorption(std::size_t index)
    {
        auto& entry = jellyActors[index];
        auto saved = std::move(entry.reservation);
        auto& jelly = jellies[index];
        jelly = std::move(saved->original);
        const auto actor = entry.actor;
        Bodies().SetObjectLayer(actor, dynamicLayer);
        Bodies().SetGravityFactor(actor, jelly.gravityEnabled ? 1.0f : 0.0f);
        SetDamping(actor, entry.fluids.empty() ? 0.05f : chocolate[entry.fluids.front()].viscosity);
        Bodies().SetMotionType(actor, saved->motion, JPH::EActivation::Activate);
        PlaceBody(actor, saved->pose);
        Bodies().SetLinearAndAngularVelocity(actor, Jolt(jelly.velocity), saved->angular);
    }

    void AddJelly(const Json& source, std::optional<glm::vec3> placement = {}, int visualTemplate = -1)
    {
        Jelly jelly;
        jelly.id = placement ? "spawn-" + std::to_string(jellies.size()) : source.at("id").get<std::string>();
        jelly.type = static_cast<ColorType>(source.at("type").get<int>());
        const auto authored = WorldVector(source.at("position"));
        jelly.position = placement.value_or(authored);
        jelly.visualTemplate = visualTemplate;
        jelly.aiEnabled = source.at("hasAi").get<bool>();
        JellyActor entry;
        entry.speed = source.at("speed");
        entry.duration = source.at("duration");
        for (const auto& collider : source.at("colliders")) {
            entry.shapes.push_back(MakeShape(collider, authored, true));
        }
        // A single shape at the actor origin uses the same pose in the body and in the trigger query.
        entry.useChocolateBodyBounds = entry.shapes.size() == 1 &&
            entry.shapes.front().pose.position == glm::vec3(0) &&
            entry.shapes.front().pose.rotation == glm::quat(1, 0, 0, 0);
        entry.actor = MakeBody(entry.shapes, {jelly.position}, jelly.aiEnabled ? JPH::EMotionType::Kinematic :
            JPH::EMotionType::Dynamic, dynamicLayer, source.at("mass"), source.at("id"));
        if (navigation && source.at("agent").at("kind") != "") {
            entry.agent.emplace(source.at("agent"), UnitySpace::ConvertRotation(Rotation(source.at("rotation"))), random);
            const bool bound = entry.agent->Bind(*navigation, jelly.position);
            if (report) {
                report(bound ? "AgentBound" : "AgentOffMesh", jellies.size());
            }
        }
        jellyIndices.emplace(entry.actor, jellies.size());
        jellies.push_back(std::move(jelly));
        jellyActors.push_back(std::move(entry));
    }

    void ChocolateContacts(Jelly& jelly, JellyActor& entry, std::size_t index)
    {
        std::optional<JPH::AABox> bounds;
        if (entry.useChocolateBodyBounds) {
            const JPH::BodyLockRead lock(physics.GetBodyLockInterface(), entry.actor);
            if (lock.Succeeded()) {
                bounds = lock.GetBody().GetWorldSpaceBounds();
            }
        }
        std::vector<std::size_t> contacts;
        std::optional<Pose> pose;
        for (std::size_t volume = 0; volume < chocolate.size(); ++volume) {
            if (bounds && !bounds->Overlaps(chocolate[volume].bounds)) {
                continue;
            }
            if (!pose) {
                pose = ReadPose(entry.actor);
            }
            if (std::any_of(entry.shapes.begin(), entry.shapes.end(), [&](const auto& shape) {
                    return Overlaps(chocolate[volume].shape, At(shape, *pose));
                })) {
                contacts.push_back(volume);
            }
        }
        if (!contacts.empty() && entry.fluids.empty()) {
            jelly.aiEnabled = false;
            jelly.walking = false;
            jelly.gravityEnabled = false;
            DisableGravity(entry.actor, chocolate[contacts.front()].viscosity);
            if (report) {
                report("ChocolateEnter", index);
            }
        } else if (contacts.empty() && !entry.fluids.empty()) {
            SetDamping(entry.actor, 0.05f);
            jelly.gravityEnabled = true;
            Bodies().SetGravityFactor(entry.actor, 1);
            if (report) {
                report("ChocolateExit", index);
            }
        }
        entry.fluids = std::move(contacts);
    }

    float Mass(JPH::BodyID actor) const
    {
        JPH::BodyLockRead lock(physics.GetBodyLockInterface(), actor);
        return lock.Succeeded() ? 1 / lock.GetBody().GetMotionProperties()->GetInverseMass() : 0;
    }
    void LoadMap(const Json& source)
    {
        const ProfileScope profile(ProfilePhase::LoadMap);
        {
            const ProfileScope navigationProfile(ProfilePhase::BuildNavigation);
            if (resources->navigation) {
                resources->navigation->ResetQuery();
            } else {
                resources->navigation = std::make_unique<Navigation>(source);
            }
            navigation = resources->navigation.get();
        }
        templates = &source.at("templates");
        for (const auto& item : source.at("milk")) {
            for (const auto& id : item.at("hiddenRenderers")) {
                milkRenderers.emplace(id, milk.size());
            }
            milk.push_back({MakeShape(item.at("collider"), {}, true), MilkContact(item.at("respawnSeconds"))});
        }
        for (const auto& item : source.at("chocolate")) {
            auto shape = MakeShape(item.at("collider"), {}, true);
            auto bounds = shape.geometry->GetWorldSpaceBounds(CenterOfMass(shape, 1), JPH::Vec3::sOne());
            // Keep near-boundary pairs for the exact query after world-space transforms round.
            const auto magnitude = JPH::Vec3::sMax(bounds.mMin.Abs(), bounds.mMax.Abs());
            bounds.ExpandBy(JPH::Vec3::sReplicate(JPH::cDefaultCollisionTolerance) +
                magnitude * (8 * std::numeric_limits<float>::epsilon()));
            chocolate.push_back({std::move(shape), bounds,
                ReadFluidFlow(item, random), item.at("surfaceY"), item.at("viscosity")});
        }
        for (const auto& item : source.at("pudding")) {
            puddingRenderers.emplace(item.at("rendererId"), pudding.size());
            pudding.push_back({MakeShape(item.at("collider"), {}, true), item.at("motion").at("seconds")});
        }
        // Cook every selectable shape before declaring the map ready. Some meshes are
        // otherwise first opened well into a match, after the asset upload has closed.
        std::set<std::size_t> preparedTemplates;
        for (const auto& item : source.at("machines")) {
            for (const auto& choice : item.at("choices")) {
                const auto index = choice.at("index").get<std::size_t>();
                if (preparedTemplates.insert(index).second) {
                    const auto& jelly = templates->at(index);
                    const auto origin = WorldVector(jelly.at("position"));
                    for (const auto& collider : jelly.at("colliders")) {
                        MakeShape(collider, origin, true);
                    }
                }
            }
            for (const auto& id : item.at("rendererIds")) {
                rotorRenderers.emplace(id, machines.size());
            }
            machines.emplace_back(item);
        }
    }

    void PrepareAgentNeighborCandidates()
    {
        const CpuWorkScope cpuWork("cpu_ai_neighbor_prepare");
        // Preserve the traversal order used by avoidance's floating-point accumulation.
        aiNeighborCandidates.clear();
        for (std::size_t index = 0; index < jellies.size(); ++index) {
            const auto& jelly = jellies[index];
            const auto& agent = jellyActors[index].agent;
            if (jelly.aiEnabled && agent) {
                aiNeighborCandidates.push_back({index, {jelly.position, agent->Radius(), agent->Priority()}});
            }
        }
    }

    void MoveAgent(Jelly& jelly, JellyActor& entry, std::size_t index, float seconds)
    {
        if (!jelly.aiEnabled || !entry.agent || !entry.agent->IsBound()) {
            return;
        }
        const auto motion = [&] {
            const CpuWorkScope cpuWork("cpu_jelly_ai");
            AddCpuWorkCount(CpuWorkCounter::JellyAiUpdates);
            agentNeighbors.clear();
            {
                const CpuWorkScope neighborScan("cpu_ai_neighbor_scan");
                AddCpuWorkCount(CpuWorkCounter::JellyNeighborChecks, aiNeighborCandidates.size());
                for (const auto& candidate : aiNeighborCandidates) {
                    if (candidate.index == index) {
                        continue;
                    }
                    const auto separation = jelly.position - candidate.neighbor.position;
                    if (glm::dot(separation, separation) < 36) {
                        agentNeighbors.push_back(candidate.neighbor);
                    }
                }
            }
            return entry.agent->Advance(*navigation, seconds, agentNeighbors, random);
        }();
        MoveBody(entry.actor, {motion.position, motion.rotation}, seconds);
        if (motion.walking) {
            jelly.walkTime = jelly.walking ? jelly.walkTime + seconds : 0;
        }
        jelly.walking = motion.walking;
        if (report && motion.started) {
            report(entry.agent->IsPatrol() ? "PatrolDeparted" : "WanderDeparted", index);
        }
        if (report && motion.arrived) {
            report(entry.agent->IsPatrol() ? "PatrolWaiting" : "WanderWaiting", index);
        }
    }

    void PlayerMapContacts(const std::string& id, const ShapeGeometry& playerMesh, float scale, Session& game)
    {
        const auto& notify = characters.at(id).report;
        for (std::size_t index = 0; index < milk.size(); ++index) {
            auto& volume = milk[index];
            const auto event = volume.contact.Touch(volume.contact.IsVisible() &&
                Overlaps(volume.shape, playerMesh, scale), game.GetState().level > 1, id);
            if (event == MilkEvent::Consumed) {
                game.DrinkMilk();
                if (notify) {
                    notify("MilkHidden", index);
                }
            } else if (notify && event != MilkEvent::None) {
                notify(event == MilkEvent::Entered ? "MilkStepEnter" : "MilkStepExit", index);
            }
        }
        for (std::size_t index = 0; index < pudding.size(); ++index) {
            auto& volume = pudding[index];
            const bool overlaps = Overlaps(volume.shape, playerMesh, scale);
            if (overlaps && volume.touching.insert(id).second) {
                volume.elapsed = 0;
                if (notify) {
                    notify("PuddingWiggle", index);
                }
            }
            if (!overlaps) {
                volume.touching.erase(id);
            }
        }
    }


    const JoltLibrary& library;
    JPH::TempAllocatorImplWithMallocFallback allocator;
    JPH::JobSystemSingleThreaded jobs;
    JPH::BroadPhaseLayerInterfaceTable layers;
    JPH::ObjectLayerPairFilterTable pairs;
    std::unique_ptr<JPH::ObjectVsBroadPhaseLayerFilterTable> filters;
    JPH::PhysicsSystem physics;
    ContentSource content;
    std::unique_ptr<WorldResources> resources;
    EventSink report;
    glm::vec3 spawn, center{};
    float pushPower, originalScale = 1, baseRadius = 0, baseHeight = 0;
    float stepOffset = 0, skinWidth = 0, minimumMove = 0, slope = 0, scaleDepth = 0;
    std::map<int, JPH::BodyID> tiles;
    std::map<std::string, Character> characters;
    std::map<std::size_t, std::set<std::string>> candidates;
    Shape playerTrigger;
    ShapeGeometry scaleTrigger;
    std::vector<MovingActor> scaleBodies;
    std::map<std::string, MovingActor> moving;
    std::set<JPH::BodyID> scaleActors, pushables;
    std::map<JPH::BodyID, Pose> offsets;
    std::map<JPH::BodyID, std::size_t> jellyIndices;
    std::map<std::string, std::pair<JPH::BodyID, ShapeGeometry>> worldShapes;
    std::vector<Jelly> jellies;
    std::vector<JellyActor> jellyActors;
    std::vector<AgentNeighborCandidate> aiNeighborCandidates;
    std::vector<AgentNeighbor> agentNeighbors;
    std::mt19937 random;
    Navigation* navigation = nullptr;
    const Json* templates = nullptr;
    std::vector<MilkVolume> milk;
    std::vector<ChocolateVolume> chocolate;
    std::vector<PuddingVolume> pudding;
    std::vector<MapMachine> machines;
    std::map<std::string, std::size_t> milkRenderers, puddingRenderers, rotorRenderers;
};

PhysicsWorld::PhysicsWorld(const fs::path& root, const Json& scene, EventSink report, std::uint32_t seed)
    : PhysicsWorld(ContentSource(root), scene, std::move(report), seed)
{
}

PhysicsWorld::PhysicsWorld(const ContentSource& content, const Json& scene, EventSink report, std::uint32_t seed)
    : content(content), source(scene), report(std::move(report)),
      impl(std::make_unique<Impl>(content, scene, this->report, seed, std::make_unique<WorldResources>()))
{
    // The first round can use the constructed world without calling Game::Restart().
    PlacePlayer(impl->spawn);
}

PhysicsWorld::~PhysicsWorld() = default;

void PhysicsWorld::Restart(std::uint32_t seed)
{
    // Resource keys are scoped to this world's content and scene. Rebuild all actors, contacts and queries.
    auto resources = impl ? std::move(impl->resources) : std::make_unique<WorldResources>();
    {
        const ProfileScope profile(ProfilePhase::WorldRelease);
        impl.reset();
    }
    const ProfileScope profile(ProfilePhase::WorldCreate);
    impl = std::make_unique<Impl>(content, source, report, seed, std::move(resources));
}

bool PhysicsWorld::AddPlayer(const std::string& id, EventSink events)
{
    if (id.empty() || impl->characters.count(id)) {
        return false;
    }
    auto& character = impl->characters[id];
    character.report = std::move(events);
    try {
        impl->CreatePlayer(character, impl->spawn, impl->originalScale);
    } catch (...) {
        impl->characters.erase(id);
        throw;
    }
    impl->characters.erase("");
    return true;
}

bool PhysicsWorld::RemovePlayer(const std::string& id)
{
    if (id.empty() || !impl->characters.count(id)) {
        return false;
    }
    for (auto& [index, ids] : impl->candidates) {
        ids.erase(id);
    }
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        const auto& jelly = impl->jellies[index];
        if (jelly.absorbing && jelly.targetPlayerId == id) {
            impl->CancelAbsorption(index);
        }
    }
    for (auto& volume : impl->milk) {
        volume.contact.Forget(id);
    }
    for (auto& volume : impl->pudding) {
        volume.touching.erase(id);
    }
    impl->characters.erase(id);
    return true;
}

void PhysicsWorld::DiscardCandidates()
{
    impl->candidates.clear();
}

void PhysicsWorld::SetTile(int id, glm::vec3 center, bool enabled)
{
    auto& bodies = impl->Bodies();
    const auto found = impl->tiles.find(id);
    if (found == impl->tiles.end()) {
        const auto shape = RequireShape(JPH::BoxShapeSettings(JPH::Vec3(5, 0.5f, 5)).Create(), "survival tile");
        const auto actor = impl->MakeBody({ShapeGeometry{shape, {}}}, {center - glm::vec3(0, 0.5f, 0)},
            JPH::EMotionType::Static, terrainLayer, 0, "survival tile");
        impl->tiles.emplace(id, actor);
        if (!enabled) {
            bodies.RemoveBody(actor);
        }
    } else if (enabled != bodies.IsAdded(found->second)) {
        if (enabled) {
            bodies.AddBody(found->second, JPH::EActivation::DontActivate);
        } else {
            bodies.RemoveBody(found->second);
        }
    }
}

bool PhysicsWorld::TileEnabled(int id) const
{
    return impl->Bodies().IsAdded(impl->tiles.at(id));
}

void PhysicsWorld::ResolveAbsorptions()
{
    // Trial rule: shortest distance after movement, then the stable player ID.
    for (const auto& [index, ids] : impl->candidates) {
        std::optional<std::pair<float, std::string>> winner;
        for (const auto& id : ids) {
            const auto delta = PlayerPosition(id) - impl->jellies.at(index).position;
            const auto candidate = std::make_pair(glm::dot(delta, delta), id);
            if (!winner || candidate < *winner) {
                winner = candidate;
            }
        }
        if (winner) {
            impl->StartAbsorption(index, winner->second);
        }
    }
    impl->candidates.clear();
}

glm::vec3 PhysicsWorld::PlayerPosition() const
{
    return PlayerPosition("");
}

glm::vec3 PhysicsWorld::PlayerPosition(const std::string& id) const
{
    return Glm(impl->characters.at(id).player->GetPosition());
}

void PhysicsWorld::PlacePlayer(glm::vec3 position)
{
    PlacePlayer("", position);
}

void PhysicsWorld::PlacePlayer(const std::string& id, glm::vec3 position)
{
    auto& character = impl->characters.at(id);
    character.player->SetPosition(Jolt(position));
    character.player->SetLinearVelocity(JPH::Vec3::sZero());
    character.player->RefreshContacts({}, CharacterLayers{}, {}, {}, impl->allocator);
    character.supportedByScale = false;
}

void PhysicsWorld::SetPlayerScale(float scale)
{
    SetPlayerScale("", scale);
}

void PhysicsWorld::SetPlayerScale(const std::string& id, float scale)
{
    auto& character = impl->characters.at(id);
    if (character.scale != scale) {
        impl->CreatePlayer(character, PlayerPosition(id), scale);
        character.player->RefreshContacts({}, CharacterLayers{}, {}, {}, impl->allocator);
    }
}

MoveResult PhysicsWorld::MovePlayer(glm::vec3 delta, float seconds)
{
    return MovePlayer("", delta, seconds);
}

MoveResult PhysicsWorld::MovePlayer(const std::string& id, glm::vec3 delta, float seconds)
{
    auto& character = impl->characters.at(id);
    const CpuWorkScope cpuWork("cpu_jolt_character");
    using namespace JPH;
    if (seconds <= 0 || glm::dot(delta, delta) < impl->minimumMove * impl->minimumMove) {
        return {PlayerPosition(id), character.player->IsSupported(), false};
    }
    auto& player = *character.player;
    CharacterVirtual::ExtendedUpdateSettings steps;
    const auto stepHeight = impl->stepOffset * character.scale;
    steps.mWalkStairsStepUp = JPH::Vec3(0, stepHeight, 0);
    steps.mStickToFloorStepDown = delta.y <= 0 ? -steps.mWalkStairsStepUp : JPH::Vec3::sZero();
    auto displacement = delta;
    if (delta.y <= 0 && player.GetGroundState() == CharacterBase::EGroundState::OnGround) {
        const auto normal = Glm(player.GetGroundNormal());
        if (normal.y > 0) {
            const float rise = -(normal.x * delta.x + normal.z * delta.z) / normal.y;
            if (rise > 0 && rise <= stepHeight) {
                // PhysX applies lateral movement separately from its downward floor check.
                displacement.y = rise;
            }
        }
    }
    player.SetLinearVelocity(Jolt(displacement / seconds));
    // Stair snapping can replace the final contact list after the capsule first hits a body.
    character.hits.clear();
    character.hitCeiling = false;
    character.moving = true;
    player.ExtendedUpdate(seconds, JPH::Vec3::sZero(), steps, {}, CharacterLayers{}, {}, {}, impl->allocator);
    character.moving = false;
    const auto grounded = player.GetGroundState() == CharacterBase::EGroundState::OnGround;
    character.supportedByScale = grounded && impl->scaleActors.count(player.GetGroundBodyID()) != 0;
    const auto direction = glm::normalize(delta);
    const glm::vec3 horizontal(direction.x, 0, direction.z);
    for (const auto& contact : player.GetActiveContacts()) {
        if (contact.mHadCollision && !contact.mWasDiscarded) {
            AddCpuWorkCount(CpuWorkCounter::PlayerContacts);
            character.Observe(contact);
        }
    }
    std::set<std::size_t> touched;
    for (const auto actor : character.hits) {
        const auto jelly = impl->jellyIndices.find(actor);
        if (jelly != impl->jellyIndices.end()) {
            touched.insert(jelly->second);
        }
        if (direction.y >= -0.3f && glm::dot(horizontal, horizontal) > 0 &&
            impl->pushables.count(actor)) {
            impl->Bodies().AddImpulse(actor, Jolt(horizontal * impl->pushPower));
            if (character.report) {
                character.report("SpherePushed", 0);
            }
        }
    }
    for (const auto index : touched) {
        if (id.empty()) {
            impl->StartAbsorption(index, id);
        } else {
            impl->candidates[index].insert(id);
        }
    }
    return {PlayerPosition(id), grounded, delta.y > 0 && character.hitCeiling};
}

void PhysicsWorld::PreparePhysics(float seconds)
{
    auto& bodies = impl->Bodies();
    if (impl->navigation) {
        impl->PrepareAgentNeighborCandidates();
    }
    auto neighbor = impl->aiNeighborCandidates.begin();
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        auto& jelly = impl->jellies[index];
        auto& entry = impl->jellyActors[index];
        AgentNeighborCandidate* candidate = nullptr;
        if (neighbor != impl->aiNeighborCandidates.end() && neighbor->index == index) {
            candidate = &*neighbor;
            ++neighbor;
        }
        if (!entry.inScene) {
            continue;
        }
        jelly.position = impl->ReadPose(entry.actor).position;
        const auto target = jelly.absorbing ? PlayerPosition(jelly.targetPlayerId) : glm::vec3(0);
        jelly.FixedUpdate(seconds, target, entry.speed, entry.duration);
        if (candidate) {
            // Later agents in this step see the same freshly read position as the jelly list.
            candidate->neighbor.position = jelly.position;
        }
        if (jelly.absorbing) {
            bodies.SetLinearVelocity(entry.actor, Jolt(jelly.velocity));
        }
        impl->MoveAgent(jelly, entry, index, seconds);
        for (const auto contact : entry.fluids) {
            const auto& volume = impl->chocolate[contact];
            bodies.AddForce(entry.actor, Jolt(volume.flow.Acceleration(jelly.position.y, volume.y) * impl->Mass(entry.actor)));
        }
    }
    for (const auto& [id, body] : impl->moving) {
        const auto pose = impl->ReadPose(body.actor);
        const auto shape = bodies.GetShape(body.actor);
        JPH::RVec3 shapePosition;
        JPH::Quat shapeRotation;
        bodies.GetPositionAndRotation(body.actor, shapePosition, shapeRotation);
        for (const auto& volume : impl->chocolate) {
            if (Overlaps(volume.shape, {shape, {Glm(shapePosition), Glm(shapeRotation)}})) {
                bodies.AddForce(body.actor, Jolt(volume.flow.Acceleration(pose.position.y, volume.y) * impl->Mass(body.actor)));
            }
        }
    }
}

void PhysicsWorld::Simulate(float seconds)
{
    {
        const CpuWorkScope cpuWork("cpu_jolt_update");
        if (impl->physics.Update(seconds, 1, &impl->allocator, &impl->jobs) != JPH::EPhysicsUpdateError::None) {
            throw std::runtime_error("Jolt update capacity exceeded.");
        }
    }
#if JELLYGAME_PROFILE_DETAILS
    if (activeCpuWork) {
        AddCpuWorkCount(CpuWorkCounter::ActiveRigidBodies, impl->physics.GetNumActiveBodies(JPH::EBodyType::RigidBody));
    }
#endif
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        const auto& entry = impl->jellyActors[index];
        if (entry.inScene) {
            const auto pose = impl->ReadPose(entry.actor);
            auto& jelly = impl->jellies[index];
            jelly.position = pose.position;
            jelly.rotation = pose.rotation;
            if (!jelly.absorbing) {
                jelly.velocity = Glm(impl->Bodies().GetLinearVelocity(entry.actor));
            }
        }
    }
}

void PhysicsWorld::SetScaleDepth(float depth)
{
    if (impl->scaleDepth != depth) {
        impl->scaleDepth = depth;
        for (const auto& body : impl->scaleBodies) {
            auto pose = body.initial;
            pose.position.y -= depth;
            impl->PlaceBody(body.actor, pose);
        }
    }
}

void PhysicsWorld::DispatchContacts(float seconds, glm::quat playerRotation, Session& game)
{
    DispatchContacts("", seconds, playerRotation, game);
}

void PhysicsWorld::DispatchEnvironmentContacts()
{
    if (impl->chocolate.empty()) {
        return;
    }
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        auto& entry = impl->jellyActors[index];
        if (entry.inScene && !entry.reservation) {
            impl->ChocolateContacts(impl->jellies[index], entry, index);
        }
    }
}

void PhysicsWorld::DispatchContacts(const std::string& id, float seconds, glm::quat playerRotation, Session& game, bool useScale)
{
    auto& character = impl->characters.at(id);
    const float scale = character.scale / impl->originalScale;
    const ShapeGeometry playerMesh{impl->playerTrigger, {PlayerPosition(id), glm::normalize(playerRotation)}};
    const bool onScale = useScale && Overlaps(impl->scaleTrigger, playerMesh, scale,
        character.supportedByScale ? character.player->GetCharacterPadding() : 0);
    if (onScale != character.onScale) {
        game.ContactScale(1, onScale);
        character.onScale = onScale;
    }
    impl->PlayerMapContacts(id, playerMesh, scale, game);
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        auto& jelly = impl->jellies[index];
        auto& entry = impl->jellyActors[index];
        if (!entry.inScene) {
            continue;
        }
        if (id.empty() && !impl->chocolate.empty()) {
            impl->ChocolateContacts(jelly, entry, index);
        }
        if (!jelly.absorbing || jelly.targetPlayerId != id) {
            continue;
        }
        const auto pose = impl->ReadPose(entry.actor);
        for (std::size_t collider = 0; collider < entry.shapes.size(); ++collider) {
            if (Overlaps(At(entry.shapes[collider], pose), playerMesh, scale) && jelly.Stay(collider + 1, seconds, entry.duration)) {
                game.Absorb(jelly.type, index);
                impl->Bodies().RemoveBody(entry.actor);
                impl->Bodies().DestroyBody(entry.actor);
                impl->jellyIndices.erase(entry.actor);
                impl->offsets.erase(entry.actor);
                entry.reservation.reset();
                entry.inScene = false;
                break;
            }
        }
    }
}

glm::vec3 PhysicsWorld::BodyOffset(const std::string& id) const
{
    const auto found = impl->moving.find(id);
    return found == impl->moving.end() ? glm::vec3(0) :
        impl->ReadPose(found->second.actor).position - found->second.initial.position;
}

glm::mat4 PhysicsWorld::BodyTransform(const std::string& id) const
{
    const auto found = impl->moving.find(id);
    if (found == impl->moving.end()) {
        return glm::mat4(1);
    }
    const auto& body = found->second;
    const auto pose = impl->ReadPose(body.actor);
    const auto rotation = pose.rotation * glm::conjugate(body.initial.rotation);
    auto transform = glm::mat4_cast(rotation);
    transform[3] = glm::vec4(pose.position - rotation * body.initial.position, 1);
    return transform;
}

const std::vector<Jelly>& PhysicsWorld::GetJellies() const
{
    return impl->jellies;
}

void PhysicsWorld::AdvanceMap(float seconds)
{
    for (std::size_t index = 0; index < impl->machines.size(); ++index) {
        auto& machine = impl->machines[index];
        const auto count = machine.clock.Advance(seconds);
        for (std::size_t spawn = 0; spawn < count; ++spawn) {
            const double chance = GameRandom::Unit(impl->random);
            const auto type = machine.PickTemplate(chance);
            impl->AddJelly(impl->templates->at(type), machine.position, static_cast<int>(type));
            if (impl->report) {
                impl->report("MachineSpawn", index);
                impl->report("MachineSpawnMs", static_cast<std::size_t>(std::llround(machine.clock.Time() * 1000)));
            }
        }
    }
    for (std::size_t index = 0; index < impl->milk.size(); ++index) {
        if (impl->milk[index].contact.Advance(seconds) && impl->report) {
            impl->report("MilkRespawned", index);
        }
    }
    for (auto& volume : impl->chocolate) {
        volume.flow.Advance(seconds, impl->random);
    }
    for (auto& volume : impl->pudding) {
        if (volume.elapsed >= 0) {
            volume.elapsed += seconds;
            if (volume.elapsed > volume.duration) {
                volume.elapsed = -1;
            }
        }
    }
}

bool PhysicsWorld::RendererHidden(const std::string& id) const
{
    const auto found = impl->milkRenderers.find(id);
    return found != impl->milkRenderers.end() && !impl->milk[found->second].contact.IsVisible();
}

bool PhysicsWorld::IsSteppingMilk() const
{
    return IsSteppingMilk("");
}

bool PhysicsWorld::IsSteppingMilk(const std::string& id) const
{
    return std::any_of(impl->milk.begin(), impl->milk.end(), [&](const MilkVolume& volume) {
        return volume.contact.IsStepping(id);
    });
}

std::optional<float> PhysicsWorld::PuddingTime(const std::string& id) const
{
    const auto found = impl->puddingRenderers.find(id);
    if (found != impl->puddingRenderers.end()) {
        const auto current = impl->pudding[found->second].elapsed;
        if (current >= 0) {
            return current;
        }
    }
    return std::nullopt;
}

glm::mat4 PhysicsWorld::RotorTransform(const std::string& id) const
{
    const auto found = impl->rotorRenderers.find(id);
    if (found == impl->rotorRenderers.end()) {
        return glm::mat4(1);
    }
    return impl->machines[found->second].RotorTransform();
}


std::optional<GroundHit> PhysicsWorld::ProbeGround(const std::string& id, glm::vec3 origin, float distance) const
{
    using namespace JPH;
    const auto found = impl->worldShapes.find(id);
    if (found == impl->worldShapes.end()) {
        return std::nullopt;
    }
    const auto& [actor, local] = found->second;
    const auto shape = At(local, impl->ReadPose(actor));
    const auto transform = CenterOfMass(shape, 1);
    const auto inverse = transform.InversedRotationTranslation();
    const RayCast ray{inverse * Jolt(origin), inverse.Multiply3x3(JPH::Vec3(0, -distance, 0))};
    RayCastResult hit;
    if (!shape.geometry->CastRay(ray, {}, hit)) {
        return std::nullopt;
    }
    const auto point = ray.GetPointOnRay(hit.mFraction);
    const auto normal = shape.geometry->GetSurfaceNormal(hit.mSubShapeID2, point);
    return GroundHit{Glm(transform * point), Glm(transform.Multiply3x3(normal))};
}

void PhysicsWorld::PlaceJelly(std::size_t index, glm::vec3 position)
{
    auto& entry = impl->jellyActors.at(index);
    if (!entry.inScene) {
        return;
    }
    auto pose = impl->ReadPose(entry.actor);
    pose.position = position;
    impl->PlaceBody(entry.actor, pose);
    if (impl->Bodies().GetMotionType(entry.actor) == JPH::EMotionType::Dynamic) {
        impl->Bodies().ActivateBody(entry.actor);
    }
    impl->jellies.at(index).position = position;
    if (entry.agent && impl->jellies[index].aiEnabled) {
        entry.agent->Bind(*impl->navigation, position);
    }
}
}
