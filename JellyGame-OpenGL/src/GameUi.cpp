#include "GameUi.h"

#include "GameAudio.h"
#include "MinimapPlacement.h"
#include "UnitySpace.h"

#include <glm/gtc/constants.hpp>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <map>
#include <random>
#include <stdexcept>
#include <utility>

namespace StageFive {
namespace {
using namespace StageAsset;

constexpr std::array<std::string_view, 4> cardNames{"StartBtn", "HelpBtn", "OptionBtn", "ExitBtn"};
constexpr std::array<std::string_view, 3> effectNames{"effect-absorb", "effect-growth", "effect-milk"};
constexpr std::array<std::string_view, 15> screenNames{"title", "first-loading", "menu", "title-help",
    "title-audio", "title-exit", "prologue", "game-loading", "game", "settings", "audio", "help", "result", "game-menu", "online"};

struct Rect {
    glm::vec2 origin, size;

    bool Contains(glm::vec2 point) const
    {
        const auto local = point - origin;
        return local.x >= 0 && local.x <= size.x && local.y >= 0 && local.y <= size.y;
    }

    glm::vec2 Center() const { return origin + size * 0.5f; }

    bool Overlaps(const Rect& other) const
    {
        const auto gap = glm::abs(Center() - other.Center()) - (size + other.size) * 0.5f;
        return gap.x < 0.004f && gap.y < 0.006f;
    }
};

Rect ReadRect(const Json& source)
{
    return {{source.at("x"), source.at("y")}, {source.at("width"), source.at("height")}};
}

constexpr Rect onlineButton{{0.765f, 0.45f}, {0.19f, 0.10f}};
constexpr Rect leaveButton{{0.86f, 0.89f}, {0.12f, 0.08f}};

Rect PanelButton(std::size_t index, const OnlinePanel& panel)
{
    const auto count = panel.buttons.size();
    if (index + 1 == count) {
        return {{0.06f, 0.835f}, {0.13f, 0.08f}};
    }
    if (panel.results) {
        return {{count == 2 ? 0.36f : 0.21f + index * 0.30f, 0.13f}, {0.28f, 0.085f}};
    }
    if (panel.editingName) {
        if (index >= 36) {
            return {{0.146f + (index - 36) * 0.24f, 0.179f}, {0.228f, 0.075f}};
        }
        return {{0.146f + (index % 9) * 0.08f, 0.558f - (index / 9) * 0.097f}, {0.068f, 0.082f}};
    }
    if (panel.voting) {
        return {{0.145f + (index % 2) * 0.36f, 0.438f - (index / 2) * 0.22f}, {0.35f, 0.19f}};
    }
    if (!panel.roster.empty()) {
        return {{0.32f, 0.15f}, {0.36f, 0.105f}};
    }
    const bool keypad = count > 7;
    const int columns = keypad ? 4 : 2;
    const float width = 0.72f / columns;
    return {{0.146f + (index % columns) * width, 0.53f - (index / columns) * 0.125f},
        {width - 0.012f, 0.10f}};
}

struct ModeCard {
    glm::vec4 accent;
    const char* objective;
};

ModeCard CardFor(const std::string& mode)
{
    if (mode == "classic") {
        return {{0.204f, 0.827f, 0.600f, 1}, "MATCH COLOR AND SIZE"};
    }
    if (mode == "eat_battle") {
        return {{0.984f, 0.443f, 0.522f, 1}, "EAT SMALLER PLAYERS"};
    }
    if (mode == "survival") {
        return {{0.961f, 0.620f, 0.043f, 1}, "LAST ONE STANDING"};
    }
    return {{0.659f, 0.333f, 0.969f, 1}, "PAINT THE MOST BEARS"};
}

// Both renderers project into the 16:9 canvas, which can be smaller than the visible world.
// Find a free slot near the projected head or along the edge of the safe area.
std::optional<Rect> MarkerSlot(glm::vec2 center, glm::vec2 size, const Rect& area,
    const std::vector<Rect>& occupied)
{
    if (area.size.x < size.x || area.size.y < size.y) {
        return std::nullopt;
    }
    const auto start = glm::clamp(center - size * 0.5f, area.origin, area.origin + area.size - size);
    const auto step = size + glm::vec2(0.007f, 0.01f);
    const auto available = [&](const Rect& box) {
        return std::none_of(occupied.begin(), occupied.end(), [&](const auto& other) { return box.Overlaps(other); });
    };
    if (available({start, size})) {
        return Rect{start, size};
    }
    for (int i = 1; i <= 10; ++i) {
        for (const auto direction : {glm::vec2(0, 1), glm::vec2(1, 0), glm::vec2(-1, 0), glm::vec2(0, -1)}) {
            const auto origin = start + direction * step * float(i);
            if (glm::all(glm::greaterThanEqual(origin, area.origin)) &&
                glm::all(glm::lessThanEqual(origin + size, area.origin + area.size + 0.0001f)) &&
                available({origin, size})) {
                return Rect{origin, size};
            }
        }
    }
    return std::nullopt;
}

float OutCubic(float time)
{
    const float remaining = 1 - std::clamp(time, 0.0f, 1.0f);
    return 1 - remaining * remaining * remaining;
}

float OutBack(float time)
{
    const float remaining = std::clamp(time, 0.0f, 1.0f) - 1;
    return 1 + remaining * remaining * (2.70158f * remaining + 1.70158f);
}

float OutBounce(float time)
{
    const float value = std::clamp(time, 0.0f, 1.0f);
    const auto segment = [](float distance, float base) { return 7.5625f * distance * distance + base; };
    if (value < 1.0f / 2.75f) {
        return segment(value, 0);
    }
    if (value < 2.0f / 2.75f) {
        return segment(value - 1.5f / 2.75f, 0.75f);
    }
    if (value < 2.5f / 2.75f) {
        return segment(value - 2.25f / 2.75f, 0.9375f);
    }
    return segment(value - 2.625f / 2.75f, 0.984375f);
}

float Curve(const std::vector<float>& samples, float progress)
{
    const float time = std::clamp(progress, 0.0f, 1.0f) * (samples.size() - 1);
    const auto first = static_cast<std::size_t>(time);
    return glm::mix(samples.at(first), samples.at(std::min(first + 1, samples.size() - 1)), time - first);
}

struct Layer {
    Rect rect;
    std::string file;
    std::map<std::string, Rect, std::less<>> hits;
    glm::vec2 slide{};
    glm::vec3 worldOffset{};
    float seconds = 0;
    int order = 0;
    std::size_t poolSize = 0;
    std::vector<float> alpha, scale;
};

std::string ResultName(int stars)
{
    return "result-" + std::to_string(stars);
}
}

class Ui::State {
public:
    State(const Json& manifest, Audio& audio, StageTwo::EventSink report, UserFiles userFiles, bool touch) try
        : audio(audio), report(std::move(report)), userFiles(std::move(userFiles)), showScore(manifest.at("showScore")),
          touch(touch)
    {
        for (const auto& source : manifest.at("layers")) {
            auto& layer = layers[source.at("name").get<std::string>()];
            layer.rect = ReadRect(source.at("rect"));
            layer.file = source.at("file").get<std::string>();
            layer.seconds = source.at("seconds");
            layer.order = source.at("order");
            layer.poolSize = source.at("poolSize");
            layer.slide = Vec2(source.at("slide"));
            if (source.contains("worldOffset")) {
                layer.worldOffset = UnitySpace::ConvertVector(Vec3(source.at("worldOffset")));
                layer.alpha = source.at("alpha").get<std::vector<float>>();
                layer.scale = source.at("scale").get<std::vector<float>>();
            }
            for (const auto& hit : source.at("hits")) {
                layer.hits.emplace(hit.at("name").get<std::string>(), ReadRect(hit.at("rect")));
            }
        }
        for (int page = 0; page < 3; ++page) {
            flow.slides[page] = Get("prologue-" + std::to_string(page)).seconds;
        }
        flow.firstLoadingSeconds = Get("loading").seconds;
        flow.resultSeconds = Get("result-0").seconds;
        for (std::size_t index = 0; index < effects.size(); ++index) {
            effects[index].resize(Get(effectNames[index]).poolSize, -1);
        }
        for (const auto& entry : layers) {
            const auto& name = entry.first;
            if (name.rfind("loading-item-", 0) == 0) {
                loadingItems.emplace_back(name);
            }
        }
        std::sort(loadingItems.begin(), loadingItems.end(), [&](auto first, auto second) { return Get(first).order < Get(second).order; });
        volumes = this->userFiles.ReadVolumes();
        audio.SetVolume(true, volumes[0]);
        audio.SetVolume(false, volumes[1]);
        audio.RestartMusic();
        Report("title");
    }
    catch (const Json::exception& error) {
        throw std::runtime_error(std::string("presentation.json: ") + error.what());
    }

