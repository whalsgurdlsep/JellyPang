#include "OpenGlUiRenderer.h"

#include "GameAudio.h"
#include "GameSimulation.h"

#include <glm/gtc/matrix_transform.hpp>

#include <iostream>
#include <map>
#include <utility>

namespace StageFive {
namespace {
using namespace StageRender;

Geometry MakeQuad()
{
    return {{{{0, 0, 0}, {0, 0}}, {{1, 0, 0}, {1, 0}}, {{1, 1, 0}, {1, 1}}, {{0, 1, 0}, {0, 1}}},
        {0, 1, 2, 0, 2, 3}, {{0, 6}}};
}

}

class Presentation::State {
public:
    State(const fs::path& root, IWICImagingFactory* images, const Json& manifest, bool silent,
        StageTwo::EventSink report, UserFiles userFiles) try
        : root(root), images(images), audio(root, manifest.at("clips"), silent),
          ui(manifest, audio, std::move(report), std::move(userFiles)), quad(MakeQuad())
    {
        for (const auto& file : ui.PreloadFiles()) {
            GetTexture(file);
        }
    }
    catch (const Json::exception& error) {
        throw std::runtime_error(std::string("presentation.json: ") + error.what());
    }

    const std::shared_ptr<Texture>& GetTexture(const std::string& file)
    {
        auto& texture = textures[file];
        if (!texture) {
            texture = LoadTexture(images, root / fs::u8path(file), true, false, GL_CLAMP_TO_EDGE, GL_CLAMP_TO_EDGE);
        }
        return texture;
    }

    void DrawSprite(const SampleProgram& program, const glm::mat4& projection, const StageTen::Sprite& sprite)
    {
        auto model = glm::translate(projection, glm::vec3(sprite.origin, 0));
        model = glm::scale(model, glm::vec3(sprite.size, 1));
        Material material;
        material.color = sprite.tint;
        if (!sprite.file.empty()) {
            material.texture = GetTexture(sprite.file);
        }
        material.offset = glm::vec2(sprite.uvRect);
        material.scale = {sprite.uvRect.z, sprite.uvRect.w};
        if (sprite.primitive == StageTen::Primitive::Arrow) {
            material.offset = sprite.arrowDirection;
            program.Apply(model, material, 3);
        } else {
            program.Apply(model, material, sprite.primitive == StageTen::Primitive::Glyph ? 2 : material.texture ? 1 : 0);
        }
        quad.Draw(0);
    }

