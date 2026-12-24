#include "PhysicsWorld.h"

#include "JellyAgent.h"
#include "UnitySpace.h"
#include "WorldDefinition.h"
#include "ProfileScope.h"

#include <PxPhysicsAPI.h>

#include <algorithm>
#include <cmath>
#include <map>
#include <random>
#include <stdexcept>
#include <utility>

namespace StageTwo {
namespace {
using namespace physx;
using namespace StageAsset;
using namespace StageThree;
namespace fs = std::filesystem;

struct Releaser {
    template<typename T> void operator()(T* pointer) const { pointer->release(); }
};

template<typename T> using Handle = std::unique_ptr<T, Releaser>;

template<typename T> Handle<T> Own(T* pointer, const std::string& source)
{
    if (pointer == nullptr) {
        throw std::runtime_error("PhysX could not create " + source);
    }
    return Handle<T>(pointer);
}

PxVec3 Px(glm::vec3 value)
{
    return {value.x, value.y, value.z};
}

PxQuat Px(glm::quat value)
{
    return {value.x, value.y, value.z, value.w};
}

glm::vec3 Glm(PxVec3 value)
{
    return {value.x, value.y, value.z};
}

glm::vec3 WorldVector(const Json& value)
{
    return UnitySpace::ConvertVector(Vec3(value));
}

struct ShapeGeometry {
    PxGeometryHolder geometry;
    PxTransform pose{PxIdentity};
};

struct MovingActor {
    PxRigidActor* actor = nullptr;
    PxTransform initial{PxIdentity};
};

struct JellyActor {
    PxRigidDynamic* actor = nullptr;
    std::vector<PxShape*> shapes;
    float speed = 30, duration = 0.6f;
    bool inScene = true;
    std::optional<Agent> agent;
    std::vector<std::size_t> fluids;
};

struct MilkVolume {
    ShapeGeometry shape;
    MilkContact contact;
};

struct ChocolateVolume {
    ShapeGeometry shape;
    FluidFlow flow;
    float y, viscosity;
};

struct PuddingVolume {
    ShapeGeometry shape;
    float duration, elapsed = -1;
    bool touching = false;
};

bool Overlaps(const ShapeGeometry& volume, const PxGeometry& geometry, const PxTransform& pose)
{
    return PxGeometryQuery::overlap(geometry, pose, volume.geometry.any(), volume.pose);
}
}

struct PhysicsWorld::Impl final : PxUserControllerHitReport, PxQueryFilterCallback {
    Impl(const ContentSource& content, const Json& source, EventSink report, std::uint32_t seed)
        : content(content), report(std::move(report)), spawn(WorldVector(source.at("spawn"))),
          pushPower(source.at("pushPower")), random(seed)
    {
        foundation = Own(PxCreateFoundation(PX_PHYSICS_VERSION, allocator, errors), "foundation");
        physics = Own(PxCreatePhysics(PX_PHYSICS_VERSION, *foundation, PxTolerancesScale()), "SDK");
        dispatcher = Own(PxDefaultCpuDispatcherCreate(1), "CPU dispatcher");
        PxSceneDesc desc(physics->getTolerancesScale());
        desc.gravity = Px(WorldVector(source.at("gravity")));
        desc.cpuDispatcher = dispatcher.get();
        desc.filterShader = PxDefaultSimulationFilterShader;
        scene = Own(physics->createScene(desc), "scene");
        material = Own(physics->createMaterial(0.6f, 0.6f, 0), "default Unity material");
        for (const auto& shape : source.at("colliders")) {
            AddWorldShape(shape);
        }
        if (source.value("wholeMap", false)) {
            LoadMap(source.at("map"));
        }
        for (const auto& jelly : source.at("jellies")) {
            AddJelly(jelly);
        }
        scaleTrigger = MakeShape(source.at("scaleTrigger"), {}, true);
        const auto mesh = source.at("playerMesh");
        const auto unityRotation = Rotation(source.at("playerRotation"));
        const auto model = UnitySpace::MakeTransform(spawn, UnitySpace::ConvertRotation(unityRotation), {1, 1, 1});
        playerTrigger = CookConvex(mesh, glm::inverse(model) * ModelMatrix(mesh.at("localToWorld")));
        const auto& config = source.at("playerCollider");
        originalScale = source.at("playerScale");
        playerScale = originalScale;
        baseRadius = config.at("radius");
        baseHeight = config.at("height");
        stepOffset = config.at("step");
        skinWidth = config.at("skin");
        minimumMove = config.at("minimumMove");
        center = WorldVector(config.at("center"));
        manager = Own(PxCreateControllerManager(*scene), "capsule controller manager");
        PxCapsuleControllerDesc capsule;
        capsule.position = PxExtendedVec3(spawn.x + center.x * originalScale,
            spawn.y + center.y * originalScale, spawn.z + center.z * originalScale);
        capsule.radius = baseRadius * originalScale;
        capsule.height = (baseHeight - 2 * baseRadius) * originalScale;
        const float slope = config.at("slope");
        capsule.slopeLimit = slope >= 90 ? 0 : std::cos(glm::radians(slope));
        capsule.stepOffset = stepOffset * originalScale;
        capsule.contactOffset = skinWidth * originalScale;
        capsule.material = material.get();
        capsule.climbingMode = PxCapsuleClimbingMode::eCONSTRAINED;
        capsule.reportCallback = this;
        player = static_cast<PxCapsuleController*>(manager->createController(capsule));
        if (player == nullptr) {
            throw std::runtime_error("Invalid capsule at " + config.at("id").get<std::string>());
        }
    }