    const Layer& Get(std::string_view name) const
    {
        const auto found = layers.find(name);
        if (found == layers.end()) {
            throw std::runtime_error("presentation.json: missing Stage 5 UI layer: " + std::string(name));
        }
        return found->second;
    }

    void Report(std::string_view screen)
    {
        if (report) {
            report(std::string("Ui.") + std::string(screen), 0);
        }
    }

    glm::vec2 ResultOffset() const
    {
        const auto& panel = Get(ResultName(flow.stars));
        const auto centerOffset = touch ? glm::vec2(0.5f) - panel.rect.Center() : glm::vec2(0);
        return centerOffset + panel.slide * (1 - OutBounce(static_cast<float>(flow.elapsed) / panel.seconds));
    }

    std::string_view Hit(glm::vec2 point) const
    {
        if (online && flow.screen == Screen::Online) {
            for (std::size_t i = 0; i < online->buttons.size(); ++i) {
                if (PanelButton(i, *online).Contains(point)) {
                    return online->buttons[i].action;
                }
            }
            return {};
        }
        if (online && online->active && flow.screen == Screen::Game) {
            return leaveButton.Contains(point) ? "back" : "";
        }
        std::string layer(screenNames.at(static_cast<std::size_t>(flow.screen)));
        if (flow.screen == Screen::Menu) {
            if (online && onlineButton.Contains(point)) {
                return "online";
            }
            for (const auto name : cardNames) {
                if (Get(name).rect.Contains(point)) {
                    return name;
                }
            }
            return {};
        }
        if (flow.screen == Screen::Game) {
            layer = "hud-buttons";
        }
        if (flow.screen == Screen::Result) {
            if (flow.elapsed < flow.resultSeconds) {
                return {};
            }
            layer = ResultName(flow.stars);
            point -= ResultOffset();
        }
        const auto found = layers.find(layer);
        if (found != layers.end()) {
            for (const auto& [button, box] : found->second.hits) {
                if (box.Contains(point)) {
                    return button;
                }
            }
        }
        return {};
    }

    void ApplyVolume(bool music, float value)
    {
        auto& volume = volumes[music ? 0 : 1];
        volumesDirty |= volume != value;
        volume = value;
        audio.SetVolume(music, value);
    }

    void SaveVolumes()
    {
        if (volumesDirty && userFiles.WriteVolumes(volumes)) {
            volumesDirty = false;
        }
    }

    void SpawnEffect(std::size_t index)
    {
        auto& pool = effects.at(index);
        const auto free = std::find(pool.begin(), pool.end(), -1.0f);
        if (free == pool.end()) {
            pool.push_back(0);
        } else {
            *free = 0;
        }
    }

    void AdvanceEffects(float seconds)
    {
        for (std::size_t index = 0; index < effects.size(); ++index) {
            const auto duration = Get(effectNames[index]).seconds;
            for (auto& elapsed : effects[index]) {
                if (elapsed >= 0) {
                    elapsed = elapsed + seconds >= duration ? -1 : elapsed + seconds;
                }
            }
        }
    }

    void DrawQuad(std::vector<StageTen::Sprite>& sprites, std::string_view name, Rect rect,
        glm::vec4 tint = glm::vec4(1)) const
    {
        auto backgroundFill = StageTen::BackgroundFill::None;
        if (touch && (name == "title" || name == "menu" || name == "loading")) {
            backgroundFill = StageTen::BackgroundFill::Cover;
        } else if (touch && (name.empty() || name == "settings" || name == "help" ||
            name == "title-help" || name == "game-menu")) {
            backgroundFill = StageTen::BackgroundFill::Extend;
        }
        sprites.push_back({name.empty() ? std::string{} : Get(name).file, rect.origin, rect.size, tint,
            StageTen::Primitive::Rectangle, backgroundFill});
    }

