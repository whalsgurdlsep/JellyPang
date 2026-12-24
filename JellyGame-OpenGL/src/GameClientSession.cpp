#include "GameClientSession.h"
#include "UnitySpace.h"

namespace StageFive {
using namespace StageTwo;

GameClientSession::GameClientSession(Game& game, std::uint32_t seed)
    : game(game), cameraOffset(UnitySpace::ConvertVector(StageAsset::Vec3(game.Scene().at("cameraOffset")))),
      cameraPosition(game.GetPlayer().GetPosition() + cameraOffset), placement(game.Placement()),
      smoothSeconds(game.Scene().at("cameraSmooth")), seed(seed)
{
}

glm::vec3 GameClientSession::CameraPosition() const
{
    return placement == game.Placement() ? cameraPosition : game.GetPlayer().GetPosition() + cameraOffset;
}

void GameClientSession::AdvanceWorld(double seconds, const Input& input, bool suspendTimer)
{
    if (placement != game.Placement()) {
        cameraPosition = CameraPosition();
        placement = game.Placement();
        cameraVelocity = glm::vec3(0);
    }
    game.Advance(seconds, input, suspendTimer, [this](float delta) { UpdateCamera(delta); });
}

void GameClientSession::UpdateCamera(float seconds)
{
    const auto destination = game.GetPhysics().PlayerPosition() + cameraOffset;
    const auto change = cameraPosition - destination;
    const float omega = 2.0f / std::max(0.0001f, smoothSeconds);
    const float x = omega * seconds;
    const float decay = 1 / (1 + x + 0.48f * x * x + 0.235f * x * x * x);
    const auto temporary = (cameraVelocity + omega * change) * seconds;
    cameraVelocity = (cameraVelocity - omega * temporary) * decay;
    cameraPosition = destination + (change + temporary) * decay;
}

void GameClientSession::Restart()
{
    game.Restart(++seed);
}

void GameClientSession::Advance(Screen screen, bool acceptsGameInput, bool advanceWorld, double seconds, Input input,
    bool subdivideFrame)
{
    const bool helpOpen = screen == Screen::Help;
    // The world keeps updating behind Help while the HUD timer is suspended.
    game.SetPaused(screen != Screen::Game && !helpOpen);
    if (!advanceWorld) {
        return;
    }
    input = acceptsGameInput ? input : Input{};
    input.togglePause = false;
    if (!subdivideFrame || game.IsPaused() || seconds <= 0) {
        AdvanceWorld(seconds, input, helpOpen);
        return;
    }
    // A 30 FPS render frame can drive two updates with the same held input. Edges belong to the first update.
    AdvanceWorld(seconds * 0.5, input, helpOpen);
    input.jump = false;
    input.commands = {};
    AdvanceWorld(seconds * 0.5, input, helpOpen);
}

GameClientFrame GameClientSession::ReadFrame(Screen screen) const
{
    GameClientFrame frame;
    const auto& status = game.GetSession().GetState();
    if ((screen == Screen::Game || screen == Screen::Help) &&
        (status.outcome == Outcome::Success || status.outcome == Outcome::Failure)) {
        frame.resultStars = status.stars;
    }
    frame.footsteps = screen == Screen::Game && status.outcome == Outcome::Playing &&
        game.GetPlayer().GetMode() == MoveMode::Move;
    frame.steppingMilk = game.GetPhysics().IsSteppingMilk();
    return frame;
}
}
