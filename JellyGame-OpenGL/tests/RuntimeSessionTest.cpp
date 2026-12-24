#include "AndroidPerformancePolicy.h"
#include "FrameClock.h"
#include "FrameProfiler.h"
#include "PlatformFrame.h"
#include "RuntimeSession.h"
#include "ScreenLayout.h"
#include "TouchControls.h"
#include "UnitySpace.h"
#ifdef JELLYGAME_TEST_USER_FILES
#include "UserFiles.h"
#endif

#include <glm/gtc/matrix_transform.hpp>

#include <cmath>
#include <chrono>
#include <filesystem>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <vector>

namespace {
void CheckTouchControls();
void Require(bool value, const char* message)
{
    if (!value) {
        throw std::runtime_error(message);
    }
}

void CheckFrameProfiler()
{
    FrameProfiler profiler;
    Require(profiler.Summarize().count == 0, "An empty profiler must have no samples.");
    for (int frame = 0; frame < 19; ++frame) {
        profiler.Add({10, 2, 3, 4, 1});
    }
    profiler.Add({100, 20, 30, 40, 5});
    const auto stats = profiler.Summarize();
    Require(stats.count == 20 && stats.p95Ms == 10 && stats.maxMs == 100,
        "The rolling percentile or worst frame did not retain the expected spike.");
    Require(std::abs(stats.fps - 1000.0 / 14.5) < 0.001 && std::abs(stats.gameMs - 2.9) < 0.001 &&
        std::abs(stats.renderCpuMs - 4.35) < 0.001 && std::abs(stats.swapWaitMs - 5.8) < 0.001,
        "Frame and stage averages were incorrect.");
    Require(stats.slowFrames == 1 && std::abs(stats.fixedSteps - 1.2) < 0.001,
        "Slow frames or fixed steps were not counted.");
    for (std::size_t frame = 0; frame < FrameProfiler::capacity; ++frame) {
        profiler.Add({20, 1, 2, 3, 1});
    }
    const auto recent = profiler.Summarize();
    Require(recent.count == FrameProfiler::capacity && recent.maxMs == 20 && recent.fps == 50,
        "Expired samples continued to affect the rolling statistics.");
}

void CheckTouchControls()
{
    StageTen::TouchControls controls;
    Require(!controls.Press(1, {0.5f, 0.5f}), "A tap in the world claimed a virtual control.");
    Require(controls.Press(10, StageTen::moveCenter) && controls.Press(20, StageTen::jumpCenter),
        "Movement and jump did not independently claim both fingers.");
    controls.Move(10, StageTen::moveCenter + StageTen::moveRadius);
    const auto axes = controls.Axes();
    Require(axes.x > 0.7f && axes.y > 0.7f && glm::length(axes) <= 1.0001f,
        "The diagonal stick should produce a bounded forward/right axis.");
    controls.Release(20);
    Require(controls.TakeJump() && !controls.TakeJump() && !controls.JumpHeld() && controls.Axes() == axes,
        "A jump that starts and ends between frames must survive without releasing movement.");
    controls.Release(10);
    Require(controls.Axes() == glm::vec2(0), "Releasing the stick must clear the axis.");
    Require(controls.Press(10, StageTen::moveCenter) && controls.Press(20, StageTen::jumpCenter),
        "The controls must accept new fingers after both are released.");
    controls.Move(10, StageTen::moveCenter + StageTen::moveRadius);
    controls.Release(20, true);
    Require(!controls.TakeJump() && !controls.JumpHeld() && controls.Axes() == axes,
        "Cancelling the jump must discard its pending input without releasing movement.");
    Require(controls.Press(30, StageTen::jumpCenter), "Jump button could not be pressed after release.");
    controls.Reset();
    Require(!controls.TakeJump() && !controls.JumpHeld() && controls.Axes() == glm::vec2(0),
        "Focus reset must clear queued and held controls.");
}

void CheckCoordinates()
{
    const glm::vec3 a(0.5f, 0.0f, 0.0f), b(2.0f, 1.0f, -1.0f), c(1.0f, 0.0f, 2.0f);
    const glm::vec3 normal = glm::cross(b - a, c - a);
    std::vector<unsigned int> indices{0, 1, 2};
    UnitySpace::ConvertTriangles(indices);
    const glm::vec3 vertices[]{UnitySpace::ConvertVector(a), UnitySpace::ConvertVector(b),
        UnitySpace::ConvertVector(c)};
    Require(glm::length(glm::cross(vertices[indices[1]] - vertices[0],
        vertices[indices[2]] - vertices[0]) - UnitySpace::ConvertVector(normal)) < 0.0001f,
        "Reflected asymmetric triangle faces the wrong way.");
    const glm::vec4 tangent = UnitySpace::ConvertTangent({1, 2, 3, -1});
    Require(tangent == glm::vec4(1, 2, -3, 1), "Tangent parity was lost.");

    const glm::quat parentRotation = glm::angleAxis(0.9f, glm::normalize(glm::vec3(1, 3, 2)));
    const glm::quat childRotation = glm::angleAxis(0.7f, glm::normalize(glm::vec3(-1, 1, 2)));
    const glm::vec3 parentPosition(3, -2, 8), childPosition(-2, 3, 2), childScale(-1, 2, 1.5f);
    const glm::mat4 parent = UnitySpace::MakeTransform(parentPosition, parentRotation, {1, 1, 1});
    const glm::mat4 child = UnitySpace::MakeTransform(childPosition, childRotation, childScale);
    const glm::mat4 converted = UnitySpace::MakeTransform(UnitySpace::ConvertVector(parentPosition),
        UnitySpace::ConvertRotation(parentRotation), {1, 1, 1}) *
        UnitySpace::MakeTransform(UnitySpace::ConvertVector(childPosition),
            UnitySpace::ConvertRotation(childRotation), childScale);
    Require(glm::length(glm::vec3(converted * glm::vec4(UnitySpace::ConvertVector(c), 1)) -
        UnitySpace::ConvertVector(glm::vec3(parent * child * glm::vec4(c, 1)))) < 0.0001f,
        "Reflected hierarchy does not preserve rotated negative-scale child position.");
    Require(UnitySpace::ReversesWinding(converted), "Negative scale does not flip front-face parity.");
    const glm::vec3 forward = UnitySpace::CameraInput(parentRotation, {0, 1});
    const glm::vec3 unityForward = parentRotation * glm::vec3(0, 0, 1);
    Require(glm::length(forward - glm::normalize(UnitySpace::ConvertVector(
        {unityForward.x, 0, unityForward.z}))) < 0.0001f, "Camera-relative forward was flipped.");
    const glm::vec3 right = UnitySpace::CameraInput(parentRotation, {1, 0});
    const glm::vec3 unityRight = parentRotation * glm::vec3(1, 0, 0);
    Require(glm::length(right - glm::normalize(UnitySpace::ConvertVector(
        {unityRight.x, 0, unityRight.z}))) < 0.0001f, "Rolled camera right axis differs from Unity.");
}

void CheckClock()
{
    FrameClock clock(0.02, 0.33333334);
    std::vector<FramePhase> phases;
    auto record = [&](const FrameEvent& event) { phases.push_back(event.phase); };
    clock.Advance(0.047, 1.0, record);
    Require(phases == std::vector<FramePhase>{FramePhase::Input,
        FramePhase::FixedUpdate, FramePhase::Physics, FramePhase::PhysicsEvents,
        FramePhase::FixedUpdate, FramePhase::Physics, FramePhase::PhysicsEvents,
        FramePhase::Update, FramePhase::LateUpdate, FramePhase::Ui},
        "The fixed, physics and frame event order differs.");
    phases.clear();
    clock.Advance(0.7, 0.0, [&](const FrameEvent& event) {
        record(event);
        Require(event.deltaSeconds == (event.phase == FramePhase::Ui || event.phase == FramePhase::Input
            ? 0.7 : 0.0), "Paused time advanced in the wrong clock.");
    });
    Require(phases == std::vector<FramePhase>{FramePhase::Input, FramePhase::Update,
        FramePhase::LateUpdate, FramePhase::Ui}, "Physics did not pause.");

    int physicsSteps = 0;
    clock.Advance(0.013, 1.0, [&](const FrameEvent& event) {
        physicsSteps += event.phase == FramePhase::Physics ? 1 : 0;
    });
    Require(physicsSteps == 1, "The fixed clock lost its pending remainder during pause.");
    physicsSteps = 0;
    clock.Advance(2.0, 1.0, [&](const FrameEvent& event) {
        physicsSteps += event.phase == FramePhase::Physics ? 1 : 0;
        if (event.phase == FramePhase::Update) {
            Require(std::abs(event.deltaSeconds - 0.33333334) < 0.0000001, "Missing simulation delta cap.");
        }
        if (event.phase == FramePhase::Ui) {
            Require(event.deltaSeconds == 2.0, "UI delta was capped.");
        }
    });
    Require(physicsSteps == 16, "The catch-up step count is wrong.");
}

void CheckPlatformFrame()
{
    PlatformFrame clock;
    clock.Reset(10.0);
    Require(std::abs(clock.Sample(10.025) - 0.025) < 1e-9, "Normal frame time was lost.");
    clock.Reset(90.0);
    Require(std::abs(clock.Sample(90.016) - 0.016) < 1e-9, "Background time leaked into the next frame.");
    const auto canvas = CanvasViewport::Fit({{100, 0}, {1800, 1000}});
    const auto center = canvas.ToCanvas({1000, 500});
    Require(glm::length(center - glm::vec2(0.5f)) < 0.0001f, "Safe-area letterboxing shifted the UI hit point.");
    Require(glm::length(canvas.ToSurface(center) - glm::vec2(1000, 500)) < 0.0001f,
        "Drawing and hit testing use different transforms.");

    const auto wide = StageTen::ScreenLayout::Make({2340, 1080}, {{0, 144}, {2277, 936}});
    Require(StageTen::ScreenLayout::IsTouchOnSurface({0.01f, 0.5f}) &&
        StageTen::ScreenLayout::IsTouchOnSurface({1.0f, 0.0f}) &&
        !StageTen::ScreenLayout::IsTouchOnSurface({-0.01f, 0.5f}) &&
        !StageTen::ScreenLayout::IsTouchOnSurface({0.5f, 1.01f}),
        "Only motion outside the SDL surface should cancel a captured finger.");
    Require(wide.WorldRenderSize({2340, 1080}) == glm::uvec2(1872, 864),
        "World resolution should use 80 percent of the full output, including the area outside the HUD.");
    Require(std::abs(wide.WorldAspect() - 2340.0f / 1080) < 0.0001f,
        "The world camera must use the output aspect, not the safe UI aspect.");
    Require(wide.ui.origin == glm::vec2(306.5f, 144) && wide.ui.size == glm::vec2(1664, 936),
        "The HUD must retain its aspect within the safe area on a wide screen.");
    const auto rect = wide.UiRect();
    Require(std::abs(rect.y) < 0.0001f && std::abs(rect.w - 936.0f / 1080) < 0.0001f,
        "Full-screen artwork must use the safe artwork bounds in bottom-left coordinates.");
    const auto wideCover = wide.CoverRect();
    Require(std::abs(wideCover.z - 1) < 0.0001f && std::abs(wideCover.w - 1.21875f) < 0.0001f &&
        std::abs(wideCover.y + 0.109375f) < 0.0001f,
        "Wide title artwork must cover the whole screen without changing its aspect.");
    const glm::vec4 worldClip{0.2f, -0.4f, 0.5f, 2};
    const auto uiClip = wide.WorldToUiClip() * worldClip;
    const auto worldPoint = CanvasViewport{{}, wide.surfaceSize}.ToSurface((glm::vec2(worldClip) / worldClip.w + 1.0f) * 0.5f);
    const auto uiPoint = wide.ui.ToSurface((glm::vec2(uiClip) / uiClip.w + 1.0f) * 0.5f);
    Require(glm::length(worldPoint - uiPoint) < 0.001f && uiClip.w == worldClip.w,
        "World-space effects must stay on the same output pixel through the safe UI projection.");
    const auto moveOffset = wide.HudOffset(StageTen::HudAnchor::BottomLeft);
    const auto jumpOffset = wide.HudOffset(StageTen::HudAnchor::BottomRight);
    const auto movePoint = wide.ui.ToSurface(StageTen::moveCenter + moveOffset);
    const auto jumpPoint = wide.ui.ToSurface(StageTen::jumpCenter + jumpOffset);
    Require(glm::length(movePoint - glm::vec2(266.24f, 846.0f)) < 0.001f &&
        glm::length(jumpPoint - glm::vec2(2010.76f, 846.0f)) < 0.001f,
        "Controls must sit inward and higher, with mirrored centers about the safe-area center.");
    StageTen::TouchControls wideControls;
    wideControls.SetOffsets(moveOffset, jumpOffset);
    Require(!wideControls.Press(1, StageTen::jumpCenter), "The old inset button position must no longer respond.");
    Require(wideControls.Press(2, wide.ui.ToCanvas(jumpPoint)) && wideControls.TakeJump(),
        "Touch and rendering must share the same safe button positions on a wide screen.");
    Require(wideControls.Press(3, wide.ui.ToCanvas(movePoint)), "Left edge movement control must accept touch.");
    wideControls.Move(3, wide.ui.ToCanvas(movePoint) + StageTen::moveRadius);
    Require(wideControls.Axes().x > 0.7f && wideControls.Axes().y > 0.7f,
        "The shifted stick must still measure movement from its rendered center.");

    const CanvasViewport hiddenBars{{81, 144}, {2115, 936}};
    const CanvasViewport cutoutOnly{{81, 0}, {2259, 1080}};
    const auto edgeHud = StageTen::ScreenLayout::Make({2340, 1080}, hiddenBars, cutoutOnly);
    Require(edgeHud.ui.origin == wide.ui.origin && edgeHud.ui.size == wide.ui.size,
        "Using visible system insets for the HUD must preserve the authored panel area.");
    const auto timerTop = edgeHud.ui.ToSurface(glm::vec2(.5f, 1) + edgeHud.HudOffset(StageTen::HudAnchor::Top));
    Require(glm::length(timerTop - glm::vec2(1210.5f, 0)) < 0.001f,
        "The timer must reach the visible top edge when the status bar is hidden.");
    const auto widePanel = edgeHud.CenteredPanelViewport();
    Require(widePanel.origin == glm::vec2(210, 0) && widePanel.size == glm::vec2(1920, 1080),
        "The prologue must fill the visible height and center the uncropped panel on the S22.");
    using StageFive::Screen;
    const auto gamePanel = edgeHud.ViewportFor(Screen::Settings);
    Require(gamePanel.origin == glm::vec2(338, 72) && gamePanel.size == edgeHud.ui.size,
        "Game panels must center on the S22 without growing beyond the gameplay UI scale.");
    Require(gamePanel.ToCanvas({1170, 540}) == glm::vec2(0.5f),
        "Centered game panels must map touches through the same viewport.");
    for (const auto screen : {Screen::GameAudio, Screen::Help, Screen::Result, Screen::GameMenu}) {
        const auto panel = edgeHud.ViewportFor(screen);
        Require(panel.origin == gamePanel.origin && panel.size == gamePanel.size,
            "Opening a game overlay must not shift the canvas or its touch targets.");
    }
    Require(edgeHud.ViewportFor(Screen::Game).origin == edgeHud.ui.origin &&
        edgeHud.ViewportFor(Screen::Menu).size == widePanel.size,
        "Game panel centering must preserve the HUD and title menu layouts.");

    const auto standard = StageTen::ScreenLayout::Make({1280, 720}, {{}, {1280, 720}});
    Require(standard.ui.origin == glm::vec2(0) && standard.ui.size == standard.surfaceSize,
        "A 16:9 display without insets should use the whole display for UI.");
    const auto tablet = StageTen::ScreenLayout::Make({1024, 768}, {{}, {1024, 768}});
    Require(tablet.ui.origin == glm::vec2(0, 96) && tablet.ui.size == glm::vec2(1024, 576) &&
        tablet.WorldRenderSize({2048, 1536}) == glm::uvec2(1638, 1229),
        "A 4:3 display must fill the world while fitting the HUD and scaling the physical pixels.");
    Require(std::abs(tablet.HudOffset(StageTen::HudAnchor::Top).y - 96.0f / 576) < 0.0001f &&
        std::abs(tablet.HudOffset(StageTen::HudAnchor::BottomLeft).y + 96.0f / 576) < 0.0001f,
        "A 4:3 display must also anchor HUD and buttons to the actual top and bottom edges.");
    const auto tabletCover = tablet.CoverRect();
    Require(std::abs(tabletCover.z - 4.0f / 3) < 0.0001f && std::abs(tabletCover.w - 1) < 0.0001f,
        "A narrow display must cover its full height and crop only the sides of the title artwork.");
    const auto tabletPanel = tablet.CenteredPanelViewport();
    Require(tabletPanel.origin == glm::vec2(0, 96) && tabletPanel.size == glm::vec2(1024, 576),
        "On 4:3, the prologue must retain the full panel and center its unavoidable vertical margins.");
    Require(tablet.ViewportFor(Screen::GameMenu).ToCanvas({512, 384}) == glm::vec2(0.5f) &&
        standard.ViewportFor(Screen::GameMenu).ToCanvas({640, 360}) == glm::vec2(0.5f),
        "The return-to-title panel must remain centered on 4:3 and 16:9 screens.");
}

void CheckMobileGraphics()
{
    using StageTen::GraphicsSettings;
    const auto defaults = GraphicsSettings::FromPacked(GraphicsSettings{}.Packed());
    Require(defaults.scalePercent == 80 && defaults.frameLimit == 60, "Mobile graphics defaults changed.");
    const auto high = GraphicsSettings::FromValues(100, 120);
    const auto low = GraphicsSettings::FromValues(60, 60);
    const auto invalid = GraphicsSettings::FromValues(0, 90);
    Require(invalid.Packed() == defaults.Packed(), "Unsupported graphics settings must use the defaults.");
    Require(GraphicsSettings::FromPacked(high.Packed()).frameLimit == 120,
        "Both saved settings must survive transfer to the render loop.");
    constexpr glm::uvec2 output{2340, 1080};
    Require(StageTen::ScreenLayout::WorldRenderSize(output, high.scalePercent) == output &&
        StageTen::ScreenLayout::WorldRenderSize(output, low.scalePercent) == glm::uvec2(1404, 648),
        "Graphics quality must scale only the internal world target.");

    StageTen::FrameLimiter limiter;
    limiter.BeginFrame(100'000'000, defaults);
    Require(limiter.Remaining(105'000'000) == 11'666'667 && limiter.Remaining(120'000'000) == 0,
        "The 60 FPS cap must wait only for unused frame time.");
    limiter.BeginFrame(125'000'000, high);
    Require(limiter.Remaining(125'000'000) == 8'333'334 && limiter.Remaining(135'000'000) == 0,
        "Changing the cap must start a new interval at the current frame.");
    limiter.Reset();
    Require(limiter.Remaining(125'000'000) == 0, "A stale deadline must be discarded on suspend.");

    limiter.BeginFrame(100'000'000, defaults);
    limiter.BeginFrame(118'000'000, defaults);
    Require(limiter.Remaining(118'000'000) == 15'333'334,
        "A short wake-up delay must not move the next frame deadline.");
    limiter.BeginFrame(135'000'000, defaults);
    Require(limiter.Remaining(135'000'000) == 15'000'001,
        "Consecutive wake-up delays must not accumulate in the pacing schedule.");
    limiter.BeginFrame(170'000'000, defaults);
    Require(limiter.Remaining(170'000'000) == 16'666'667,
        "Missing a full interval must start a new schedule without catch-up frames.");

    StageTen::AndroidPerformancePolicy policy;
    policy.SetPreference(high);
    policy.ApplyThermalStatus(3);
    for (int frame = 0; frame < 360; ++frame) {
        policy.ObserveFrame(1.0 / 30, 0);
    }
    Require(policy.Applied().Packed() == high.Packed(),
        "Automatic adjustment must be off by default for both heat and load.");
    policy.SetPreference(high, true);
    policy.ApplyThermalStatus(3);
    Require(policy.Applied().Packed() == GraphicsSettings{60, 30}.Packed(),
        "Severe heat must apply the fallback when enabled.");
    policy.SetPreference(high, false);
    Require(policy.Applied().Packed() == high.Packed(), "Turning adjustment off must restore the preference.");
    policy.SetPreference(high, true);
    for (int frame = 0; frame < 125; ++frame) {
        policy.ObserveFrame(1.0 / 60, 0);
    }
    Require(policy.Applied().Packed() == GraphicsSettings{100, 60}.Packed(),
        "A sustained 60 FPS should lower the requested 120 FPS cap before reducing quality.");
    for (int frame = 0; frame < 188; ++frame) {
        policy.ObserveFrame(1.0 / 30, 0);
    }
    Require(policy.Applied().Packed() == GraphicsSettings{60, 30}.Packed(),
        "The Android fallback should try lower quality at 60 FPS before adopting the 30 FPS cap.");
    policy.ApplyThermalStatus(3);
    for (int frame = 0; frame < 480; ++frame) {
        policy.ObserveFrame(1.0 / 30, 2);
    }
    Require(policy.Applied().frameLimit == 30, "A warm device must not recover while thermally constrained.");
    for (int frame = 0; frame < 375; ++frame) {
        policy.ObserveFrame(1.0 / 30, 0);
    }
    Require(policy.Applied().Packed() == GraphicsSettings{60, 60}.Packed(),
        "Recovery should resume 60 FPS at the lowest quality first.");
    const auto manual = GraphicsSettings::FromValues(100, 30);
    Require(manual.Packed() == 100030 && GraphicsSettings::FromPacked(manual.Packed(true)).frameLimit == 30 &&
        GraphicsSettings::Automatic(manual.Packed(true)) && !GraphicsSettings::Automatic(manual.Packed()),
        "Manual 30 FPS and automatic adjustment must transfer independently.");
    policy.SetPreference(manual, true);
    policy.ApplyThermalStatus(3);
    for (int frame = 0; frame < 1200; ++frame) {
        policy.ObserveFrame(1.0 / 30, 0);
        Require(policy.Applied().frameLimit == 30, "Recovery must respect a manual 30 FPS cap.");
    }
    Require(policy.Applied().scalePercent == 100, "Manual 30 FPS must still recover quality.");
    limiter.BeginFrame(100'000'000, GraphicsSettings{60, 30});
    Require(limiter.Remaining(100'000'000) == 33'333'334, "The fallback must actually pace at 30 FPS.");
}

void CheckSharedSession()
{
    StageTwo::Rules rules;
    rules.scales = {2, 3, 4, 5, 6};
    StageTwo::RuntimeSession runtime(rules, 0.02, 0.33, 47);
    int steps = 0;
    const auto advance = [&](const FrameEvent& frame, bool) { steps += frame.phase == FramePhase::Physics; };
    const auto initial = runtime.RulesSession().GetState().remaining;
    runtime.Advance(0.04, {}, true, advance);
    Require(steps == 2 && runtime.RulesSession().GetState().remaining == initial,
        "Help must suspend the countdown while the world advances.");
    runtime.SetPaused(true);
    runtime.Advance(0.5, {}, false, advance);
    Require(steps == 2 && runtime.RulesSession().GetState().remaining == initial,
        "Settings pause must keep the world and countdown stopped.");
    runtime.SetPaused(false);
    runtime.Advance(0.04, {}, false, advance);
    Require(steps == 4 && runtime.RulesSession().GetState().remaining < initial,
        "The world and countdown did not resume.");
    runtime.Restart(48);
    Require(runtime.RulesSession().GetState().remaining == initial && !runtime.IsPaused(),
        "Restart did not recreate session time and pause state.");
}

void CheckContentAndUserFiles()
{
    const StageAsset::ContentSource content([](const auto& path) -> std::unique_ptr<std::istream> {
        return path == "play.json" ? std::make_unique<std::istringstream>("{\"fixedSeconds\":0.02}") : nullptr;
    });
    Require(content.ReadJson("play.json").at("fixedSeconds") == 0.02, "Bundled JSON was not read through the shared parser.");
    bool mentionedAsset = false;
    try {
        (void)content.LoadGeometry("models/absent.jgm", "mesh-7");
    } catch (const std::exception& error) {
        const std::string_view message(error.what());
        mentionedAsset = message.find("models") != std::string_view::npos && message.find("mesh-7") != std::string_view::npos;
    }
    Require(mentionedAsset, "Missing geometry must report the path and asset ID.");

#ifdef JELLYGAME_TEST_USER_FILES
    const auto directory = std::filesystem::temp_directory_path() /
        ("jellygame-runtime-test-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    const UserFiles files(directory);
    Require(files.ReadVolumes() == Volumes{0.5f, 0.5f}, "First-run volume defaults changed.");
    Require(files.WriteVolumes({0.1f, 0.8f}) && files.WriteVolumes({0.2f, 0.7f}), "User volume settings could not be saved twice.");
    Require(UserFiles(directory).ReadVolumes() == Volumes{0.2f, 0.7f}, "Volume changes did not survive a restart.");
    std::filesystem::remove(directory / "volume.v1");
    std::filesystem::remove(directory);
#endif
}
}

int main()
{
    try {
        CheckFrameProfiler();
        CheckTouchControls();
        CheckCoordinates();
        CheckClock();
        CheckPlatformFrame();
        CheckMobileGraphics();
        CheckSharedSession();
        CheckContentAndUserFiles();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