    void DrawLayer(std::vector<StageTen::Sprite>& sprites, std::string_view name, glm::vec2 offset = glm::vec2(0),
        float scale = 1, glm::vec4 tint = glm::vec4(1)) const
    {
        auto rect = Get(name).rect;
        rect.origin += offset + rect.size * (1 - scale) * 0.5f;
        rect.size *= scale;
        DrawQuad(sprites, name, rect, tint);
    }

    void DrawNumbers(std::vector<StageTen::Sprite>& sprites, std::string_view numbers, glm::vec2 position, float scale) const
    {
        constexpr float digitAdvance = 22.0f / 1280;
        constexpr float colonAdvance = 12.0f / 1280;
        const auto advance = [&](char digit) { return (digit == ':' ? colonAdvance : digitAdvance) * scale; };
        for (const char digit : numbers) {
            position.x -= advance(digit) * 0.5f;
        }
        for (const char digit : numbers) {
            const auto name = "clock-" + std::to_string(digit);
            const auto& original = Get(name).rect;
            const auto size = original.size * scale;
            // The source timer digits share a baseline at this Y in the exported canvas.
            const auto baselineOffset = (original.origin.y - 0.943f) * scale;
            DrawQuad(sprites, name, {{position.x + (advance(digit) - size.x) * 0.5f,
                position.y + baselineOffset}, size});
            position.x += advance(digit);
        }
    }

    void DrawVolumes(std::vector<StageTen::Sprite>& sprites, const std::string& name) const
    {
        const auto& panel = Get(name);
        const auto fillName = name + "-fill";
        const auto handleName = name + "-handle";
        for (std::size_t index = 0; index < volumes.size(); ++index) {
            const std::string key = index == 0 ? "bgm" : "sfx";
            const auto bar = panel.hits.at(key);
            auto fill = Get(fillName).rect;
            auto handle = Get(handleName).rect;
            const float left = bar.origin.x + (bar.size.x - fill.size.x) * 0.5f;
            const float x = left + fill.size.x * volumes[index];
            fill.origin = {left, bar.Center().y - fill.size.y * 0.5f};
            fill.size.x *= volumes[index];
            if (fill.size.x > 0) {
                DrawQuad(sprites, fillName, fill);
            }
            handle.origin = {x - handle.size.x * 0.5f, bar.Center().y - handle.size.y * 0.5f};
            DrawQuad(sprites, handleName, handle);
        }
    }

    void Label(std::vector<StageTen::Sprite>& sprites, std::string text, Rect box, float height) const
    {
        // Use the same exported distance-field atlas as the Windows world HUD.
        if (text.size() > 44 && (!online || !online->playing)) {
            text.resize(44);
        }
        float width = 0;
        for (auto& c : text) {
            if (c >= 'a' && c <= 'z') {
                c -= 'a' - 'A';
            } else if (c == '_') {
                c = ' ';
            } else if (c != ' ' && !glyphs.count(c)) {
                c = '?';
            }
            width += c == ' ' ? 7.0f : glyphs.at(c).advance;
        }
        const float scale = std::min(height / 16, box.size.x * 0.9f * 16 / 9 / std::max(width, 1.0f));
        const glm::vec2 unit{scale * 9 / 16, scale};
        auto position = box.Center() - glm::vec2(width * 0.5f, 7) * unit;
        for (const char c : text) {
            if (c == ' ') {
                position.x += 7 * unit.x;
                continue;
            }
            const auto& glyph = glyphs.at(c);
            const auto origin = position + (glyph.bearing - glm::vec2(0, glyph.size.y)) * unit;
            sprites.push_back({atlas, origin, glyph.size * unit, glm::vec4(1), StageTen::Primitive::Glyph,
                StageTen::BackgroundFill::None, StageTen::HudAnchor::None, glyph.uv});
            position.x += glyph.advance * unit.x;
        }
    }

    void Button(std::vector<StageTen::Sprite>& sprites, const std::string& text, Rect box, bool selected) const
    {
        const auto tint = selected ? glm::vec4(0.06f, 0.43f, 0.39f, 1) : glm::vec4(0.18f, 0.22f, 0.4f, 1);
        sprites.push_back({{}, box.origin, box.size, tint});
        Label(sprites, text, box, 0.035f);
    }

    void DrawResults(std::vector<StageTen::Sprite>& sprites, const OnlineResults& board) const
    {
        Label(sprites, board.headline, {{0.19f, 0.766f}, {0.62f, 0.055f}}, 0.032f);
        Label(sprites, online->detail, {{0.19f, 0.709f}, {0.62f, 0.052f}}, 0.025f);
        const auto cells = [&](float y, const std::string& rank, const std::string& name,
            const std::string& performance, const std::string& score, float height) {
            Label(sprites, rank, {{0.155f, y}, {0.09f, 0.075f}}, height);
            Label(sprites, name, {{0.245f, y}, {0.265f, 0.075f}}, height);
            Label(sprites, performance, {{0.51f, y}, {0.15f, 0.075f}}, height);
            Label(sprites, score, {{0.66f, y}, {0.185f, 0.075f}}, height);
        };
        cells(0.63f, "RANK", "PLAYER", board.metric, "SCORE", 0.024f);
        const auto end = std::min(board.rows.size(), board.first + OnlineResults::pageSize);
        for (auto i = board.first; i < end; ++i) {
            const auto& row = board.rows[i];
            const float y = 0.55f - (i - board.first) * 0.086f;
            const auto tint = row.local ? glm::vec4(0.025f, 0.32f, 0.31f, 1) : glm::vec4(0.095f, 0.13f, 0.24f, 1);
            sprites.push_back({{}, {0.155f, y}, {0.69f, 0.075f}, tint});
            if (row.winner) {
                sprites.push_back({{}, {0.155f, y}, {0.09f, 0.075f}, {0.62f, 0.34f, 0.04f, 1}});
            }
            cells(y, std::to_string(row.rank), row.name + (row.local ? "  / YOU" : ""),
                row.performance, std::to_string(row.score), 0.032f);
        }
    }