    PxConvexMesh* CookConvex(const Json& source, const glm::mat4& transform)
    {
        const auto id = source.at("id").get<std::string>();
        const auto mesh = content.LoadGeometry(fs::u8path(source.at("meshFile").get<std::string>()), id);
        std::vector<PxVec3> vertices;
        vertices.reserve(mesh.vertices.size());
        for (const auto& vertex : mesh.vertices) {
            vertices.push_back(Px(glm::vec3(transform * glm::vec4(vertex.position, 1))));
        }
        PxConvexMeshDesc desc;
        desc.points.count = static_cast<PxU32>(vertices.size());
        desc.points.stride = sizeof(PxVec3);
        desc.points.data = vertices.data();
        desc.flags = PxConvexFlag::eCOMPUTE_CONVEX;
        PxCookingParams params(physics->getTolerancesScale());
        auto* meshObject = PxCreateConvexMesh(params, desc, physics->getPhysicsInsertionCallback());
        if (meshObject == nullptr) {
            throw std::runtime_error("Failed to cook convex " + source.at("name").get<std::string>() + " (" + id + ")");
        }
        return convexMeshes.emplace_back(meshObject).get();
    }

    PxTriangleMesh* CookTriangles(const Json& source, const glm::mat4& transform)
    {
        const auto id = source.at("id").get<std::string>();
        auto mesh = content.LoadGeometry(fs::u8path(source.at("meshFile").get<std::string>()), id);
        std::vector<PxVec3> vertices;
        vertices.reserve(mesh.vertices.size());
        for (const auto& vertex : mesh.vertices) {
            vertices.push_back(Px(glm::vec3(transform * glm::vec4(vertex.position, 1))));
        }
        if (UnitySpace::ReversesWinding(transform)) {
            UnitySpace::ConvertTriangles(mesh.indices);
        }
        PxTriangleMeshDesc desc;
        desc.points.count = static_cast<PxU32>(vertices.size());
        desc.points.stride = sizeof(PxVec3);
        desc.points.data = vertices.data();
        desc.triangles.count = static_cast<PxU32>(mesh.indices.size() / 3);
        desc.triangles.stride = sizeof(unsigned int) * 3;
        desc.triangles.data = mesh.indices.data();
        PxCookingParams params(physics->getTolerancesScale());
        return triangles.emplace_back(Own(PxCreateTriangleMesh(params, desc, physics->getPhysicsInsertionCallback()),
            "triangle mesh " + id)).get();
    }

