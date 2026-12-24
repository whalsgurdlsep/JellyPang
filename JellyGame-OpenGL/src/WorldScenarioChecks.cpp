#include "WorldScenarioChecks.h"

#include "JellyAgent.h"
#include "NavMesh.h"
#include "UnitySpace.h"

#include <algorithm>
#include <cmath>
#include <iostream>
#include <stdexcept>

namespace StageThree {
namespace {
using namespace StageAsset;
using namespace StageTwo;

glm::vec3 World(const Json& value)
{
    return UnitySpace::ConvertVector(Vec3(value));
}

void Require(bool condition, const char* message)
{
    if (!condition) {
        throw std::runtime_error(message);
    }
}

std::size_t VerifyNavigation(const Json& map, const Json& source)
{
    Navigation navigation(map);
    std::size_t sameReachability = 0;
    for (const auto& segment : map.at("patrolSegments")) {
        const auto path = navigation.FindPath(World(segment.at("from")), World(segment.at("to")), segment.at("areaMask"));
        const std::string unity = segment.at("status");
        const std::string current = path.corners.empty() ? "PathInvalid" : path.complete ? "PathComplete" : "PathPartial";
        sameReachability += unity == current ? 1 : 0;
        const auto& reference = segment.at("corners");
        const float startError = path.corners.empty() || reference.empty() ? -1.0f :
            glm::distance(path.corners.front(), World(reference.front()));
        const float endError = path.corners.empty() || reference.empty() ? -1.0f :
            glm::distance(path.corners.back(), World(reference.back()));
        std::cout << "Patrol route Unity=" << unity << ", Detour=" << current
            << ", corners " << reference.size() << "/" << path.corners.size()
            << ", start/end deviation " << startError << "/" << endError << " m\n";
        Require(unity == current && startError >= 0 && endError >= 0 && startError < 0.25f && endError < 0.25f,
            "An original patrol route or surface projection was lost.");
    }
    const auto complete = std::find_if(map.at("patrolSegments").begin(), map.at("patrolSegments").end(),
        [](const Json& segment) { return segment.at("status") == "PathComplete"; });
    const auto patrol = std::find_if(source.at("jellies").begin(), source.at("jellies").end(),
        [](const Json& jelly) { return jelly.at("agent").at("kind") == "patrol"; });
    Require(complete != map.at("patrolSegments").end() && patrol != source.at("jellies").end(),
        "No original patrol data for avoidance comparison.");
    auto config = patrol->at("agent");
    config["waypoints"] = Json::array({complete->at("to")});
    config["avoidance"] = true;
    config["priority"] = 90;
    const float radius = config.at("radius");
    const int mask = config.at("areaMask");
    const auto base = World(complete->at("from"));
    const auto route = navigation.FindPath(base, World(complete->at("to")), mask);
    Require(route.corners.size() >= 2, "A comparison corridor is needed for avoidance.");
    const auto direction = glm::normalize(route.corners[1] - route.corners.front());
    const auto side = glm::normalize(glm::cross(direction, glm::vec3(0, 1, 0)));
    const auto offset = glm::vec3(0, config.at("baseOffset").get<float>(), 0);
    const auto start = route.corners.front() + offset;
    const glm::quat identity(1, 0, 0, 0);
    std::mt19937 random(40);
    Agent alone(config, identity, random);
    Agent withNeighbor(config, identity, random);
    Require(alone.Bind(navigation, start) && withNeighbor.Bind(navigation, start), "Avoidance agents could not bind.");
    AgentMotion plain{}, yielding{};
    const AgentNeighbor neighbor{start + direction * radius + side * radius, radius, 10};
    for (int frame = 0; frame < 20; ++frame) {
        plain = alone.Advance(navigation, 0.02f, {}, random);
        yielding = withNeighbor.Advance(navigation, 0.02f, {neighbor}, random);
    }
    Require(plain.walking && yielding.walking && glm::distance(plain.position, yielding.position) > 0.02f,
        "A nearby higher-priority agent did not affect steering.");
    std::cout << "Original patrol corridor and agent priority avoidance verified\n";
    return sameReachability;
}
}

void VerifyMap(const std::filesystem::path& root, const Json& source, EventSink report)
{
    const auto& map = source.at("map");
    Require(source.value("wholeMap", false), "The input is not the full Unity map.");
    const auto authoredCount = source.at("jellies").size();
    Require(authoredCount > 41 && source.at("world").size() > 221 && source.at("colliders").size() > 182,
        "Full scene export is missing areas.");
    const auto paths = VerifyNavigation(map, source);
    std::cout << "Patrol route reachability agrees for " << paths << "/" << map.at("patrolSegments").size() << " Unity routes\n";

    std::vector<std::pair<std::string, std::size_t>> events;
    const auto sink = [&](std::string_view event, std::size_t value) {
        events.emplace_back(event, value);
        if (report) {
            report(event, value);
        }
    };
    const auto seen = [&](std::string_view event) {
        return std::any_of(events.begin(), events.end(), [event](const auto& item) { return item.first == event; });
    };
    Game game(root, source, 10, sink);
    const auto& surfaces = map.at("floorSamples");
    Require(surfaces.size() >= 6, "Unity did not supply representative floors across the map.");
    float largestDifference = 0;
    for (const auto& sample : surfaces) {
        const auto hit = game.GetPhysics().ProbeGround(sample.at("id"), World(sample.at("origin")),
            sample.at("distance").get<float>() + 1.0f);
        Require(hit.has_value(), "The exported floor collider was not found at its authored position.");
        const float error = glm::distance(hit->position, World(sample.at("position")));
        largestDifference = std::max(largestDifference, error);
        Require(error <= 0.002f && glm::dot(hit->normal, World(sample.at("normal"))) >= 0.999f,
            "A map floor collision disagrees with Unity.");
    }
    std::cout << "Verified " << surfaces.size() << " Unity floor samples, maximum runtime error " << largestDifference << " m\n";
    constexpr double step = 1.0 / 60.0;
    const auto tick = [&](int frames) {
        for (int frame = 0; frame < frames; ++frame) {
            game.Advance(step, {});
        }
    };
    const auto& machines = map.at("machines");
    const auto& first = machines.front();
    const double clip = first.at("clipSeconds").get<double>() / first.at("pitch").get<double>();
    const auto before = static_cast<int>(std::floor(clip / step));
    const std::string rotor = first.at("rendererIds").front();
    tick(before / 2);
    Require(game.GetPhysics().RotorTransform(rotor) != glm::mat4(1), "The rotor did not animate during its clip.");
    tick(before - before / 2);
    Require(game.GetPhysics().GetJellies().size() == authoredCount, "A machine spawned before its audio duration.");
    tick(2);
    Require(game.GetPhysics().GetJellies().size() == authoredCount + machines.size(), "First machine spawns were not synchronous.");
    tick(600);
    Require(game.GetPhysics().GetJellies().size() == authoredCount + 2 * machines.size(), "Second cycle did not spawn once per machine.");
    Require(seen("PatrolDeparted") && seen("PatrolWaiting") && seen("WanderDeparted"),
        "The actual map did not run patrol, wait and wandering states.");
    const auto firstSpawn = std::find_if(events.begin(), events.end(), [](const auto& event) {
        return event.first == "MachineSpawnMs";
    });
    Require(firstSpawn != events.end() && std::abs(firstSpawn->second / 1000.0 - clip) < 0.018,
        "Actual first spawn did not match the source clip and pitch.");
    std::cout << "First and second machine cycles, rotor and moving/waiting agents verified\n";

    const auto& milk = map.at("milk").front();
    const auto milkPosition = World(milk.at("collider").at("boundsCenter"));
    game.PlacePlayer(milkPosition);
    tick(2);
    Require(game.GetPhysics().IsSteppingMilk() && game.GetSession().GetState().level == 1 && !seen("MilkHidden"),
        "Milk surface state at level one does not match Unity.");
    game.PlacePlayer(milkPosition + glm::vec3(0, 80, 0));
    tick(2);
    Require(!game.GetPhysics().IsSteppingMilk(), "Leaving milk did not clear the surface state.");
    game.Advance(step, {{}, {false, false, 2}});
    tick(95);
    Require(game.GetSession().GetState().level == 2, "Could not prepare a grown player for milk.");
    game.PlacePlayer(milkPosition);
    tick(2);
    Require(seen("MilkHidden") && game.GetSession().GetState().level == 1, "Milk did not queue shrink and hide.");
    for (const auto& renderer : milk.at("hiddenRenderers")) {
        Require(game.GetPhysics().RendererHidden(renderer), "The milk child renderer stayed visible.");
    }
    game.PlacePlayer(milkPosition + glm::vec3(0, 80, 0));
    tick(410);
    Require(!seen("MilkRespawned"), "A consumed milk volume respawned early.");
    tick(15);
    Require(seen("MilkRespawned"), "The milk did not return after its original delay.");
    for (const auto& renderer : milk.at("hiddenRenderers")) {
        Require(!game.GetPhysics().RendererHidden(renderer), "The milk children did not become visible.");
    }
    std::cout << "Milk contact at Lv.1, shrink, trigger hiding and seven-second respawn verified\n";

    const auto& pudding = map.at("pudding").front();
    const std::string puddingId = pudding.at("rendererId");
    game.PlacePlayer(World(pudding.at("collider").at("boundsCenter")));
    tick(2);
    Require(seen("PuddingWiggle") && game.GetPhysics().PuddingTime(puddingId).has_value(),
        "PlayerMesh did not start the original pudding animation.");
    tick(75);
    Require(!game.GetPhysics().PuddingTime(puddingId).has_value(), "Pudding did not exit the animation.");
    std::cout << "Pudding trigger and animation window verified\n";

    const auto& fluid = map.at("chocolate").front();
    const auto fluidPosition = World(fluid.at("collider").at("boundsCenter"));
    const auto found = std::find_if(game.GetPhysics().GetJellies().begin(), game.GetPhysics().GetJellies().end(),
        [](const Jelly& jelly) { return jelly.aiEnabled && !jelly.absorbing; });
    Require(found != game.GetPhysics().GetJellies().end(), "No AI jelly remains for the chocolate handoff.");
    const auto index = static_cast<std::size_t>(found - game.GetPhysics().GetJellies().begin());
    game.GetPhysics().PlaceJelly(index, fluidPosition);
    tick(8);
    const auto& floating = game.GetPhysics().GetJellies().at(index);
    const auto fluidVelocity = floating.velocity;
    Require(seen("ChocolateEnter") && !floating.aiEnabled && !floating.gravityEnabled && glm::length(fluidVelocity) > 0.02f,
        "Chocolate did not release the AI body and apply flow.");
    game.GetPhysics().PlaceJelly(index, fluidPosition + glm::vec3(0, 240, 0));
    tick(8);
    const auto& exited = game.GetPhysics().GetJellies().at(index);
    Require(seen("ChocolateExit") && !exited.aiEnabled && exited.gravityEnabled,
        "Leaving chocolate did not restore gravity while leaving AI disabled.");
    std::cout << "Chocolate entry, force and exit Rigidbody handoff verified\n";

    game.Restart(11);
    Require(game.GetPhysics().GetJellies().size() == authoredCount && !game.GetPhysics().IsSteppingMilk(),
        "Full-map restart failed to clear spawned actors and contacts.");
    tick(10);
    std::optional<std::size_t> absorbingAgent;
    for (std::size_t candidate = 0; candidate < authoredCount && !absorbingAgent; ++candidate) {
        const auto& jelly = game.GetPhysics().GetJellies().at(candidate);
        if (!jelly.aiEnabled) {
            continue;
        }
        const auto position = jelly.position;
        game.PlacePlayer(position - glm::vec3(2.8f, 0, 0));
        game.GetPhysics().MovePlayer({3.0f, 0, 0}, static_cast<float>(step));
        if (game.GetPhysics().GetJellies().at(candidate).absorbing) {
            absorbingAgent = candidate;
        }
    }
    Require(absorbingAgent.has_value(), "CCT did not start absorption for a working NavMesh agent.");
    const auto& transferred = game.GetPhysics().GetJellies().at(*absorbingAgent);
    Require(!transferred.aiEnabled && !transferred.gravityEnabled && transferred.trigger && !transferred.walking,
        "Contact did not hand control from navigation to the absorption Rigidbody.");
    tick(60);
    Require(game.GetPhysics().GetJellies().at(*absorbingAgent).IsConsumed() && game.GetSession().GetState().score >= 100,
        "After its AI handoff the jelly did not reach the same absorption completion path.");
    std::cout << "Full-map restart and actual AI-to-absorption handoff verified\n";
}
}