    void DrawRoulette(std::vector<StageTen::Sprite>& sprites, const OnlinePanel::Roulette& draw) const
    {
        if (draw.tickets.empty()) {
            return;
        }
        constexpr glm::vec4 gold{1.0f, 0.81f, 0.20f, 1};
        const int center = static_cast<int>(std::floor(draw.center));
        for (int index = std::max(0, center - 2); index <= center + 3; ++index) {
            const float x = 0.5f + (index - draw.center) * 0.152f;
            if (x < 0.09f || x > 0.91f) {
                continue;
            }
            const auto& tile = draw.tickets[index % draw.tickets.size()];
            const bool won = draw.landed && index == draw.landing;
            const float y = won ? 0.36f : 0.335f;
            const auto accent = CardFor(tile.modeId).accent;
            sprites.push_back({{}, {x - 0.072f, y}, {0.144f, 0.208f}, won ? gold : accent});
            sprites.push_back({{}, {x - 0.069f, y + 0.006f}, {0.138f, 0.183f},
                won ? glm::vec4(0.32f, 0.21f, 0.075f, 1) : glm::vec4(0.10f, 0.12f, 0.24f, 1)});
            Label(sprites, tile.modeId, {{x - 0.07f, y + 0.094f}, {0.14f, 0.088f}}, 0.033f);
            Label(sprites, tile.playerName, {{x - 0.07f, y + 0.02f}, {0.14f, 0.06f}}, 0.024f);
        }
        sprites.push_back({{}, {0.497f, 0.575f}, {0.006f, 0.051f}, gold});
        sprites.push_back({{}, {0.485f, 0.616f}, {0.030f, 0.014f}, gold});
        sprites.push_back({{}, {0.497f, 0.281f}, {0.006f, 0.046f}, gold});
        Label(sprites, draw.landed ? "WINNING TICKET" : "ONE TICKET PER VOTE",
            {{0.20f, 0.161f}, {0.60f, 0.082f}}, 0.034f);
    }

    void DrawPanel(std::vector<StageTen::Sprite>& sprites) const
    {
        DrawLayer(sprites, "menu");
        DrawQuad(sprites, {}, {{0, 0}, {1, 1}}, {0.025f, 0.03f, 0.08f, 0.94f});
        Label(sprites, online->title, {{0.21f, 0.82f}, {0.58f, 0.11f}}, 0.055f);
        if (online->results) {
            DrawResults(sprites, *online->results);
        } else {
            Label(sprites, online->detail, {{0.14f, 0.68f}, {0.72f, 0.10f}}, 0.045f);
        }
        if (online->progress > 0) {
            sprites.push_back({{}, {0.145f, 0.65f}, {0.71f, 0.012f}, {0.17f, 0.2f, 0.36f, 1}});
            sprites.push_back({{}, {0.145f, 0.65f}, {0.71f * online->progress, 0.012f}, {0.22f, 0.86f, 0.7f, 1}});
        }
        if (online->roulette) {
            DrawRoulette(sprites, *online->roulette);
        } else if (!online->countdown.empty()) {
            Label(sprites, online->countdown, {{0.15f, 0.24f}, {0.70f, 0.36f}}, 0.22f);
        }
        for (std::size_t i = 0; i < online->roster.size(); ++i) {
            const auto& [name, ready] = online->roster[i];
            const Rect slot{{0.145f + (i % 2) * 0.36f, 0.48f - (i / 2) * 0.146f}, {0.35f, 0.114f}};
            Button(sprites, name + (ready ? "   READY" : "   WAITING"), slot, ready);
        }
        // The profiling build reserves the bottom center for its Android overlay.
        const bool keypad = online->buttons.size() > 7;
        const bool resultActions = online->results && online->buttons.size() > 1;
        const float noticeY = keypad ? 0.77f : resultActions ? 0.216f : 0.175f;
        Label(sprites, online->notice, {{0.1f, noticeY}, {0.8f, 0.05f}}, 0.032f);
        for (std::size_t i = 0; i < online->buttons.size(); ++i) {
            const auto& item = online->buttons[i];
            const auto rect = PanelButton(i, *online);
            const bool selected = item.selected || pressed == item.action;
            if (online->voting && item.action != "back") {
                const auto card = CardFor(item.action);
                const auto x = rect.origin.x, y = rect.origin.y;
                sprites.push_back({{}, rect.origin, rect.size, card.accent});
                const auto fill = selected ? glm::vec4(0.16f, 0.29f, 0.44f, 1) : glm::vec4(0.1f, 0.12f, 0.24f, 1);
                sprites.push_back({{}, {x + 0.004f, y + 0.006f}, {0.342f, selected ? 0.155f : 0.174f}, fill});
                Label(sprites, item.label + (selected ? "  /  MY VOTE" : ""), {{x, y + 0.08f}, {0.35f, 0.082f}}, 0.036f);
                Label(sprites, card.objective, {{x, y + 0.012f}, {0.35f, 0.065f}}, 0.025f);
            } else {
                Button(sprites, item.label, rect, selected);
            }
        }
    }

    void DrawMenu(std::vector<StageTen::Sprite>& sprites) const
    {
        DrawLayer(sprites, "menu");
        for (std::size_t index = 0; index < cardNames.size(); ++index) {
            const float progress = hoverProgress[index];
            DrawLayer(sprites, cardNames[index], {}, 1 + 0.2f * OutBack(progress),
                {1 + 0.12f * progress, 1 + 0.12f * progress, 1 + 0.12f * progress, 1});
        }
    }