    ShapeGeometry MakeShape(const Json& source, glm::vec3 actorOrigin, bool forceConvex = false)
    {
        const auto type = source.at("type").get<std::string>();
        const auto model = ModelMatrix(source.at("localToWorld"));
        const auto size = glm::abs(Vec3(source.at("worldScale")));
        auto rotation = UnitySpace::ConvertRotation(Rotation(source.at("rotation")));
        const auto center = WorldVector(source.at("center"));
        ShapeGeometry result;
        result.pose.p = Px(glm::vec3(model * glm::vec4(center, 1)) - actorOrigin);
        result.pose.q = Px(glm::normalize(rotation));
        if (type == "BoxCollider") {
            result.geometry.storeAny(PxBoxGeometry(Px(glm::max(Vec3(source.at("size")) * size * 0.5f, glm::vec3(0.002f)))));
        } else if (type == "SphereCollider") {
            const float radius = source.at("radius");
            result.geometry.storeAny(PxSphereGeometry(radius * std::max({size.x, size.y, size.z})));
        } else if (type == "CapsuleCollider") {
            const int axis = source.at("axis");
            const float radius = source.at("radius"), height = source.at("height");
            const glm::vec3 vertical(axis == 0, axis == 1, axis == 2);
            if (axis != 0) {
                const auto perpendicular = glm::cross(glm::vec3(1, 0, 0), vertical);
                rotation *= glm::angleAxis(glm::radians(90.0f), perpendicular);
                result.pose.q = Px(glm::normalize(rotation));
            }
            const float worldRadius = radius * std::max(size[(axis + 1) % 3], size[(axis + 2) % 3]);
            result.geometry.storeAny(PxCapsuleGeometry(worldRadius, std::max(0.0f, height * size[axis] * 0.5f - worldRadius)));
        } else if (type == "MeshCollider") {
            const auto transform = glm::translate(glm::mat4(1), -actorOrigin) * model;
            result.pose = PxTransform(PxIdentity);
            if (forceConvex || source.at("convex").get<bool>()) {
                result.geometry.storeAny(PxConvexMeshGeometry(CookConvex(source, transform)));
            } else {
                result.geometry.storeAny(PxTriangleMeshGeometry(CookTriangles(source, transform)));
            }
        } else {
            throw std::runtime_error("Unsupported collider " + type + " (" + source.at("id").get<std::string>() + ")");
        }
        return result;
    }

    PxShape* Attach(PxRigidActor& actor, const Json& source, glm::vec3 origin, bool forceConvex = false)
    {
        const auto definition = MakeShape(source, origin, forceConvex);
        auto shape = Own(physics->createShape(definition.geometry.any(), *material, true), source.at("id"));
        shape->setLocalPose(definition.pose);
        shape->setContactOffset(0.01f);
        actor.attachShape(*shape);
        return shape.get();
    }

    void AddWorldShape(const Json& source)
    {
        const auto id = source.at("id").get<std::string>();
        const auto bodyId = source.at("bodyId").get<std::string>();
        const auto origin = glm::vec3(ModelMatrix(source.at("localToWorld"))[3]);
        const PxTransform pose{Px(origin)};
        if (!bodyId.empty()) {
            auto& body = moving[bodyId];
            if (body.actor == nullptr) {
                auto dynamic = Own(physics->createRigidDynamic(pose), id);
                dynamic->setSolverIterationCounts(6, 1);
                body = {dynamic.get(), pose};
                actors.emplace_back(std::move(dynamic));
                pushables.emplace(body.actor, source.at("mass").get<float>());
                scene->addActor(*body.actor);
            }
            auto* shape = Attach(*body.actor, source, Glm(body.initial.p), true);
            worldShapes.emplace(id, std::make_pair(shape, body.actor));
            PxRigidBodyExt::setMassAndUpdateInertia(*body.actor->is<PxRigidDynamic>(), pushables.at(body.actor));
        } else {
            auto staticBody = Own(physics->createRigidStatic(pose), id);
            auto* shape = Attach(*staticBody, source, origin);
            worldShapes.emplace(id, std::make_pair(shape, staticBody.get()));
            scene->addActor(*staticBody);
            if (source.at("scale").get<bool>()) {
                scaleBodies.push_back({staticBody.get(), pose});
            }
            actors.emplace_back(std::move(staticBody));
        }
    }

