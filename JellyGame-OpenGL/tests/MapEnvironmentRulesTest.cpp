#include "MapEnvironmentRules.h"

#include <cmath>
#include <iostream>
#include <random>
#include <stdexcept>

using namespace StageThree;

namespace {
void Require(bool condition, const char* message)
{
    if (!condition) {
        throw std::runtime_error(message);
    }
}

void CheckPatrol()
{
    PatrolCursor cursor;
    for (const std::size_t index : {0, 1, 2, 3, 2, 1, 0, 1}) {
        Require(cursor.Next(4) == index, "Patrol must reverse at both endpoints.");
    }
    PatrolCursor stationary;
    Require(stationary.Next(1) == 0 && stationary.Next(1) == 0, "Single waypoint must stay valid.");
}

void CheckMachine()
{
    MachineClock clock(2.4, 10);
    Require(clock.Advance(2.399) == 0 && clock.Progress() > 0.99, "First revolution ended before the clip.");
    Require(clock.Advance(0.0011) == 1, "First spawn must occur when rotation ends.");
    Require(clock.Advance(9.99) == 0 && clock.Advance(0.011) == 1, "Next spawn must follow the authored period.");
    Require(clock.Advance(30) == 3, "Large timesteps must preserve all rotations.");
    MachineClock longerClip(12, 10);
    Require(longerClip.Advance(11.99) == 0 && longerClip.Advance(0.02) == 1 &&
        longerClip.Advance(12) == 1, "The clip controls a cycle longer than cooldown.");
    Require(WeightedIndex({0, 3, 0, 7}, 0.0) == 1 && WeightedIndex({0, 3, 0, 7}, 0.9) == 3,
        "Weighted selection must ignore zero weight.");
    Require(std::abs(CurveValue({{0, 0, 0, 0}, {1, 1, 0, 0}}, 0.25f) - 0.15625f) < 0.00001f,
        "The machine uses the Unity Hermite curve.");
}

void CheckMilkAndFluid()
{
    MilkContact shared(7);
    Require(shared.Touch(true, false, "a") == MilkEvent::Entered && !shared.IsStepping("b") &&
        shared.Touch(true, true, "b") == MilkEvent::Consumed && !shared.IsVisible(), "Personal contact, shared timer");
    shared.Forget("b");
    Require(!shared.IsStepping("b") && shared.IsStepping("a") && !shared.Advance(6) && shared.Advance(1),
        "Departure must preserve other contacts and the milk respawn clock.");

    MilkContact milk(7);
    Require(milk.Touch(true, false) == MilkEvent::Entered && milk.IsVisible() && milk.IsStepping(),
        "Level one keeps the milk visible while on contact.");
    Require(milk.Touch(false, false) == MilkEvent::Exited && !milk.IsStepping(),
        "Leaving milk stops the walking-surface state.");
    Require(milk.Touch(true, true) == MilkEvent::Consumed && !milk.IsVisible(), "Milk must hide on shrink.");
    Require(!milk.Advance(6.99) && !milk.IsVisible() && milk.Advance(0.02) && milk.IsVisible(),
        "Milk must remain hidden through its respawn delay.");

    std::mt19937 random(7);
    FluidFlow flow(3, 10, 3.5f, 2, 3, random);
    const auto above = flow.Acceleration(1, 0);
    const auto below = flow.Acceleration(-1, 0);
    Require(std::abs(glm::length(glm::vec2(above.x, above.z)) - 10) < 0.0001f &&
        std::abs((below.y - above.y) - 3.5f) < 0.0001f, "Buoyancy applies only below the surface.");
    flow.Advance(3, random);
    const auto next = flow.Acceleration(1, 0);
    Require(glm::length(glm::vec2(above.x - next.x, above.z - next.z)) > 0.01f, "Flow must change direction on schedule.");
}
}

int main()
{
    try {
        CheckPatrol();
        CheckMachine();
        CheckMilkAndFluid();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