    void DrawLoading(std::vector<StageTen::Sprite>& sprites, float elapsed) const
    {
        DrawMenu(sprites);
        const auto& background = Get("loading");
        const float inSeconds = background.scale.at(0), holdSeconds = background.scale.at(1);
        const float outSeconds = background.scale.at(2);
        const float exit = std::clamp((elapsed - inSeconds - holdSeconds) / outSeconds, 0.0f, 1.0f);
        const float offset = background.slide.x * (1 - OutCubic(elapsed / inSeconds)) + background.slide.y * exit * exit * exit;
        DrawLayer(sprites, "loading", {offset, 0});
        for (const auto name : loadingItems) {
            const auto& item = Get(name);
            const float time = std::max(0.0f, elapsed - item.seconds);
            const float inDuration = item.scale.at(3), holdDuration = item.scale.at(4), outDuration = item.scale.at(5);
            const float enter = OutCubic(time / inDuration);
            const float leave = std::clamp((time - inDuration - holdDuration) / outDuration, 0.0f, 1.0f);
            const float shake = std::clamp((time - inDuration) / holdDuration, 0.0f, 1.0f);
            const float wobble = item.scale.at(6) * (1 - shake) * std::sin(shake * item.scale.at(7) * glm::two_pi<float>());
            const float scale = glm::mix(glm::mix(item.scale.at(0), item.scale.at(1), enter), item.scale.at(2), leave * leave * leave) + wobble;
            DrawLayer(sprites, name, {}, scale, {1, 1, 1, enter * (1 - leave * leave * leave)});
        }
    }

    void DrawRivals(std::vector<StageTen::Sprite>& sprites, const OnlineHud& hud, const glm::vec3& player,
        const glm::mat4& viewProjection, glm::vec2 canvasScale, glm::vec4 safeBounds) const
    {
        using Hint = OnlineHud::Rival::Hint;
        if (hud.rivals.empty()) {
            return;
        }
        const auto half = 0.5f / canvasScale;
        const auto bottom = touch ? glm::vec2(safeBounds) : glm::vec2(0.5f) - half;
        const auto top = touch ? glm::vec2(safeBounds.z, safeBounds.w) : glm::vec2(0.5f) + half;
        const Rect viewport{bottom, top - bottom};
        // Desktop HUD stays in the fitted canvas. Touch controls follow the safe edges.
        const auto hudTop = touch ? top : glm::vec2(1);
        const Rect area{bottom + glm::vec2(0.012f, 0.02f),
            {viewport.size.x - 0.024f, hudTop.y - bottom.y - 0.20f}};
        std::vector<Rect> occupied;
        occupied.reserve(hud.rivals.size() + 8);
        const auto project = [&](glm::vec4 point) {
            return glm::vec2(0.5f) + glm::vec2(point) * half / point.w;
        };
        const auto local = viewProjection * glm::vec4(player, 1);
        if (local.w > 0 && hud.localHeadHeight > 0) {
            // Approximate the player's screen footprint using the projected collider radius.
            const auto vertical = glm::vec3(viewProjection[0].y, viewProjection[1].y, viewProjection[2].y);
            const auto radius = glm::vec2(9.0f / 16, 1) * (glm::length(vertical) * hud.localHeadHeight * half.y / local.w);
            occupied.push_back({project(local) - radius, 2.0f * radius});
        }
        if (hud.showMinimap) {
            occupied.push_back({minimap.origin + (hudTop - 1.0f), minimap.size});
        }
        if (hud.showClassicGoal) {
            const auto topLeft = glm::vec2(touch ? bottom.x : 0.0f, hudTop.y - 1);
            for (const auto& layer : sprites) {
                if (layer.hudAnchor == StageTen::HudAnchor::TopLeft) {
                    occupied.push_back({layer.origin + topLeft, layer.size});
                }
            }
        }
        if (touch) {
            using namespace StageTen;
            occupied.push_back({bottom + moveCenter - moveRadius, moveRadius * 2.0f});
            occupied.push_back({glm::vec2(top.x - 1, bottom.y) + jumpCenter - jumpRadius, jumpRadius * 2.0f});
        }
        const auto first = sprites.size();
        for (const auto& rival : hud.rivals) {
            const auto clip = viewProjection * glm::vec4(rival.position, 1);
            const bool outside = clip.w <= 0 || !viewport.Contains(project(clip));
            const bool danger = rival.hint == Hint::Danger;
            const auto accent = danger ? glm::vec4(0.83f, 0.16f, 0.17f, 1) :
                rival.shield ? glm::vec4(0.10f, 0.40f, 0.78f, 1) :
                rival.hint == Hint::Prey ? glm::vec4(0.015f, 0.43f, 0.32f, 1) :
                glm::vec4(0.24f, 0.28f, 0.53f, 1);
            std::string detail = danger ? "DANGER" : rival.hint == Hint::Prey ? "PREY" : "";
            if (rival.shield) {
                detail += danger ? " / SHIELD" : "SHIELD";
            }
            if (outside) {
                if (!detail.empty()) {
                    detail += "  ";
                }
                detail += std::to_string(int(std::min(9999.0f, rival.distance + 0.5f))) + "M";
            }
            const glm::vec2 size{outside ? 0.18f : 0.15f, detail.empty() ? 0.042f : 0.079f};
            glm::vec2 center, direction{};
            if (outside) {
                // Keep directions unmirrored for points behind a perspective camera.
                auto ray = glm::vec2(clip) * half - (viewport.Center() - 0.5f) * clip.w;
                if (glm::length(ray) < 0.0001f) {
                    ray = {0, -1};
                }
                direction = glm::normalize(ray * glm::vec2(16, 9));
                const auto bounds = glm::max((area.size - size) * 0.5f, glm::vec2(0.001f));
                const auto ratio = glm::abs(ray) / bounds;
                center = area.Center() + ray / std::max(ratio.x, ratio.y);
            } else {
                const auto head = clip + viewProjection[1] * rival.headHeight;
                center = project(head.w > 0 ? head : clip);
                center.y += size.y * 0.5f + 0.026f;
            }
            const auto slot = MarkerSlot(center, size, area, occupied);
            if (!slot) {
                continue;
            }
            occupied.push_back(*slot);
            const auto origin = slot->origin;
            const float inset = outside ? 0.030f : 0.004f;
            sprites.push_back({{}, origin, size, {0.02f, 0.032f, 0.08f, 0.91f}});
            sprites.push_back({{}, origin, {inset, size.y}, accent});
            if (outside) {
                constexpr glm::vec2 arrowSize{0.021375f, 0.038f};
                auto& arrow = sprites.emplace_back();
                arrow.origin = origin + (glm::vec2(inset, size.y) - arrowSize) * 0.5f;
                arrow.size = arrowSize;
                arrow.primitive = StageTen::Primitive::Arrow;
                arrow.arrowDirection = direction;
            }
            const auto text = origin + glm::vec2(inset, 0);
            const float width = size.x - inset;
            Label(sprites, rival.name + "  LV." + std::to_string(rival.level),
                {text + glm::vec2(0, size.y - 0.042f), {width, 0.042f}}, 0.024f);
            if (!detail.empty()) {
                sprites.push_back({{}, text, {width, 0.037f}, accent});
                Label(sprites, detail, {text, {width, 0.037f}}, 0.021f);
            }
        }
        for (auto i = first; i < sprites.size(); ++i) {
            sprites[i].hudAnchor = StageTen::HudAnchor::Projected;
        }
    }