    void LoadMap(const Json& source)
    {
        navigation = std::make_unique<Navigation>(source);
        templates = &source.at("templates");
        for (const auto& item : source.at("milk")) {
            for (const auto& id : item.at("hiddenRenderers")) {
                milkRenderers.emplace(id, milk.size());
            }
            milk.push_back({MakeShape(item.at("collider"), {}, true), MilkContact(item.at("respawnSeconds"))});
        }
        for (const auto& item : source.at("chocolate")) {
            chocolate.push_back({MakeShape(item.at("collider"), {}, true),
                ReadFluidFlow(item, random), item.at("surfaceY"), item.at("viscosity")});
        }
        for (const auto& item : source.at("pudding")) {
            puddingRenderers.emplace(item.at("rendererId"), pudding.size());
            pudding.push_back({MakeShape(item.at("collider"), {}, true), item.at("motion").at("seconds")});
        }
        for (const auto& item : source.at("machines")) {
            for (const auto& id : item.at("rendererIds")) {
                rotorRenderers.emplace(id, machines.size());
            }
            machines.emplace_back(item);
        }
    }

    void AddJelly(const Json& source, std::optional<glm::vec3> placement = {}, int visualTemplate = -1)
    {
        Jelly jelly;
        jelly.type = static_cast<ColorType>(source.at("type").get<int>());
        const auto authored = WorldVector(source.at("position"));
        jelly.position = placement.value_or(authored);
        jelly.visualTemplate = visualTemplate;
        jelly.aiEnabled = source.at("hasAi").get<bool>();
        auto actor = Own(physics->createRigidDynamic(PxTransform(Px(jelly.position))), source.at("id"));
        JellyActor entry;
        entry.actor = actor.get();
        entry.speed = source.at("speed");
        entry.duration = source.at("duration");
        for (const auto& collider : source.at("colliders")) {
            entry.shapes.push_back(Attach(*actor, collider, authored, true));
        }
        PxRigidBodyExt::setMassAndUpdateInertia(*actor, source.at("mass").get<float>());
        actor->setSolverIterationCounts(6, 1);
        if (navigation && source.at("agent").at("kind") != "") {
            entry.agent.emplace(source.at("agent"), UnitySpace::ConvertRotation(Rotation(source.at("rotation"))), random);
            const bool bound = entry.agent->Bind(*navigation, jelly.position);
            if (report) {
                report(bound ? "AgentBound" : "AgentOffMesh", jellies.size());
            }
        }
        actor->setRigidBodyFlag(PxRigidBodyFlag::eKINEMATIC, jelly.aiEnabled);
        scene->addActor(*actor);
        jellyIndices.emplace(actor.get(), jellies.size());
        jellies.push_back(std::move(jelly));
        jellyActors.push_back(std::move(entry));
        actors.emplace_back(std::move(actor));
    }