    fs::path root;
    IWICImagingFactory* images;
    Audio audio;
    Ui ui;
    MeshBuffer quad;
    std::map<std::string, std::shared_ptr<Texture>> textures;
};

Presentation::Presentation(const fs::path& root, IWICImagingFactory* images, bool silent, StageTwo::EventSink report,
    UserFiles userFiles)
    : state(std::make_unique<State>(root, images, ContentSource(root).ReadJson("presentation.json"), silent,
          std::move(report), std::move(userFiles)))
{
}

Presentation::~Presentation() = default;

Screen Presentation::GetScreen() const
{
    return state->ui.GetScreen();
}

bool Presentation::HasWorld() const
{
    return state->ui.HasWorld();
}

bool Presentation::ShowsMinimap() const
{
    return state->ui.ShowsMinimap();
}

bool Presentation::AcceptsGameInput() const
{
    return state->ui.AcceptsGameInput();
}

Command Presentation::Update(const ScreenInput& input, double seconds, bool blockGameActions)
{
    return state->ui.Update(input, seconds, blockGameActions);
}

void Presentation::SyncOnline(OnlinePanel& panel, const StageAsset::Json& scene)
{
    state->ui.SyncOnline(panel, scene);
}

void Presentation::ShowResult(int stars)
{
    state->ui.ShowResult(stars);
}

void Presentation::HandleEvent(std::string_view event, std::size_t)
{
    state->ui.HandleEvent(event);
}

void Presentation::SetSuspended(bool suspended)
{
    if (suspended) {
        state->ui.ResetInput();
    }
    state->audio.SetSuspended(suspended);
}

void Presentation::SetFootsteps(bool moving, bool milk)
{
    state->audio.SetFootsteps(moving, milk);
}

void Presentation::Draw(const SampleProgram& program, const StageTwo::Status& status, int width, int height,
    const glm::mat4& viewProjection, const glm::vec3& player, bool goalReached)
{
    const auto surface = glm::vec2(width, height);
    const auto scale = CanvasViewport::Fit({{}, surface}).size / surface;
    auto projection = glm::translate(glm::scale(glm::mat4(1), glm::vec3(scale, 1)), glm::vec3(-1, -1, 0));
    projection = glm::scale(projection, glm::vec3(2, 2, 1));
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);
    glEnable(GL_FRAMEBUFFER_SRGB);
    glEnable(GL_BLEND);
    glBlendEquation(GL_FUNC_ADD);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    if (!HasWorld()) {
        glViewport(0, 0, width, height);
        glClearColor(0, 0, 0, 1);
        glClear(GL_COLOR_BUFFER_BIT);
    }
    bool displayColors = false;
    for (const auto& sprite : state->ui.Draw(status, goalReached, viewProjection, player, scale)) {
        // The shared HUD defines solid fills and glyphs in display RGB, as in
        // the mobile UNORM composite. Artwork textures are sampled in linear RGB.
        const bool hudColor = sprite.hudAnchor != StageTen::HudAnchor::None &&
            (sprite.file.empty() || sprite.primitive == StageTen::Primitive::Glyph);
        if (displayColors != hudColor) {
            displayColors = hudColor;
            if (displayColors) {
                glDisable(GL_FRAMEBUFFER_SRGB);
            } else {
                glEnable(GL_FRAMEBUFFER_SRGB);
            }
        }
        state->DrawSprite(program, projection, sprite);
    }
    if (displayColors) {
        glEnable(GL_FRAMEBUFFER_SRGB);
    }
}

void Presentation::SetCaptureView(std::wstring_view view)
{
    state->ui.SetCaptureView(fs::path(view).u8string());
}