    void DrawHud(std::vector<StageTen::Sprite>& sprites, const StageTwo::Status& status, bool goalReached) const
    {
        using StageTen::HudAnchor;
        auto first = sprites.size();
        const auto anchorNewSprites = [&](HudAnchor anchor) {
            for (; first < sprites.size(); ++first) {
                sprites[first].hudAnchor = anchor;
            }
        };
        const int remaining = static_cast<int>(std::floor(std::max(0.0, status.remaining)));
        char time[16]{};
        std::snprintf(time, sizeof(time), "%02d:%02d", remaining / 60, remaining % 60);
        DrawLayer(sprites, "hud-timer");
        DrawNumbers(sprites, time, {0.5f, 0.943f}, 1);
        const auto* hud = online && online->active ? &online->hud : nullptr;
        if (showScore && !hud) {
            DrawNumbers(sprites, std::to_string(status.score), {0.5f, 0.899f}, 0.6f);
        }
        anchorNewSprites(HudAnchor::Top);
        constexpr glm::vec4 background{0.015f, 0.025f, 0.06f, 0.84f};
        constexpr glm::vec4 accent{0.025f, 0.24f, 0.25f, 0.95f};
        if (!hud || hud->showClassicGoal) {
            const auto color = std::to_string(static_cast<int>(status.targetType));
            DrawLayer(sprites, "goal-" + color + "-" + std::to_string(status.targetLevel));
            const auto linear = glm::pow(glm::vec3(status.systemColor) / 255.0f, glm::vec3(2.2f));
            DrawLayer(sprites, "hud-current", {}, 1, glm::vec4(linear, 1));
            DrawLayer(sprites, "current-level-" + std::to_string(status.level));
            if (goalReached) {
                DrawLayer(sprites, "hud-check");
            }
        } else if (!hud->heading.empty()) {
            const Rect heading{{0.02f, 0.91f}, {0.205f, 0.06f}};
            const Rect objective{{0.02f, 0.86f}, {0.205f, 0.05f}};
            DrawQuad(sprites, {}, heading, accent);
            Label(sprites, hud->heading, heading, 0.031f);
            DrawQuad(sprites, {}, objective, background);
            Label(sprites, hud->objective, objective, 0.024f);
        }
        anchorNewSprites(HudAnchor::TopLeft);
        if (hud) {
            Button(sprites, "LEAVE", leaveButton, false);
        } else {
            DrawLayer(sprites, "hud-buttons");
        }
        anchorNewSprites(HudAnchor::TopRight);
        if (hud) {
            const float rankWidth = hud->rank.empty() ? 0.0f : 0.12f;
            const Rect statusBar{{0.275f, 0.84f}, {0.45f - rankWidth, 0.055f}};
            DrawQuad(sprites, {}, statusBar, background);
            Label(sprites, hud->stats, statusBar, 0.026f);
            if (!hud->rank.empty()) {
                const Rect rank{{statusBar.origin.x + statusBar.size.x, statusBar.origin.y}, {rankWidth, statusBar.size.y}};
                DrawQuad(sprites, {}, rank, accent);
                Label(sprites, hud->rank, rank, 0.026f);
            }
            anchorNewSprites(HudAnchor::Top);
        }
    }

