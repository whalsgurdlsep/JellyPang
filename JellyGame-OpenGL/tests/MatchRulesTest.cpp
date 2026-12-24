#include "MatchRules.h"
#include "JellyAbsorption.h"
#include "PlayerMotor.h"
#include "GameRandom.h"

#include <cmath>
#include <iostream>
#include <stdexcept>
#include <string_view>
#include <vector>

using namespace StageTwo;

namespace {
void Require(bool condition, std::string_view description)
{
    if (!condition) {
        throw std::runtime_error(std::string(description));
    }
}

Rules TestRules()
{
    Rules rules;
    rules.effects[0] = {60, -30, -30};
    rules.effects[1] = {-30, 60, -30};
    for (auto& rule : rules.colors) {
        rule.minPrimary = 90;
        rule.primaryDifference = 25;
        rule.minComposite = 90;
    }
    rules.maxImpurity = 120;
    rules.maxDifference = 80;
    rules.scales = {2, 6, 10, 14, 18};
    rules.growthSeconds = 1.5;
    rules.cameraGrowSeconds = 1.5;
    rules.cameraStep = 7;
    rules.initialCameraSize = 9;
    rules.baseCameraSize = 6.1f;
    rules.baseJumpForce = 10;
    rules.jumpBonus = 5;
    rules.failEventSeconds = 1.5;
    rules.growthCount = 5;
    rules.limitSeconds = 150;
    rules.starSeconds = 120;
    rules.scorePerJelly = 100;
    rules.scaleDepth = 1;
    rules.scaleSpeed = 1.5f;
    return rules;
}

void CheckAbsorption()
{
    Jelly contested;
    Require(contested.Begin("a") && !contested.Begin("b") && contested.targetPlayerId == "a",
        "A later candidate must not steal an active reservation.");
    Jelly jelly;
    jelly.position = {3, 0, 0};
    Require(jelly.Begin() && !jelly.Begin(), "An edible can start only once.");
    for (int i = 0; i < 19; ++i) {
        jelly.FixedUpdate(0.02f, {}, 30, 0.6f);
    }
    Require(!jelly.IsConsumed() && jelly.velocity.x < -2, "Time alone must not complete absorption.");
    for (int i = 0; i < 5; ++i) {
        jelly.FixedUpdate(0.02f, {}, 30, 0.6f);
        Require(!jelly.Stay(101, 0.02f, 0.6f), "Absorption ended too early.");
        Require(!jelly.Stay(101, 0.02f, 0.6f), "Duplicate overlap advanced the timer.");
    }
    jelly.FixedUpdate(0.02f, {}, 30, 0.6f);
    Require(jelly.Stay(101, 0.02f, 0.6f), "FixedUpdate and OnTriggerStay both contribute to absorption.");
    Require(!jelly.Stay(102, 0.02f, 0.6f), "A second contact must not score after consumption.");
}

void CheckGrowthAndColors()
{
    Session game(TestRules(), 13);
    const auto initial = game.GetState();
    for (int i = 0; i < 5; ++i) {
        game.Absorb(ColorType::Red);
    }
    Require(game.GetState().score == 500 && game.GetState().level == 2, "The fifth jelly gives level two and 500 points.");
    Require(game.GetState().systemColor == glm::ivec3(255, 105, 105), "RGB channels saturate independently.");
    Require(game.GetState().judgedColor == initial.judgedColor, "Judged color changes only when the blend commits.");
    game.Update(0.49, {});
    Require(game.GetState().judgedColor == initial.judgedColor, "A partial blend committed too early.");
    game.Update(0.02, {});
    Require(game.GetState().renderedColor == glm::ivec3(235, 0, 0) &&
        game.GetState().judgedColor == initial.judgedColor, "The final painted sample precedes the coroutine's judgment update.");
    game.Update(0.01, {});
    Require(game.GetState().judgedColor == glm::ivec3(235, 0, 0), "Pure classified color is darkened for display.");
    game.Absorb(ColorType::White);
    Require(game.GetState().systemColor == glm::ivec3(255) && game.GetState().judgedColor == glm::ivec3(255),
        "White immediately resets the color data.");
    game.Update(1, {});
    Require(std::abs(game.GetState().modelScale - 6) < 0.001f, "Growth did not reach the configured level scale.");
    game.Update(0, {false, true, 0});
    Require(game.GetState().level == 1 && game.GetState().score == 600 && game.GetState().cameraSize == 6.1f,
        "R preserves score while immediately resetting the logical level and camera.");
    game.Update(2, {false, false, 5});
    Require(game.GetState().level == 5 && game.GetState().jumpForce == 15, "Direct level changes update jump force.");
    Require(game.GetState().cameraSize == 6.1f, "Direct level changes do not enqueue automatic growth camera feedback.");
}

void CheckResultAndRestart()
{
    Session game(TestRules(), 3);
    game.Update(1, {true});
    Require(game.GetState().outcome == Outcome::Playing, "O requires scale contact.");
    game.ContactScale(1, true);
    game.ContactScale(2, true);
    game.ContactScale(1, false);
    game.Update(1, {});
    Require(game.GetState().outcome == Outcome::Success && game.GetState().stars == 3, "Only the last exit releases the scale.");

    game.Restart(7);
    game.Update(120, {});
    game.ContactScale(1, true);
    game.Update(0.7, {true});
    Require(game.GetState().outcome == Outcome::Success && game.GetState().stars == 3, "120 seconds is inclusive at judgement.");
    game.Restart(9);
    game.Update(120.1, {});
    game.ContactScale(1, true);
    game.Update(0.7, {true});
    Require(game.GetState().stars == 2, "After 120 seconds the result awards two stars.");

    game.Restart(11, Goal{ColorType::Red, 5});
    game.ContactScale(1, true);
    game.Update(1, {});
    game.Update(1.5, {false, false, game.GetState().targetLevel});
    for (int i = 0; i < 5; ++i) {
        game.Absorb(game.GetState().targetType);
    }
    game.Update(0.49, {});
    Require(game.GetState().outcome == Outcome::Playing, "A pressed scale must use the committed displayed color.");
    game.Update(0.02, {});
    Require(game.GetState().outcome == Outcome::Playing, "The scale waited for the judgment color update.");
    game.Update(0.01, {});
    Require(game.GetState().outcome == Outcome::Success, "A continuously pressed scale reevaluates its conditions.");

    game.Restart(12, Goal{ColorType::Red, 4});
    game.Update(0, {true});
    game.Update(1.5, {false, false, 5});
    game.ContactScale(1, true);
    game.Update(1, {});
    Require(game.GetState().level == 5 && game.GetState().outcome == Outcome::Playing,
        "A level above the target does not satisfy exact equality.");

    game.Restart(19);
    game.Update(150, {});
    game.Update(0.01, {});
    Require(game.GetState().outcome == Outcome::Failing, "Timeout must begin the failure animation.");
    game.UpdateUnscaled(1.49);
    Require(game.GetState().outcome == Outcome::Failing, "Results must wait for the source animation event.");
    game.UpdateUnscaled(0.02);
    Require(game.GetState().outcome == Outcome::Failure && game.GetState().stars == 0, "The fail event must display zero stars.");
    game.Restart(20);
    Require(game.GetState().outcome == Outcome::Playing && game.GetState().remaining == 150 &&
        game.GetState().score == 0 && game.GetState().level == 1 && game.GetState().scaleDepth == 0,
        "Restart leaves no session state or scale contacts behind.");
}

void CheckMovement()
{
    PlayerMotor motor({}, glm::quat(1, 0, 0, 0), -20, -53, 10);
    glm::vec3 position{};
    const auto move = [&](glm::vec3 delta) {
        position += delta;
        const bool grounded = position.y <= 0;
        position.y = std::max(0.0f, position.y);
        return MoveResult{position, grounded, false};
    };
    motor.Update(0.02f, {{0, 1}, false}, {}, 14, 10, move);
    Require(motor.GetMode() == MoveMode::Move, "Idle should enter Move.");
    motor.Update(0.02f, {{0, 1}, false}, {}, 14, 10, move);
    Require(position.z < 0, "Forward follows the converted camera.");
    motor.Update(0.02f, {{0, 1}, true}, {}, 14, 10, move);
    Require(motor.GetMode() == MoveMode::Jump, "Grounded jump enters Jump.");
    motor.Update(0.02f, {{}, false}, {}, 14, 10, move);
    Require(position.y > 0, "Jump applies upward displacement.");
    for (int i = 0; i < 70; ++i) {
        motor.Update(0.02f, {}, {}, 14, 10, move);
    }
    Require(motor.GetMode() == MoveMode::Idle && position.y == 0, "Landing returns to Idle.");
}
}

int main()
{
    try {
        std::mt19937 random(47);
        Require(GameRandom::Below(random, 6) == 0 && GameRandom::Below(random, 2) == 1,
            "Seed 47 must select the reference Windows goal on every platform.");
        CheckAbsorption();
        CheckGrowthAndColors();
        CheckResultAndRestart();
        CheckMovement();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