void Presentation::Verify(const fs::path& root, const Json& scene, const StageTwo::EventSink& report)
{
    const auto manifest = ContentSource(root).ReadJson("presentation.json");
    for (const auto& layer : manifest.at("layers")) {
        const auto& rect = layer.at("rect");
        if (rect.at("width").get<float>() <= 0 || rect.at("height").get<float>() <= 0 || layer.at("id").get<std::string>().empty() ||
            !fs::is_regular_file(root / fs::u8path(layer.at("file").get<std::string>()))) {
            throw std::runtime_error("Missing or invalid exported Stage 5 UI layer.");
        }
    }
    const auto require = [](bool success, const char* message) {
        if (!success) {
            throw std::runtime_error(message);
        }
    };
    Flow flow;
    flow.slides.fill(0.5f);
    flow.Update(0, true, false, false, {});
    require(flow.screen == Screen::FirstLoading, "Title startup did not launch loading.");
    flow.Update(1, true, false, false, "StartBtn");
    require(flow.screen == Screen::FirstLoading, "Loading accepted repeated input.");
    flow.Update(3, false, false, false, {});
    flow.Update(0, false, false, false, "StartBtn");
    flow.Update(0.1, true, false, false, {});
    require(flow.screen == Screen::Prologue && flow.page == 0, "Prologue accepted input during a slide.");
    for (int page = 0; page < 3; ++page) {
        flow.Update(0.55, true, false, false, {});
    }
    require(flow.screen == Screen::GameLoading, "Third prologue page did not start game loading.");
    require(flow.Update(1, false, false, false, "retry") == Command::Restart &&
        flow.screen == Screen::Game, "Game did not start once.");
    flow.Update(0, false, true, false, {});
    flow.Update(0, false, false, false, "audio");
    require(flow.screen == Screen::GameAudio, "In-game sound settings did not open.");
    flow.Update(0, false, true, false, {});
    require(flow.screen == Screen::Settings, "Closing sound settings resumed the game prematurely.");
    flow.Update(0, false, false, false, "continue");
    flow.Update(0, false, false, false, "help");
    require(flow.screen == Screen::Help, "Help did not open from the gameplay HUD.");
    flow.Update(0, false, false, false, "close");
    flow.Set(Screen::Result);
    flow.Update(0.1, false, false, false, "retry");
    require(flow.screen == Screen::Result, "Result accepted a click during the entrance animation.");
    flow.Update(1, false, false, false, "retry");
    require(flow.Update(1, false, false, false, {}) == Command::Restart, "Retry failed to commit a new game.");
    flow.Update(0, false, false, true, {});
    require(flow.Update(0, false, false, false, "title") == Command::Title &&
        flow.screen == Screen::Title, "Title return did not reset the title flow.");
    Audio::Verify(root, manifest.at("clips"));
    bool machineSpawned = false;
    StageTwo::Game game(root, scene, 47, [&](std::string_view event, std::size_t value) {
        machineSpawned |= event == "MachineSpawn";
        if (report) {
            report(event, value);
        }
    });
    const auto remaining = [&]() { return game.GetSession().GetState().remaining; };
    const auto outcome = [&]() { return game.GetSession().GetState().outcome; };
    const auto tick = [&](int count, bool freezeTimer = false) {
        for (int frame = 0; frame < count; ++frame) {
            game.Advance(1.0 / 15.0, {}, freezeTimer);
        }
    };
    flow.Set(Screen::Game);
    game.SetPaused(false);
    tick(15);
    const double before = remaining();
    flow.Update(0, false, true, false, {});
    game.SetPaused(true);
    tick(75);
    require(flow.screen == Screen::Settings && remaining() == before && !machineSpawned,
        "Opening settings advanced the game clock or machines.");
    flow.Update(0, false, false, false, "continue");
    flow.Update(0, false, false, false, "help");
    game.SetPaused(false);
    tick(75, flow.screen == Screen::Help);
    require(remaining() == before && machineSpawned, "Help did not preserve the countdown while the world advanced.");
    flow.Update(0, false, false, false, "close");
    tick(15);
    require(remaining() < before, "Closing help did not resume the timer.");
    tick(2265);
    require(outcome() == StageTwo::Outcome::Failure && game.GetSession().GetState().stars == 0,
        "Stage 5 full-session timeout failed.");
    flow.stars = game.GetSession().GetState().stars;
    flow.Set(Screen::Result);
    flow.Update(2, false, false, false, "retry");
    if (flow.Update(1, false, false, false, {}) == Command::Restart) {
        game.Restart(48);
    }
    require(outcome() == StageTwo::Outcome::Playing && remaining() == game.GetSession().GetRules().limitSeconds &&
        game.GetSession().GetState().level == 1 && game.GetSession().GetState().score == 0,
        "Stage 5 retry did not reset the real game state.");
    game.PlaceAtScale();
    StageTwo::Input targetInput;
    targetInput.commands.setTarget = true;
    for (int frame = 0; frame < 120 && outcome() == StageTwo::Outcome::Playing; ++frame) {
        game.Advance(1.0 / 60.0, targetInput);
    }
    require(outcome() == StageTwo::Outcome::Success && game.GetSession().GetState().stars == 3,
        "Stage 5 retry could not clear on the physical scale.");
    flow.stars = game.GetSession().GetState().stars;
    flow.Set(Screen::Result);
    flow.Update(2, false, false, true, {});
    require(flow.Update(0, false, false, false, "title") == Command::Title,
        "Stage 5 success result did not support returning to the title.");
    if (report) {
        report("StageFiveUiLayersVerified", manifest.at("layers").size());
        report("StageFiveAudioClipsVerified", manifest.at("clips").size());
        report("StageFiveGameFlowVerified", 1);
    }
    std::cout << "Verified " << manifest.at("layers").size() << " exported UI layers and Stage 5 screen transitions.\n";
    std::cout << "Verified settings pause, Help countdown, machine activity, 150-second timeout, retry and scale success in the full game.\n";
}
}