    Audio& audio;
    StageTwo::EventSink report;
    UserFiles userFiles;
    bool showScore, touch;
    Flow flow;
    OnlinePanel* online = nullptr;
    Rect minimap{};
    struct Glyph {
        glm::vec2 size, bearing;
        glm::vec4 uv;
        float advance;
    };
    std::map<char, Glyph> glyphs;
    std::string atlas;
    float entryFade = 0;
    std::mt19937 soundRandom{std::random_device{}()};
    std::array<float, 2> volumes{0.5f, 0.5f};
    bool volumesDirty = false;
    std::array<float, cardNames.size()> hoverProgress{};
    std::map<std::string, Layer, std::less<>> layers;
    std::vector<std::string_view> loadingItems;
    bool mouse = false;
    std::string slider;
    std::string pressed;
    std::array<std::vector<float>, effectNames.size()> effects;
};

Ui::Ui(const Json& manifest, Audio& audio, StageTwo::EventSink report, UserFiles userFiles, bool touch)
    : state(std::make_unique<State>(manifest, audio, std::move(report), std::move(userFiles), touch))
{
}

Ui::~Ui()
{
    state->SaveVolumes();
}

Screen Ui::GetScreen() const
{
    return state->flow.screen;
}

bool Ui::HasWorld() const
{
    return GetScreen() >= Screen::Game && GetScreen() != Screen::Online;
}

bool Ui::ShowsMinimap() const
{
    const auto* online = state->online;
    return PlaysGame() && (!online || !online->active || online->hud.showMinimap);
}

void Ui::SyncOnline(OnlinePanel& panel, const Json& scene)
{
    auto& ui = *state;
    if (!ui.online) {
        ui.online = &panel;
        constexpr glm::vec2 canvas{16, 9};
        const auto map = MinimapPlacement::Make(scene.at("visual").at("minimap"), {}, canvas);
        ui.minimap = {(map.center - 0.5f * map.dimensions) / canvas, map.dimensions / canvas};
        const auto& font = scene.at("font");
        ui.atlas = font.at("atlas").get<std::string>();
        for (const auto& glyph : font.at("glyphs")) {
            const auto uv = Vec2(glyph.at("uvMin"));
            ui.glyphs.emplace(glyph.at("text").get<std::string>().at(0), State::Glyph{
                Vec2(glyph.at("size")), Vec2(glyph.at("bearing")), {uv, Vec2(glyph.at("uvMax")) - uv},
                glyph.at("advance").get<float>()});
        }
    }
    const auto screen = panel.active ? (panel.playing ? Screen::Game : Screen::Online) :
        GetScreen() == Screen::Online ? Screen::Menu : GetScreen();
    if (screen != GetScreen()) {
        ResetInput();
        ui.flow.Set(screen);
        ui.entryFade = 0;
        for (auto& pool : ui.effects) {
            std::fill(pool.begin(), pool.end(), -1.0f);
        }
        ui.Report(screenNames.at(static_cast<std::size_t>(screen)));
    }
}

bool Ui::AcceptsGameInput() const
{
    return PlaysGame() && state->entryFade <= 0;
}

bool Ui::HitsHudButton(glm::vec2 point) const
{
    return PlaysGame() && !state->Hit(point).empty();
}

Command Ui::Update(const ScreenInput& input, double seconds, bool blockGameActions)
{
    auto& ui = *state;
    const auto before = GetScreen();
    const bool click = input.pointerDown;
    const auto point = input.point;
    const auto hit = ui.Hit(point);
    if (before == Screen::Menu) {
        const auto hovered = !ui.touch || click ? hit : std::string_view{};
        for (std::size_t index = 0; index < cardNames.size(); ++index) {
            const float delta = static_cast<float>(seconds) / 0.2f;
            ui.hoverProgress[index] = std::clamp(ui.hoverProgress[index] + (hovered == cardNames[index] ? delta : -delta), 0.0f, 1.0f);
        }
    }
    if (click && !ui.mouse) {
        ui.pressed = hit;
        if (hit == "bgm" || hit == "sfx") {
            ui.slider = hit;
        }
    }
    if (click && !ui.slider.empty()) {
        const auto& layer = ui.Get(screenNames.at(static_cast<std::size_t>(before)));
        const auto bar = layer.hits.at(ui.slider);
        ui.ApplyVolume(ui.slider == "bgm", std::clamp((point.x - bar.origin.x) / bar.size.x, 0.0f, 1.0f));
    }
    const auto button = !click && ui.mouse && hit == ui.pressed && ui.slider.empty() &&
        input.focused ? hit : std::string_view{};
    if (!click) {
        if (!ui.slider.empty()) {
            ui.SaveVolumes();
        }
        ui.slider.clear();
        ui.pressed.clear();
    }
    ui.mouse = click;
    ui.entryFade = std::max(0.0f, ui.entryFade - static_cast<float>(seconds));
    if (ui.online && (before == Screen::Online || (before == Screen::Game && ui.online->active))) {
        if (input.backPressed || !button.empty()) {
            ui.online->action = input.backPressed ? "back" : std::string(button);
            ui.audio.Play("click");
        }
        ui.AdvanceEffects(static_cast<float>(std::min(seconds, 1.0 / 3)));
        return Command::None;
    }
    if (before == Screen::Menu && button == "online") {
        ui.online->action = "open";
    }
    const auto command = before == Screen::Game && (blockGameActions || ui.entryFade > 0) ?
        Command::None : ui.flow.Update(seconds, input.anyPressed, input.backPressed, input.menuPressed, button);
    if (before != GetScreen()) {
        if (!ui.slider.empty()) {
            ui.SaveVolumes();
        }
        ui.pressed.clear();
        ui.slider.clear();
        ui.Report(screenNames.at(static_cast<std::size_t>(GetScreen())));
        if (before != Screen::FirstLoading && before != Screen::GameLoading) {
            ui.audio.Play(button.empty() ? "button" : "click");
        }
    }
    if (command == Command::Restart || command == Command::Title) {
        for (auto& pool : ui.effects) {
            std::fill(pool.begin(), pool.end(), -1.0f);
        }
        ui.audio.RestartMusic();
    }
    if (command == Command::Title) {
        ui.hoverProgress.fill(0);
    }
    if (command == Command::Restart) {
        ui.entryFade = 1;
    }
    if (PlaysGame() || GetScreen() == Screen::Help) {
        ui.AdvanceEffects(static_cast<float>(std::min(seconds, 1.0 / 3)));
    }
    return command;
}

void Ui::ShowResult(int stars)
{
    state->flow.stars = stars;
    state->flow.Set(Screen::Result);
    state->Report("result");
}

void Ui::HandleEvent(std::string_view event)
{
    auto& ui = *state;
    if (event == "JellyAbsorbed") {
        ui.SpawnEffect(0);
        ui.audio.Play(std::uniform_int_distribution<int>(0, 1)(ui.soundRandom) == 0 ? "mix" : "mix2");
    } else if (event == "GrowthStarted") {
        ui.SpawnEffect(1);
        ui.audio.Play("growth");
    } else if (event == "ShrinkStarted") {
        ui.SpawnEffect(2);
    } else if (event == "Jump") {
        ui.audio.Play("jump");
    } else if (event == "SuccessResult") {
        ui.audio.Play("clear");
    } else if (event == "FailureAnimationStarted") {
        ui.audio.Play("fail");
    }
}

void Ui::ResetInput()
{
    auto& ui = *state;
    if (!ui.slider.empty()) {
        ui.SaveVolumes();
    }
    ui.mouse = false;
    ui.pressed.clear();
    ui.slider.clear();
}

std::vector<std::string> Ui::PreloadFiles() const
{
    std::vector<std::string> files;
    for (const auto& [name, layer] : state->layers) {
        if (name == "title" || name == "title-prompt" || name == "loading" || name == "menu" ||
            name.rfind("prologue-", 0) == 0 || name.rfind("loading-item-", 0) == 0 || !layer.hits.empty()) {
            files.push_back(layer.file);
        }
    }
    return files;
}

std::vector<StageTen::Sprite> Ui::Draw(const StageTwo::Status& status, bool goalReached,
    const glm::mat4& viewProjection, const glm::vec3& player, glm::vec2 canvasScale,
    const std::vector<StageTen::Sprite>& gameOverlay, glm::vec4 safeBounds) const
{
    const auto& ui = *state;
    std::vector<StageTen::Sprite> sprites;
    const auto screen = GetScreen();
    if (ui.online && ui.online->active) {
        sprites.reserve(ui.online->results ? 176 : 72 + 36 * ui.online->hud.rivals.size());
    } else {
        sprites.reserve(24);
    }
    const float elapsed = static_cast<float>(ui.flow.elapsed);
    switch (screen) {
    case Screen::Title:
        ui.DrawLayer(sprites, "title");
        ui.DrawLayer(sprites, "title-prompt", {}, 1, {1, 1, 1, 0.75f + 0.25f * std::cos(elapsed * 4)});
        break;
    case Screen::FirstLoading:
        ui.DrawLoading(sprites, elapsed);
        break;
    case Screen::GameLoading:
        break;
    case Screen::Online:
        if (ui.online) {
            ui.DrawPanel(sprites);
        }
        break;
    case Screen::Menu:
    case Screen::TitleHelp:
    case Screen::TitleAudio:
    case Screen::TitleExit:
        ui.DrawMenu(sprites);
        if (screen == Screen::Menu && ui.online) {
            ui.Button(sprites, "ONLINE", onlineButton, true);
        }
        if (screen != Screen::Menu) {
            const std::string name(screenNames.at(static_cast<std::size_t>(screen)));
            ui.DrawLayer(sprites, name);
            if (screen == Screen::TitleAudio) {
                ui.DrawVolumes(sprites, name);
            }
        }
        break;
    case Screen::Prologue:
        if (ui.touch) {
            ui.DrawQuad(sprites, {}, {{0, 0}, {1, 1}}, {0.075f, 0.085f, 0.115f, 1});
        }
        if (ui.flow.page == 0) {
            if (!ui.touch) {
                ui.DrawMenu(sprites);
            }
        } else {
            ui.DrawLayer(sprites, "prologue-" + std::to_string(ui.flow.page - 1));
        }
        {
            const auto page = "prologue-" + std::to_string(ui.flow.page);
            const auto& layer = ui.Get(page);
            ui.DrawLayer(sprites, page, layer.slide * (1 - OutCubic(elapsed / layer.seconds)));
        }
        break;
    case Screen::Game:
        ui.DrawHud(sprites, status, goalReached);
        if (ui.online && ui.online->active && ui.online->playing) {
            ui.DrawRivals(sprites, ui.online->hud, player, viewProjection, canvasScale, safeBounds);
        }
        sprites.insert(sprites.end(), gameOverlay.begin(), gameOverlay.end());
        for (std::size_t index = 0; index < ui.effects.size(); ++index) {
            const auto name = effectNames[index];
            const auto& layer = ui.Get(name);
            const auto clip = viewProjection * glm::vec4(player + layer.worldOffset, 1);
            if (clip.w > 0) {
                const auto position = (glm::vec2(clip) / clip.w / canvasScale + 1.0f) * 0.5f;
                for (const float effectTime : ui.effects[index]) {
                    if (effectTime >= 0) {
                        const float progress = effectTime / layer.seconds;
                        ui.DrawLayer(sprites, name, position - layer.rect.Center(), Curve(layer.scale, progress),
                            {1, 1, 1, Curve(layer.alpha, progress)});
                    }
                }
            }
        }
        if (ui.entryFade > 0) {
            ui.DrawQuad(sprites, {}, {{0, 0}, {1, 1}}, {0, 0, 0, ui.entryFade});
        }
        break;
    case Screen::Settings:
    case Screen::Help:
    case Screen::GameMenu:
        ui.DrawLayer(sprites, screenNames.at(static_cast<std::size_t>(screen)));
        break;
    case Screen::GameAudio:
        ui.DrawLayer(sprites, "settings");
        ui.DrawLayer(sprites, "audio");
        ui.DrawVolumes(sprites, "audio");
        break;
    case Screen::Result: {
        const auto panel = ResultName(ui.flow.stars);
        const auto offset = ui.ResultOffset();
        ui.DrawLayer(sprites, panel, offset);
        ui.DrawLayer(sprites, "result-color-" + std::to_string(static_cast<int>(status.targetType)), offset);
        ui.DrawLayer(sprites, "result-level-" + std::to_string(status.targetLevel), offset);
        ui.DrawLayer(sprites, "result-time", offset);
        for (int index = 0; index < ui.flow.stars; ++index) {
            const float time = (elapsed - 0.08f * index) / 0.35f;
            if (time >= 0) {
                ui.DrawLayer(sprites, "result-star-" + std::to_string(index),
                    offset + glm::vec2(0, (220.0f / 1080) * (1 - OutCubic(time))), glm::mix(0.35f, 1.0f, OutBack(time)));
            }
        }
        break;
    }
    }
    return sprites;
}

void Ui::SetCaptureView(std::string_view name)
{
    auto& flow = state->flow;
    if (name == "fail" || name == "clear" || name == "clear2") {
        flow.stars = name == "clear" ? 3 : name == "clear2" ? 2 : 0;
        flow.Set(Screen::Result);
    } else if (name == "prologue-2" || name == "prologue-3") {
        flow.page = name == "prologue-2" ? 1 : 2;
        flow.Set(Screen::Prologue);
    } else if (name == "absorb" || name == "growth" || name == "milk") {
        const std::size_t index = name == "absorb" ? 0 : name == "growth" ? 1 : 2;
        state->SpawnEffect(index);
        state->AdvanceEffects(0.3f);
        flow.Set(Screen::Game);
    } else {
        const auto screen = std::find(screenNames.begin(), screenNames.end(), name);
        if (screen == screenNames.end()) {
            throw std::runtime_error("Unknown Stage 5 capture view: " + std::string(name));
        }
        flow.Set(static_cast<Screen>(std::distance(screenNames.begin(), screen)));
    }
    flow.elapsed = flow.screen == Screen::Result ? 2.0 : 1.0;
    state->Report(screenNames.at(static_cast<std::size_t>(flow.screen)));
}

}
