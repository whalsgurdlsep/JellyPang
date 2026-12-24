
#include "SessionInput.h"

#include <iostream>
#include <stdexcept>

namespace {
using namespace JellyCore;

void Require(bool condition, const char* reason)
{
    if (!condition) {
        throw std::runtime_error(reason);
    }
}

void VerifySequence()
{
    SessionInput input("match-1");

    const auto first = input.Build();
    const auto second = input.Build();

    Require(first.matchId == "match-1", "Wrong match ID");
    Require(first.sequence == 1, "Wrong initial sequence");
    Require(second.sequence == 2, "Sequence did not increase");
    Require(first.jumpId == 0, "Wrong initial jump ID");
    Require(!first.jumpPressed, "Unexpected initial jump");
}

void VerifyAxes()
{
    SessionInput input("match-1");

    input.Sample(glm::vec2(1, 0), false);
    input.Sample(glm::vec2(0, -1), false);

    const auto frame = input.Build();

    Require(
        frame.axes == glm::vec2(0, -1),
        "Latest movement input lost");
}

void VerifyJump()
{
    SessionInput input("match-1");

    input.Sample(glm::vec2(0, 0), true);

    const auto first = input.Build();

    Require(
        first.jumpPressed && first.jumpId == 1,
        "Initial jump lost");

    input.Sample(glm::vec2(0, 0), true);

    const auto held = input.Build();

    Require(
        !held.jumpPressed && held.jumpId == 1,
        "Held jump repeated");

    input.Sample(glm::vec2(0, 0), false);
    input.Sample(glm::vec2(0, 0), true);

    const auto second = input.Build();

    Require(
        second.jumpPressed && second.jumpId == 2,
        "Second jump lost");
}

void VerifyShortJump()
{
    SessionInput input("match-1");

    input.Sample(glm::vec2(0, 0), true);
    input.Sample(glm::vec2(0, 0), false);

    const auto frame = input.Build();

    Require(
        frame.jumpPressed && frame.jumpId == 1,
        "Short jump lost");

    const auto next = input.Build();

    Require(
        !next.jumpPressed && next.jumpId == 1,
        "Pending jump was not cleared");
}

void VerifyNewMatch()
{
    SessionInput first("match-1");

    first.Sample(glm::vec2(0, 0), true);
    first.Build();

    SessionInput second("match-2");

    const auto frame = second.Build();

    Require(frame.matchId == "match-2", "Wrong new match ID");
    Require(frame.sequence == 1, "Sequence was not reset");
    Require(frame.jumpId == 0, "Jump ID was not reset");
    Require(!frame.jumpPressed, "Previous jump leaked");
}

void VerifyContinuation()
{
    SessionInput input("match-1");

    input.ContinueAfter(40, 2);
    input.Sample(glm::vec2(0, 0), true);

    const auto frame = input.Build();

    Require(
        frame.sequence == 41 && frame.jumpId == 3 && frame.jumpPressed,
        "Input does not follow the earlier ones");

    input.ContinueAfter(7, 1);

    Require(input.Build().sequence == 42, "Sequence went back");
}
}

int main()
{
    try {
        VerifySequence();
        VerifyAxes();
        VerifyJump();
        VerifyShortJump();
        VerifyNewMatch();
        VerifyContinuation();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }

    return 0;
}