    void onShapeHit(const PxControllerShapeHit& hit) override
    {
        if (hit.dir.y < 0 && hit.worldNormal.y > 0 &&
            std::any_of(scaleBodies.begin(), scaleBodies.end(), [&](const auto& body) { return body.actor == hit.actor; })) {
            supportedByScale = true;
        }
        const auto edible = jellyIndices.find(hit.actor);
        if (edible != jellyIndices.end()) {
            pending.push_back(edible->second);
        }
        const PxVec3 horizontal(moveDirection.x, 0, moveDirection.z);
        // The CCT subdivides Move into upward, lateral and downward sweeps. The Unity check uses
        // the movement direction requested by the player, so a capsule stepping on a sphere may still push it.
        if (moveDirection.y >= -0.3f && horizontal.magnitudeSquared() > 0 &&
            pushables.count(hit.actor) && pushed.insert(hit.actor).second) {
            hit.actor->is<PxRigidDynamic>()->addForce(horizontal * pushPower, PxForceMode::eIMPULSE);
            if (report) {
                report("SpherePushed", 0);
            }
        }
    }
    void onControllerHit(const PxControllersHit&) override {}
    void onObstacleHit(const PxControllerObstacleHit&) override {}

    PxQueryHitType::Enum preFilter(const PxFilterData&, const PxShape* shape, const PxRigidActor*, PxHitFlags&) override
    {
        return shape->getFlags().isSet(PxShapeFlag::eTRIGGER_SHAPE) ? PxQueryHitType::eNONE : PxQueryHitType::eBLOCK;
    }
    PxQueryHitType::Enum postFilter(const PxFilterData&, const PxQueryHit&, const PxShape*, const PxRigidActor*) override
    {
        return PxQueryHitType::eBLOCK;
    }

    void StartPending()
    {
        for (const auto index : pending) {
            if (!jellies[index].Begin()) {
                continue;
            }
            auto& entry = jellyActors[index];
            entry.actor->setRigidBodyFlag(PxRigidBodyFlag::eKINEMATIC, false);
            entry.actor->setActorFlag(PxActorFlag::eDISABLE_GRAVITY, true);
            entry.actor->setLinearVelocity(PxVec3(0));
            entry.actor->setAngularVelocity(PxVec3(0));
            for (auto* shape : entry.shapes) {
                shape->setFlag(PxShapeFlag::eSIMULATION_SHAPE, false);
                shape->setFlag(PxShapeFlag::eTRIGGER_SHAPE, true);
            }
            player->invalidateCache();
            if (report) {
                report("AbsorptionStarted", index);
            }
        }
        pending.clear();
    }

    void MoveAgent(Jelly& jelly, JellyActor& entry, std::size_t index, float seconds)
    {
        if (!jelly.aiEnabled || !entry.agent || !entry.agent->IsBound()) {
            return;
        }
        std::vector<AgentNeighbor> neighbors;
        for (std::size_t other = 0; other < jellies.size(); ++other) {
            const auto& nearby = jellyActors[other].agent;
            const auto separation = jelly.position - jellies[other].position;
            if (other != index && jellies[other].aiEnabled && nearby &&
                glm::dot(separation, separation) < 36) {
                neighbors.push_back({jellies[other].position, nearby->Radius(), nearby->Priority()});
            }
        }
        const auto motion = entry.agent->Advance(*navigation, seconds, neighbors, random);
        entry.actor->setKinematicTarget(PxTransform(Px(motion.position), Px(motion.rotation)));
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

    void ChocolateContacts(Jelly& jelly, JellyActor& entry, std::size_t index)
    {
        std::vector<std::size_t> contacts;
        for (std::size_t volume = 0; volume < chocolate.size(); ++volume) {
            if (std::any_of(entry.shapes.begin(), entry.shapes.end(), [&](const PxShape* shape) {
                    return Overlaps(chocolate[volume].shape, shape->getGeometry(),
                        PxShapeExt::getGlobalPose(*shape, *entry.actor));
                })) {
                contacts.push_back(volume);
            }
        }
        if (!contacts.empty() && entry.fluids.empty()) {
            jelly.aiEnabled = false;
            jelly.walking = false;
            jelly.gravityEnabled = false;
            entry.actor->setRigidBodyFlag(PxRigidBodyFlag::eKINEMATIC, false);
            entry.actor->setActorFlag(PxActorFlag::eDISABLE_GRAVITY, true);
            const auto viscosity = chocolate[contacts.front()].viscosity;
            entry.actor->setLinearDamping(viscosity);
            entry.actor->setAngularDamping(viscosity);
            if (report) {
                report("ChocolateEnter", index);
            }
        } else if (contacts.empty() && !entry.fluids.empty()) {
            entry.actor->setLinearDamping(0.05f);
            entry.actor->setAngularDamping(0.05f);
            jelly.gravityEnabled = true;
            entry.actor->setActorFlag(PxActorFlag::eDISABLE_GRAVITY, false);
            if (report) {
                report("ChocolateExit", index);
            }
        }
        entry.fluids = std::move(contacts);
    }

    void PlayerMapContacts(const PxGeometry& playerMesh, const PxTransform& playerPose, Session& game)
    {
        for (std::size_t index = 0; index < milk.size(); ++index) {
            auto& volume = milk[index];
            const auto event = volume.contact.Touch(volume.contact.IsVisible() &&
                Overlaps(volume.shape, playerMesh, playerPose), game.GetState().level > 1);
            if (event == MilkEvent::Consumed) {
                game.DrinkMilk();
                if (report) {
                    report("MilkHidden", index);
                }
            } else if (report && event != MilkEvent::None) {
                report(event == MilkEvent::Entered ? "MilkStepEnter" : "MilkStepExit", index);
            }
        }
        for (std::size_t index = 0; index < pudding.size(); ++index) {
            auto& volume = pudding[index];
            const bool overlaps = Overlaps(volume.shape, playerMesh, playerPose);
            if (overlaps && !volume.touching) {
                volume.elapsed = 0;
                if (report) {
                    report("PuddingWiggle", index);
                }
            }
            volume.touching = overlaps;
        }
    }

    ContentSource content;
    EventSink report;
    glm::vec3 spawn, center{};
    float pushPower, originalScale = 1, playerScale = 1, baseRadius = 0, baseHeight = 0;
    float stepOffset = 0, skinWidth = 0, minimumMove = 0, scaleDepth = 0;
    bool onScale = false, supportedByScale = false;
    PxDefaultAllocator allocator;
    PxDefaultErrorCallback errors;
    Handle<PxFoundation> foundation;
    Handle<PxPhysics> physics;
    Handle<PxDefaultCpuDispatcher> dispatcher;
    Handle<PxScene> scene;
    Handle<PxMaterial> material;
    std::vector<Handle<PxConvexMesh>> convexMeshes;
    std::vector<Handle<PxTriangleMesh>> triangles;
    std::vector<Handle<PxRigidActor>> actors;
    Handle<PxControllerManager> manager;
    PxCapsuleController* player = nullptr;
    PxConvexMesh* playerTrigger = nullptr;
    ShapeGeometry scaleTrigger;
    std::vector<MovingActor> scaleBodies;
    std::map<std::string, MovingActor> moving;
    std::map<const PxRigidActor*, float> pushables;
    std::unordered_set<const PxRigidActor*> pushed;
    PxVec3 moveDirection{0};
    std::map<const PxRigidActor*, std::size_t> jellyIndices;
    std::map<std::string, std::pair<PxShape*, PxRigidActor*>> worldShapes;
    std::vector<Jelly> jellies;
    std::vector<JellyActor> jellyActors;
    std::vector<std::size_t> pending;
    std::mt19937 random;
    std::unique_ptr<Navigation> navigation;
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
      impl(std::make_unique<Impl>(content, scene, this->report, seed))
{
}

PhysicsWorld::~PhysicsWorld() = default;

void PhysicsWorld::Restart(std::uint32_t seed)
{
    // PhysX has one process-wide foundation. Release it before rebuilding the scene.
    {
        const ProfileScope profile(ProfilePhase::WorldRelease);
        impl.reset();
    }
    const ProfileScope profile(ProfilePhase::WorldCreate);
    impl = std::make_unique<Impl>(content, source, report, seed);
}

glm::vec3 PhysicsWorld::PlayerPosition() const
{
    const auto& position = impl->player->getPosition();
    return glm::vec3(position.x, position.y, position.z) - impl->center * impl->playerScale;
}

void PhysicsWorld::PlacePlayer(glm::vec3 position)
{
    const auto center = position + impl->center * impl->playerScale;
    impl->player->setPosition(PxExtendedVec3(center.x, center.y, center.z));
    impl->player->invalidateCache();
    impl->supportedByScale = false;
}

void PhysicsWorld::SetPlayerScale(float scale)
{
    if (impl->playerScale == scale) {
        return;
    }
    const auto position = PlayerPosition();
    impl->playerScale = scale;
    impl->player->setRadius(impl->baseRadius * scale);
    impl->player->setHeight((impl->baseHeight - 2 * impl->baseRadius) * scale);
    impl->player->setContactOffset(impl->skinWidth * scale);
    impl->player->setStepOffset(impl->stepOffset * scale);
    PlacePlayer(position);
}

MoveResult PhysicsWorld::MovePlayer(glm::vec3 delta, float seconds)
{
    impl->pushed.clear();
    impl->supportedByScale = false;
    impl->moveDirection = glm::dot(delta, delta) > 0 ? Px(glm::normalize(delta)) : PxVec3(0);
    const auto flags = impl->player->move(Px(delta), impl->minimumMove, seconds, PxControllerFilters(nullptr, impl.get()));
    impl->StartPending();
    const bool grounded = flags.isSet(PxControllerCollisionFlag::eCOLLISION_DOWN);
    impl->supportedByScale = impl->supportedByScale && grounded;
    return {PlayerPosition(), grounded,
        flags.isSet(PxControllerCollisionFlag::eCOLLISION_UP)};
}

void PhysicsWorld::PreparePhysics(float seconds)
{
    const auto target = PlayerPosition();
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        auto& jelly = impl->jellies[index];
        auto& entry = impl->jellyActors[index];
        if (entry.inScene) {
            jelly.position = Glm(entry.actor->getGlobalPose().p);
            jelly.FixedUpdate(seconds, target, entry.speed, entry.duration);
            if (jelly.absorbing) {
                entry.actor->setLinearVelocity(Px(jelly.velocity));
            }
            impl->MoveAgent(jelly, entry, index, seconds);
            for (const auto contact : entry.fluids) {
                const auto& volume = impl->chocolate[contact];
                const auto force = volume.flow.Acceleration(jelly.position.y, volume.y);
                entry.actor->addForce(Px(force), PxForceMode::eACCELERATION);
            }
        }
    }
    for (const auto& [id, body] : impl->moving) {
        auto* actor = body.actor->is<PxRigidDynamic>();
        PxShape* shape = nullptr;
        if (impl->chocolate.empty() || actor->getShapes(&shape, 1) == 0) {
            continue;
        }
        const auto pose = PxShapeExt::getGlobalPose(*shape, *actor);
        for (const auto& volume : impl->chocolate) {
            if (Overlaps(volume.shape, shape->getGeometry(), pose)) {
                actor->addForce(Px(volume.flow.Acceleration(pose.p.y, volume.y)), PxForceMode::eACCELERATION);
            }
        }
    }
}

void PhysicsWorld::Simulate(float seconds)
{
    impl->scene->simulate(seconds);
    impl->scene->fetchResults(true);
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        const auto& entry = impl->jellyActors[index];
        if (entry.inScene) {
            const auto pose = entry.actor->getGlobalPose();
            impl->jellies[index].position = Glm(pose.p);
            impl->jellies[index].rotation = glm::quat(pose.q.w, pose.q.x, pose.q.y, pose.q.z);
            if (!impl->jellies[index].absorbing) {
                impl->jellies[index].velocity = Glm(entry.actor->getLinearVelocity());
            }
        }
    }
}

void PhysicsWorld::SetScaleDepth(float depth)
{
    if (impl->scaleDepth == depth) {
        return;
    }
    impl->scaleDepth = depth;
    for (const auto& body : impl->scaleBodies) {
        auto pose = body.initial;
        pose.p.y -= depth;
        body.actor->setGlobalPose(pose);
    }
    impl->player->invalidateCache();
}

void PhysicsWorld::DispatchContacts(float seconds, glm::quat playerRotation, Session& game)
{
    const PxConvexMeshGeometry playerMesh(impl->playerTrigger, PxMeshScale(PxVec3(impl->playerScale / impl->originalScale)));
    const PxTransform playerPose(Px(PlayerPosition()), Px(glm::normalize(playerRotation)));
    bool onScale = Overlaps(impl->scaleTrigger, playerMesh, playerPose);
    if (!onScale && impl->supportedByScale) {
        // The CCT keeps a scale-dependent gap above its support. Bridge only that gap
        // while the moving plate is supporting the controller.
        PxGeomSweepHit hit;
        onScale = PxGeometryQuery::sweep(PxVec3(0, -1, 0), impl->player->getContactOffset(),
            playerMesh, playerPose, impl->scaleTrigger.geometry.any(), impl->scaleTrigger.pose, hit);
    }
    if (onScale != impl->onScale) {
        game.ContactScale(1, onScale);
        impl->onScale = onScale;
    }
    impl->PlayerMapContacts(playerMesh, playerPose, game);
    for (std::size_t index = 0; index < impl->jellies.size(); ++index) {
        auto& jelly = impl->jellies[index];
        auto& entry = impl->jellyActors[index];
        if (entry.inScene && !impl->chocolate.empty()) {
            impl->ChocolateContacts(jelly, entry, index);
        }
        if (!jelly.absorbing) {
            continue;
        }
        for (std::size_t collider = 0; collider < entry.shapes.size(); ++collider) {
            const auto* shape = entry.shapes[collider];
            if (PxGeometryQuery::overlap(playerMesh, playerPose, shape->getGeometry(),
                    PxShapeExt::getGlobalPose(*shape, *entry.actor)) &&
                jelly.Stay(collider + 1, seconds, entry.duration)) {
                game.Absorb(jelly.type, index);
                impl->scene->removeActor(*entry.actor);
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
        Glm(found->second.actor->getGlobalPose().p - found->second.initial.p);
}

glm::mat4 PhysicsWorld::BodyTransform(const std::string& id) const
{
    const auto found = impl->moving.find(id);
    if (found == impl->moving.end()) {
        return glm::mat4(1);
    }
    const auto& body = found->second;
    const auto delta = body.actor->getGlobalPose() * body.initial.getInverse();
    auto transform = glm::mat4_cast(glm::quat(delta.q.w, delta.q.x, delta.q.y, delta.q.z));
    transform[3] = glm::vec4(Glm(delta.p), 1);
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
            const double chance = std::generate_canonical<double, 32>(impl->random);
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
    return std::any_of(impl->milk.begin(), impl->milk.end(), [](const MilkVolume& volume) {
        return volume.contact.IsStepping();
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
    const auto found = impl->worldShapes.find(id);
    if (found == impl->worldShapes.end()) {
        return std::nullopt;
    }
    const auto [shape, actor] = found->second;
    PxGeomRaycastHit hit;
    if (PxGeometryQuery::raycast(Px(origin), PxVec3(0, -1, 0), shape->getGeometry(),
            PxShapeExt::getGlobalPose(*shape, *actor), distance, PxHitFlag::eDEFAULT, 1, &hit) == 0) {
        return std::nullopt;
    }
    return GroundHit{Glm(hit.position), Glm(hit.normal)};
}

void PhysicsWorld::PlaceJelly(std::size_t index, glm::vec3 position)
{
    auto& entry = impl->jellyActors.at(index);
    auto pose = entry.actor->getGlobalPose();
    pose.p = Px(position);
    entry.actor->setGlobalPose(pose);
    impl->jellies.at(index).position = position;
    if (entry.agent && impl->jellies[index].aiEnabled) {
        entry.agent->Bind(*impl->navigation, position);
    }
    impl->player->invalidateCache();
}
}
