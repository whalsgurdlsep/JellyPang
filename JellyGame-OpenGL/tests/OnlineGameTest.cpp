#include "OnlineGame.h"
#include "GameAudio.h"
#include "GameUi.h"
#include "MinimapPlacement.h"
#include "ModeRules.h"
#include "ScreenLayout.h"

#include <ixwebsocket/IXHttpServer.h>
#include <ixwebsocket/IXNetSystem.h>

#include <algorithm>
#include <chrono>
#include <iostream>
#include <mutex>
#include <stdexcept>
#include <thread>
#include <utility>

namespace {
using namespace StageFive;
using namespace JellyCore;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
using StageAsset::ContentSource;

void Check(bool condition, const std::string& message)
{
    if (!condition) {
        throw std::runtime_error(message);
    }
}

void CheckRoomFlow()
{
    using namespace JellyCore::RoomFlow;
    const std::vector<std::string> modes{"classic", "eat_battle", "survival", "color_paint"};
    Check(RequiredReady(1) == 2 && RequiredReady(3) == 2 && RequiredReady(4) == 3, "Invalid majority");
    const auto tickets = Tickets({{"b", "Bee", "classic"}, {"a", "A", "classic"}, {"c", "C", ""}}, modes);
    Check(tickets.size() == 2 && tickets[0].playerId == "b" && tickets[1].playerId == "a" &&
        Tickets({}, modes).size() == 4 && LandingIndex(0, 0) == -1, "Votes lost their weight or order");

    OnlineLobby lobby;
    const auto now = Clock::now();
    const auto show = [&](int ms) {
        OnlinePanel panel;
        lobby.Show(panel, modes, "classic", true, now + std::chrono::milliseconds(ms));
        return panel;
    };
    lobby.Receive(Json::parse(R"({"phase":"waiting","players":[{"id":"a","name":"A"}]})"), now, 0ms);
    Check(!lobby.CanReady() && show(0).buttons.empty(), "Ready with one player");
    lobby.Receive(Json::parse(R"({"phase":"waiting","players":[{"id":"a","name":"A"},{"id":"b","name":"B"}],
        "readyPlayerIds":["a","b"],"serverTimeMs":100,"phaseEndsAtMs":5100})"), now, 20ms);
    Check(lobby.CanReady() && show(0).roster[1].second && show(0).buttons.front().selected &&
        lobby.Remaining(now) == 4980, "Ready timer or roster incorrect");
    lobby.Receive({{"phaseEndsAtMs", nullptr}}, now, 0ms);
    Check(!show(0).progress, "Ready cancellation left a timer");
    lobby.Receive(Json::parse(R"({"phase":"voting","votes":{"a":"classic","b":"classic"},
        "serverTimeMs":3000,"phaseEndsAtMs":4500})"), now, 0ms);
    const auto vote = show(0);
    Check(vote.buttons.size() == 4 && vote.buttons.front().selected && vote.buttons.front().label.back() == '2' &&
        vote.detail == "VOTE   1.5S", "C++ vote tally or shortened deadline incorrect");
    lobby.Receive(Json::parse(R"({"votes":{"classic":1,"color_paint":1}})"), now, 0ms);
    Check(show(0).buttons.back().label.back() == '1', "Web revote tally ignored");

    auto draw = Json::parse(R"({"phase":"roulette","serverTimeMs":4000,"phaseEndsAtMs":8500,
        "rouletteTickets":[{"playerId":"a","playerName":"A","modeId":"classic"},
        {"playerId":"b","playerName":"B","modeId":"color_paint"}],"winningTicketIndex":1,
        "selectedModeId":"color_paint"})");
    lobby.Receive(draw, now, 0ms);
    Check(show(0).roulette->center == 2 && !show(3399).roulette->landed, "Roulette start or duration incorrect");
    const auto landed = show(3400);
    const int landing = landed.roulette->landing;
    Check(landed.roulette->landed && landed.roulette->center == landing && landing % 2 == 1 &&
        show(4500).detail == "color_paint   /   B" && show(1700).roulette->center == landing - (landing - 2) / 16.0f,
        "Roulette failed to decelerate or hold the server-selected ticket");
    draw["serverTimeMs"] = 7500;
    lobby.Receive(draw, now, 0ms);
    Check(show(0).roulette->landed, "A late phase update restarted the animation");
    draw["winningTicketIndex"] = 0;
    lobby.Receive(draw, now, 0ms);
    Check(!show(0).roulette, "Conflicting draw invented a winner");
    lobby.Receive({{"phase", "countdown"}, {"serverTimeMs", 0}, {"phaseEndsAtMs", 3400}}, now, 0ms);
    Check(show(0).countdown == "3" && show(1000).countdown == "2" && show(2000).countdown == "1" &&
        show(3000).countdown == "START!" && !show(3000).roulette, "Countdown boundary mismatch");
}

void CheckHudData(const Json& play, const Json& recording)
{
    auto frame = ReadSnapshot(recording.at("snapshots").front());
    frame.mode = "color_paint";
    WorldView world;
    world.ReadSnapshot(frame, "me", play);
    auto& me = world.player;
    auto& rival = world.others.at(0);
    me.paintCount = 1;
    me.status.score = 100;
    rival.paintCount = 1;
    me.name = "Zed";
    rival.name = "amy";
    auto hud = MakeOnlineHud(world);
    Check(hud.stats == "PAINT 1/2  /  BEST 1  /  SCORE 100" && hud.rank == "RANK 2/2",
        "Paint HUD missed the actual number of jellies or the name tie break");
    rival.name = "ZED";
    Check(MakeOnlineHud(world).rank == "RANK 1/2", "Lowercase letters precede uppercase at the first case difference");
    rival.name = me.name;
    Check(MakeOnlineHud(world).rank == "RANK 2/2", "Identical names must follow the original roster");
    me.paintCount = 0;
    me.status.score = 0;
    rival.paintCount = 2;
    hud = MakeOnlineHud(world);
    Check(hud.stats == "PAINT 0/2  /  BEST 2  /  SCORE 0" && hud.rank == "RANK 2/2", "Repaint left stale counts");

    world.mode = "eat_battle";
    me.kills = 2;
    me.status.level = 2;
    me.status.score = 1200;
    rival.kills = 1;
    rival.status.level = 4;
    hud = MakeOnlineHud(world);
    Check(hud.stats == "KILLS 2  /  LV.2  /  SCORE 1200" && hud.rank == "RANK 1/2", "Kill priority lost");
    rival.kills = 2;
    Check(MakeOnlineHud(world).rank == "RANK 2/2", "Battle level tie break missing");
    rival.status.level = 2;
    rival.status.score = 1201;
    Check(MakeOnlineHud(world).rank == "RANK 2/2", "Battle score tie break missing");
    rival.status.score = 1200;
    Check(MakeOnlineHud(world).rank == "RANK 2/2", "Battle roster tie break missing");
    me.alive = false;
    me.respawnAtMs = 4000;
    me.shieldUntilMs = 7500;
    world.elapsedMs = 2999;
    Check(MakeOnlineHud(world).objective == "RESPAWN IN 2S", "Respawn countdown rounded down");
    world.elapsedMs = 4000;
    me.alive = true;
    Check(MakeOnlineHud(world).objective == "SHIELD 4S", "Spawn protection missing");
    world.elapsedMs = 7500;
    Check(MakeOnlineHud(world).objective == "GET THE MOST KILLS", "Expired protection still shown");

    world.mode = "survival";
    me.status.absorbedSinceGrowth = 1;
    hud = MakeOnlineHud(world);
    Check(hud.rank.empty() && hud.stats == "ALIVE 2/2  /  LV.2  1/2  /  SCORE 1200", "Growth progress missing");
    me.status.level = 5;
    Check(MakeOnlineHud(world).stats.find("LV.5  /  SCORE") != std::string::npos, "Growth past max level");
    me.alive = false;
    hud = MakeOnlineHud(world);
    Check(hud.objective == "ELIMINATED" && hud.stats == "ALIVE 1/2  /  SPECTATING  /  SCORE 1200",
        "Spectator lost the survivor count");

    world.mode = "classic";
    me.alive = true;
    me.clearRank = 2;
    hud = MakeOnlineHud(world);
    Check(!hud.showClassicGoal && hud.rank == "CLEAR RANK 2" && hud.showMinimap, "Clear rank missing");
    me.clearRank = 0;
    hud = MakeOnlineHud(world);
    Check(hud.showClassicGoal && hud.rank.empty() && hud.objective.empty(), "Stale rank on restart");
}

void CheckRivalsAndResults()
{
    using Hint = OnlineHud::Rival::Hint;
    WorldView world;
    world.mode = "eat_battle";
    world.headOffset = 0.75f;
    auto& me = world.player;
    me.id = "me";
    auto& rival = world.others.emplace_back(PlayerState{});
    rival.id = "other";
    rival.name = "Bear";
    rival.position = {30, 0, 40};
    rival.displayPosition = {10, 0, 25};
    rival.status.modelScale = 2.24f;
    rival.shieldUntilMs = 1000;
    auto marker = MakeOnlineHud(world).rivals.at(0);
    Check(marker.name == "Bear" && marker.position == rival.displayPosition && marker.distance == 50 &&
        marker.headHeight == world.headOffset * rival.status.modelScale, "Wrong marker position or distance");
    Check(marker.hint == Hint::Danger && marker.shield && !CanEat(rival, me, 0),
        "Threat on contact was mistaken for an actual kill");
    me.shieldUntilMs = 1500;
    Check(MakeOnlineHud(world).rivals.at(0).hint == Hint::None, "Shielded local player threatened");
    world.elapsedMs = 1000;
    rival.status.modelScale = 2;
    me.status.level = 2;
    marker = MakeOnlineHud(world).rivals.at(0);
    Check(!marker.shield && marker.hint == Hint::Prey, "Shield expiration or protected attack incorrect");
    me.alive = false;
    Check(MakeOnlineHud(world).rivals.at(0).hint == Hint::None, "Dead player could attack");
    me.alive = true;
    rival.alive = false;
    Check(MakeOnlineHud(world).rivals.empty(), "Eliminated player marked");
    rival.alive = true;
    rival.shieldUntilMs = 2000;
    world.mode = "classic";
    marker = MakeOnlineHud(world).rivals.at(0);
    Check(!marker.shield && marker.hint == Hint::None, "Battle state leaked to classic");
    rival.clearRank = 1;
    Check(MakeOnlineHud(world).rivals.empty(), "Cleared player still targeted");
    rival.clearRank = 0;
    rival.name = u8"젤리";
    Check(MakeOnlineHud(world).rivals.at(0).name == "other", "Unsupported glyphs did not fall back to ID");
    world.others.clear();
    Check(MakeOnlineHud(world).rivals.empty(), "Departed player still targeted");

    WorldSnapshot last;
    last.matchId = "round";
    last.tick = 73;
    last.mode = "eat_battle";
    last.players = {{"me", "Local"}, {"other", "Bear"}, {"third", "Third"}};
    last.players[1].kills = 3;
    MatchResult result{"round", "time", 73,
        {{"other", 1500, 1}, {"fourth", 0, 4}, {"me", 1200, 2}, {"third", 300, 3}}, "other"};
    auto board = MakeOnlineResults(result, &last, "me");
    Check(board.rows.size() == 4 && board.rows[0].winner && board.rows[0].performance == "3" &&
        board.rows[1].local && board.rows[1].score == 1200 && board.rows[1].rank == 2 &&
        board.rows[3].name == "fourth" && board.headline == "WINNER  Bear", "Four-player standings incorrect");
    last.mode = "classic";
    last.players[1].clearRank = 1;
    Check(MakeOnlineResults(result, &last, "me").rows[0].performance == "1", "Clear rank missing");
    last.mode = "color_paint";
    last.players[1].paintCount = 15;
    Check(MakeOnlineResults(result, &last, "me").rows[0].performance == "15", "Paint count missing");
    last.mode = "survival";
    last.players[0].alive = false;
    Check(MakeOnlineResults(result, &last, "me").rows[1].performance == "OUT", "Elimination missing");
    last.tick = 72;
    board = MakeOnlineResults(result, &last, "me");
    Check(board.metric.empty() && board.rows[0].performance.empty() && board.rows[0].name == "Bear",
        "Older snapshot was used as a source of final stats");
    last.matchId = "old";
    Check(MakeOnlineResults(result, &last, "me").rows[0].name == "other", "Another match supplied names");
    result.winnerId.clear();
    result.reason = "eliminated";
    board = MakeOnlineResults(result, nullptr, "me");
    Check(board.headline == "NO WINNER" && !board.rows[0].winner && board.rows[1].local,
        "A draw with no final snapshot promoted a winner");
}

void CheckMarkerLayout(Ui& ui, OnlinePanel& panel, const Json& map, bool touch)
{
    using namespace StageTen;
    panel.hud = {};
    panel.hud.showMinimap = true;
    panel.hud.showClassicGoal = true;
    panel.hud.localHeadHeight = 0.2f;
    StageTwo::Status status;
    status.targetType = StageTwo::ColorType::Red;
    status.targetLevel = 4;
    panel.hud.rivals = {{"Amber", {}, 0, 10, 1}, {"Mint", {}, 0, 15, 3}, {"Coral", {}, 0, 32, 5}};
    panel.hud.rivals[1].hint = OnlineHud::Rival::Hint::Danger;
    panel.hud.rivals[2].shield = true;
    const auto verify = [&](const ScreenLayout& layout, glm::vec2 point, bool outside) {
        const auto scale = touch ? glm::vec2(1) : layout.ui.size / layout.surfaceSize;
        const auto bottom = touch ? layout.HudOffset(HudAnchor::BottomLeft) : glm::vec2(0);
        const auto top = glm::vec2(1) + (touch ? layout.HudOffset(HudAnchor::TopRight) : glm::vec2(0));
        const auto projection = touch ? layout.WorldToUiClip() : glm::mat4(1);
        for (auto& rival : panel.hud.rivals) {
            rival.position = {point, 0};
        }
        const auto sprites = ui.Draw(status, false, projection, {}, scale, {}, {bottom, top});
        const auto minimap = MinimapPlacement::Make(map, {}, layout.ui.size);
        const auto separated = [](glm::vec2 a, glm::vec2 b, glm::vec2 size) {
            const auto gap = glm::abs(a - b) - size * 0.5f;
            return gap.x >= 0 || gap.y >= 0;
        };
        std::vector<Sprite> plates;
        int arrows = 0;
        for (const auto& sprite : sprites) {
            if (sprite.hudAnchor != HudAnchor::Projected) {
                continue;
            }
            if (sprite.primitive == Primitive::Arrow) {
                ++arrows;
                Check(glm::dot(sprite.arrowDirection, glm::normalize(point * layout.surfaceSize)) > 0.99f,
                    "Arrow does not point towards off-screen player");
            }
            if (sprite.primitive != Primitive::Rectangle || sprite.tint.a == 1) {
                continue;
            }
            const auto first = layout.ui.ToSurface(sprite.origin + glm::vec2(0, sprite.size.y));
            const auto end = first + sprite.size * layout.ui.size;
            Check(glm::all(glm::greaterThanEqual(first, layout.safe.origin)) &&
                glm::all(glm::lessThanEqual(end, layout.safe.origin + layout.safe.size)), "Marker clipped");
            const auto center = sprite.origin + sprite.size * 0.5f;
            const auto local = layout.ui.ToCanvas(layout.surfaceSize * 0.5f);
            Check(separated(center, local, sprite.size + glm::vec2(9.0f / 16, 1) *
                (panel.hud.localHeadHeight * layout.surfaceSize.y / layout.ui.size.y)), "Marker covers local player");
            for (const auto& fixed : sprites) {
                if (fixed.hudAnchor == HudAnchor::TopLeft) {
                    const auto offset = touch ? layout.HudOffset(HudAnchor::TopLeft) : glm::vec2(0);
                    Check(separated(center, fixed.origin + offset + fixed.size * 0.5f, sprite.size + fixed.size),
                        "Marker covers classic objective");
                }
            }
            Check(separated(center, minimap.center / layout.ui.size + (top - 1.0f),
                sprite.size + minimap.dimensions / layout.ui.size), "Marker overlaps map");
            if (touch) {
                Check(separated(center, bottom + moveCenter, sprite.size + moveRadius * 2.0f) &&
                    separated(center, glm::vec2(top.x - 1, bottom.y) + jumpCenter, sprite.size + jumpRadius * 2.0f),
                    "Marker overlaps controls");
            }
            for (const auto& plate : plates) {
                Check(separated(center, plate.origin + plate.size * 0.5f, sprite.size + plate.size),
                    "Stacked player labels overlap");
            }
            plates.push_back(sprite);
        }
        Check(plates.size() == 3 && arrows == (outside ? 3 : 0), "Marker lost or wrong off-screen state");
    };
    for (const auto size : {glm::vec2(1280, 720), glm::vec2(1024, 768), glm::vec2(2340, 1080),
            glm::vec2(3840, 1080)}) {
        const auto layout = ScreenLayout::Make(size, {{}, size});
        for (auto point : {glm::vec2(0), glm::vec2(0.96f, 0.3f), glm::vec2(-0.7f, -0.55f),
                glm::vec2(2, 0), glm::vec2(-3, 1), glm::vec2(-0.78f, 0.35f), glm::vec2(0, -2), glm::vec2(0, 2)}) {
            verify(layout, point, glm::any(glm::greaterThan(glm::abs(point), glm::vec2(1))));
        }
    }
    if (touch) {
        const auto cutout = ScreenLayout::Make({2340, 1080}, {{81, 144}, {2115, 936}},
            CanvasViewport{{81, 0}, {2259, 1080}});
        verify(cutout, {0.85f, 0}, false);
        verify(cutout, {-2, -1}, true);
    }
}

void CheckHudLayout(const std::vector<StageTen::Sprite>& sprites, const Json& map, bool showMap, bool touch)
{
    using namespace StageTen;
    const auto verify = [&](const ScreenLayout& layout) {
        const auto offset = [&](HudAnchor anchor) { return touch ? layout.HudOffset(anchor) : glm::vec2(0); };
        const auto inBounds = [&](glm::vec2 first, glm::vec2 last) {
            return glm::all(glm::greaterThanEqual(first, layout.safe.origin - 0.01f)) &&
                glm::all(glm::lessThanEqual(last, layout.safe.origin + layout.safe.size + 0.01f));
        };
        const auto origin = glm::vec2(layout.UiRect()) * layout.surfaceSize + layout.ui.size * offset(HudAnchor::TopRight);
        const auto placement = MinimapPlacement::Make(map, origin, layout.ui.size);
        const auto center = glm::vec2(placement.center.x, layout.surfaceSize.y - placement.center.y);
        const auto mapStart = center - placement.dimensions * 0.5f;
        const auto mapEnd = center + placement.dimensions * 0.5f;
        Check(!showMap || inBounds(mapStart, mapEnd), "Minimap outside safe area");
        float timerEnd = 0, barStart = layout.surfaceSize.y;
        for (const auto& sprite : sprites) {
            const auto anchor = sprite.hudAnchor;
            if (anchor == HudAnchor::None) {
                continue;
            }
            const auto start = layout.ui.ToSurface(sprite.origin + offset(anchor) + glm::vec2(0, sprite.size.y));
            const auto end = start + sprite.size * layout.ui.size;
            Check(inBounds(start, end), "HUD outside safe area");
            Check(!showMap || end.x <= mapStart.x || end.y <= mapStart.y || start.x >= mapEnd.x ||
                start.y >= mapEnd.y, "HUD overlaps minimap");
            if (anchor == HudAnchor::Top) {
                if (!sprite.file.empty() && sprite.primitive == Primitive::Rectangle) {
                    timerEnd = std::max(timerEnd, end.y);
                } else {
                    barStart = std::min(barStart, start.y);
                }
            }
        }
        Check(timerEnd > 0 && timerEnd < barStart && barStart < layout.surfaceSize.y, "Timer overlaps online stats");
        if (touch && showMap) {
            const auto jumpTop = layout.ui.ToSurface(jumpCenter + offset(HudAnchor::BottomRight) + jumpRadius);
            Check(mapEnd.y < jumpTop.y, "Minimap overlaps jump control");
        }
    };
    for (const glm::vec2 size : {glm::vec2(854, 480), glm::vec2(1024, 768), glm::vec2(1280, 720),
            glm::vec2(1920, 1200), glm::vec2(2340, 1080), glm::vec2(2560, 1080), glm::vec2(3840, 1080)}) {
        verify(ScreenLayout::Make(size, {{}, size}));
    }
    if (touch) {
        verify(ScreenLayout::Make({2340, 1080}, {{81, 144}, {2115, 936}}, CanvasViewport{{81, 0}, {2259, 1080}}));
        verify(ScreenLayout::Make({2340, 1080}, {{0, 0}, {2259, 1080}}));
    }
}

void CheckUi(const ContentSource& content, const Json& play)
{
    const auto manifest = content.ReadJson("presentation.json");
    Audio audio(content, manifest.at("clips"), true);
    for (bool touch : {false, true}) {
        ClientSessionController sessions(play);
        OnlineGame game(sessions, content);
        Ui ui(manifest, audio, {}, UserFiles{}, touch);
        const auto sync = [&] {
            game.Update(Clock::now(), {}, true, {});
            // The UI must own the glyph metrics after the supplied JSON is released.
            ui.SyncOnline(game.panel, Json{{"font", play.at("font")},
                {"visual", {{"minimap", play.at("visual").at("minimap")}}}});
        };
        const auto click = [&](glm::vec2 point) {
            ui.Update({point, true, false, false, true}, 0.016, false);
            ui.Update({point, false, false, false, false}, 0.016, false);
            sync();
        };
        sync();
        ui.SetCaptureView("menu");
        click({0.84f, 0.5f});
        Check(ui.GetScreen() == Screen::Online && !ui.HasWorld(), "Online menu did not open");
        const auto sprites = ui.Draw({}, false, glm::mat4(1), {}, glm::vec2(1));
        Check(std::any_of(sprites.begin(), sprites.end(), [](const auto& sprite) {
            return sprite.primitive == StageTen::Primitive::Glyph && sprite.uvRect.z > 0 && sprite.uvRect.z < 1;
        }), "No font atlas sprites");
        click({0.59f, 0.20f});
        Check(game.panel.editingName, "Nickname pad did not open");
        click({0.5f, 0.205f});
        click({0.18f, 0.59f});
        click({0.26f, 0.59f});
        click({0.74f, 0.205f});
        Check(!game.panel.editingName && game.panel.buttons.at(14).label == "NAME  AB", "Nickname edit failed");
        auto& draw = game.panel.roulette.emplace();
        draw.tickets = {{"a", "A", "classic"}, {"b", "B", "survival"}};
        draw.center = draw.landing = 29;
        draw.landed = true;
        game.panel.buttons = {{"back", "LEAVE"}};
        ui.SyncOnline(game.panel, play);
        const auto wheel = ui.Draw({}, false, glm::mat4(1), {}, glm::vec2(1));
        Check(std::count_if(wheel.begin(), wheel.end(), [](const auto& sprite) {
            return sprite.size == glm::vec2(0.144f, 0.208f);
        }) == 5, "Roulette strip missing");
        sync();
        game.panel.playing = true;
        WorldView world;
        game.panel.hud = MakeOnlineHud(world);
        ui.SyncOnline(game.panel, play);
        StageTwo::Status status;
        status.targetType = static_cast<StageTwo::ColorType>(0);
        status.targetLevel = 4;
        const auto hud = ui.Draw(status, false, glm::mat4(1), {}, glm::vec2(1));
        const auto bar = std::find_if(hud.begin(), hud.end(), [](const auto& sprite) {
            return sprite.hudAnchor == StageTen::HudAnchor::Top && sprite.file.empty() &&
                sprite.tint.a > 0.5f && sprite.tint.a < 1 && sprite.tint.r < 0.1f;
        });
        Check(bar != hud.end() && std::any_of(bar, hud.end(), [](const auto& sprite) {
            return sprite.primitive == StageTen::Primitive::Glyph && sprite.hudAnchor == StageTen::HudAnchor::Top;
        }), "Online HUD missing its background or text");
        const auto goal = std::find_if(hud.begin(), hud.end(), [](const auto& sprite) {
            return sprite.hudAnchor == StageTen::HudAnchor::TopLeft && !sprite.file.empty();
        });
        Check(goal != hud.end(), "Classic target missing");
        for (const auto* mode : {"eat_battle", "color_paint", "classic", "survival", "classic"}) {
            game.panel.playing = false;
            game.panel.hud = {};
            ui.SyncOnline(game.panel, play);
            Check(!ui.ShowsMinimap(), "Map visible in the lobby");
            world.mode = mode;
            game.panel.playing = true;
            game.panel.hud = MakeOnlineHud(world);
            ui.SyncOnline(game.panel, play);
            const auto draw = ui.Draw(status, true, glm::mat4(1), {}, glm::vec2(1));
            const bool classic = world.mode == "classic";
            Check(std::any_of(draw.begin(), draw.end(), [&](const auto& sprite) {
                return sprite.file == goal->file;
            }) == classic, "Classic goal leaked across modes");
            Check(std::any_of(draw.begin(), draw.end(), [](const auto& sprite) {
                return sprite.hudAnchor == StageTen::HudAnchor::TopLeft && sprite.primitive == StageTen::Primitive::Glyph;
            }) != classic, "Mode objective visibility incorrect");
            Check(ui.ShowsMinimap() == (world.mode != "survival"), "Incorrect minimap visibility");
            CheckHudLayout(draw, play.at("visual").at("minimap"), ui.ShowsMinimap(), touch);
        }
        CheckMarkerLayout(ui, game.panel, play.at("visual").at("minimap"), touch);
        game.panel.playing = false;
        game.panel.results.emplace().rows.resize(4);
        game.panel.buttons = {{"room", "LOBBY"}, {"back", "LEAVE"}};
        ui.SyncOnline(game.panel, play);
        const auto board = ui.Draw({}, false, glm::mat4(1), {}, glm::vec2(1));
        Check(std::none_of(board.begin(), board.end(), [](const auto& sprite) {
            return sprite.hudAnchor == StageTen::HudAnchor::Projected;
        }), "Rival on result screen");
        ui.Update({{0.5f, 0.17f}, true, false, false, true}, 0.016, false);
        ui.Update({{0.5f, 0.17f}, false, false, false, false}, 0.016, false);
        Check(game.panel.action == "room", "Result lobby button did not move with table");
        sync();
        click({0.38f, 0.2f});
        Check(game.panel.detail.empty(), "Address clear button failed");
        click({0.22f, 0.57f});
        Check(game.panel.detail == "1", "Keypad failed");
        click({0.12f, 0.87f});
        Check(ui.GetScreen() == Screen::Menu && !game.panel.active, "Menu return failed");
        click({0.24f, 0.72f});
        Check(ui.GetScreen() == Screen::Prologue, "Offline entry broken");
    }
}

struct Message {
    std::weak_ptr<ix::WebSocket> socket;
    Json data;
};

class MockRoom {
public:
    MockRoom(const std::string& certificate, const std::string& key, const std::string& mode)
        : mode(mode)
    {
#ifdef IXWEBSOCKET_USE_TLS
        ix::SocketTLSOptions options;
        options.tls = true;
        options.certFile = certificate;
        options.keyFile = key;
        // This mock server does not request client certificates. The app verifies its server.
        options.caFile = "NONE";
        server.setTLSOptions(options);
#endif
        server.setOnConnectionCallback([](const ix::HttpRequestPtr& request, auto) {
            Json body;
            if (request->uri == "/api/modes") {
                body = Json::parse(R"({"modes":[{"id":"classic"},{"id":"eat_battle"},{"id":"survival"},{"id":"color_paint"},{"id":"unsupported"}]})");
            } else if (request->uri == "/api/rooms" && request->method == "POST") {
                body = Json::parse(R"({"room":{"id":"created"}})");
            } else if (request->uri == "/api/rooms") {
                body = Json::parse(R"({"rooms":[{"id":"busy","joinable":false},{"id":"test","joinable":true}]})");
            }
            return std::make_shared<ix::HttpResponse>(200, "OK", ix::HttpErrorCode::Ok,
                ix::WebSocketHttpHeaders{{"Content-Type", "application/json"}}, body.dump());
        });
        static_cast<ix::WebSocketServer&>(server).setOnConnectionCallback([this](std::weak_ptr<ix::WebSocket> weak, auto) {
            auto socket = weak.lock();
            socket->setOnMessageCallback([weak, this](const ix::WebSocketMessagePtr& event) {
                if (event->type == ix::WebSocketMessageType::Message) {
                    std::lock_guard<std::mutex> lock(mutex);
                    messages.push_back({weak, Json::parse(event->str, nullptr, false)});
                }
            });
        });
        Check(server.listenAndStart(), "Cannot bind mock room");
    }

    ~MockRoom() { server.stop(); }

    void Send(const std::string& id, const Json& data)
    {
        const auto client = clients.at(id).lock();
        Check(client && client->sendText(data.dump()).success, "Mock send failed for " + id +
            " / " + data.at("type").get<std::string>());
    }

    void Both(const Json& data)
    {
        Send("host", data);
        Send("guest", data);
    }

    void Pump()
    {
        std::vector<Message> batch;
        {
            std::lock_guard<std::mutex> lock(mutex);
            batch.swap(messages);
        }
        for (auto& message : batch) {
            auto& data = message.data;
            const std::string type = data.at("type");
            const auto socket = message.socket.lock();
            if (type == "join") {
                Check(data.at("room") == "test" && data.at("hostProtocol") == 1, "Wrong join request");
                const std::string id = clients.empty() ? "host" : "guest";
                clients[id] = socket;
                Send(id, {{"type", "welcome"}, {"room", "test"}, {"playerId", id}, {"phase", "waiting"}});
                continue;
            }
            const std::string id = clients.at("host").lock() == socket ? "host" : "guest";
            if (type == "ping") {
                // A background notification can close the socket before this heartbeat is drained.
                if (socket) {
                    const Json pong{{"type", "pong"}, {"clientTimeMs", data.at("clientTimeMs")}, {"serverTimeMs", 1000}};
                    socket->sendText(pong.dump());
                }
            } else if (type == "ready_vote") {
                Check(data.at("ready") == true, "Unexpected vote");
                Send(id, {{"type", "ready_update"}, {"phase", "voting"}, {"readyPlayerIds", Json::array({id})}});
            } else if (type == "vote_mode") {
                Check(data.at("modeId") == mode, "Wrong vote");
                voted.insert(id);
            } else if (type == "host_endpoint") {
                Check(id == "host" && data.at("available") == true, "Listener unavailable");
                endpoint = data.at("address").get<std::string>();
            } else if (type == "direct_ready") {
                direct.insert(id);
            } else if (type == "world_ready") {
                Check(data.at("mapVersion") == "stage9" && data.at("rulesVersion") == mode + "-1" &&
                    data.at("assetsReady") && data.at("routesReady"), "Missing readiness metadata");
                Check(loaded.insert(id).second, "Duplicate world readiness");
            } else if (type == "world_snapshot" || type == "game_event" || type == "snapshot_chunk") {
                Check(id == "host" && !data.contains("routeVersion"), "Duplicate relay fan-out");
                if (type == "world_snapshot") {
                    ++snapshots;
                    // Emulate a browser that only receives the common relay stream.
                    if (web && web->ReceiveSnapshot(ReadSnapshot(data))) {
                        web->SampleInput({-1, 0}, snapshots == 1);
                        if (const auto frame = web->BuildInput()) {
                            auto input = Encode(*frame);
                            input.update({{"senderId", "web"}, {"hostGeneration", 1}, {"routeVersion", 1}});
                            if (snapshots == 1) {
                                firstWebInput = std::move(input);
                            } else {
                                Send("host", input);
                            }
                        }
                    }
                }
                if (relayed && !(mode == "color_paint" && data.contains("result"))) {
                    data["routeVersion"] = 2;
                    Send("guest", data);
                }
            } else if (type == "player_input") {
                Check(id == "guest" && data.at("routeVersion") == 2, "Unexpected relay input");
                if (hostDropped) {
                    continue;
                }
                data["senderId"] = "guest";
                Send("host", data);
                ++inputs;
            } else if (type == "route_request") {
                const int expected = data.at("matchId") == "next" ? 0 : 1;
                Check(data.at("playerId") == "guest" && data.at("routeVersion") == expected, "Wrong affected player");
                ++requests;
            } else if (type == "match_result") {
                Check(id == "host", "Guest submitted result");
                result = ReadResult(data);
                ++results;
                if (mode == "color_paint") {
                    // The final snapshot was intentionally dropped. A stale generation
                    // is followed by two copies of the server's confirmed standings.
                    auto stale = data;
                    stale["hostGeneration"] = 99;
                    Send("guest", stale);
                    Send("guest", data);
                    Send("guest", data);
                }
            } else if (type == "app_background") {
                background = true;
            }
        }
    }

    std::string Address() { return "127.0.0.1:" + std::to_string(server.getPort()); }
    void DropHost()
    {
        hostDropped = true;
        if (auto socket = clients.at("host").lock()) {
            socket->close();
        }
    }
    std::set<std::string> voted, direct, loaded;
    std::string endpoint;
    int requests = 0, snapshots = 0, inputs = 0, results = 0;
    bool relayed = false, background = false;
    std::optional<MatchResult> result;
    std::optional<GuestSession> web;
    Json firstWebInput;

    const PlayerState& WebPlayer() const
    {
        const auto& players = web->GetSnapshot()->players;
        const auto it = std::find_if(players.begin(), players.end(), [](const auto& p) { return p.id == "web"; });
        Check(it != players.end(), "Web player removed");
        return *it;
    }

private:
    const std::string mode;
    bool hostDropped = false;
    std::mutex mutex;
    std::vector<Message> messages;
    std::map<std::string, std::weak_ptr<ix::WebSocket>> clients;
    ix::HttpServer server{0, "127.0.0.1"};
};

void Round(const ContentSource& content, const Json& scene, Json config, const std::string& certificate,
    const std::string& key)
{
    const auto mode = config.at("mode").get<std::string>();
    MockRoom room(certificate, key, mode);
    ClientSessionController host(scene), guest(scene);
    OnlineGame a(host, content), b(guest, content);
    auto now = Clock::now();
    auto guestLag = 0ms;
    StageTwo::Input input;
    bool hostGraphics = false, guestGraphics = false, hostUnfocused = false, guestUnfocused = false;
    const auto step = [&] {
        room.Pump();
        if (hostUnfocused) {
            a.UpdateUnfocused(now);
        } else {
            a.Update(now, {}, hostGraphics, {});
        }
        if (guestUnfocused) {
            b.UpdateUnfocused(now);
        } else {
            b.Update(now - guestLag, input, guestGraphics, {});
        }
        input.jump = false;
        std::this_thread::sleep_for(2ms);
    };
    const auto until = [&](auto condition, const char* description) {
        const auto deadline = Clock::now() + 3s;
        while (!condition() && Clock::now() < deadline) {
            step();
        }
        Check(condition(), std::string(description) + " / " + a.panel.title + " " + a.panel.notice +
            " / " + b.panel.title + " " + b.panel.notice);
    };
    for (auto* app : {&a, &b}) {
        for (const auto* action : {"open", "clear"}) {
            app->panel.action = action;
            step();
        }
        for (const char digit : room.Address()) {
            app->panel.action = digit;
            step();
        }
        app->panel.action = "list";
        until([&] { return app->panel.detail == "test"; }, "No room list");
        app->panel.action = "next";
        step();
        Check(app->panel.detail == "busy" && std::none_of(app->panel.buttons.begin(), app->panel.buttons.end(),
            [](const auto& button) { return button.action == "join"; }), "Locked room offered a join action");
        app->panel.action = "create";
        until([&] { return app->panel.detail == "created"; }, "Room creation failed");
        app->panel.action = "next";
        step();
        app->panel.action = "join";
        until([&] { return app->panel.title == "test  /  waiting"; }, "Room join failed");
        app->panel.action = "ready";
        until([&] { return app->panel.title == "test  /  voting"; }, "No voting phase");
        Check(app->panel.buttons.size() == 5 && app->panel.voting, "Unsupported mode offered");
        app->panel.action = mode;
        step();
    }
    until([&] { return room.voted.size() == 2; }, "Votes missing");
    // Advance the simulated frame clock across a loading pause while the actual
    // loopback ping is in flight. It must not shorten the 100ms start countdown.
    now += 2s;
    step();
    now += 500ms;
    step();
    config["limitSeconds"] = 1.0;
    room.web.emplace(config.at("matchId").get<std::string>(), "web");
    const Json common{{"matchId", config.at("matchId")}, {"hostGeneration", 1}};
    auto assignment = common;
    assignment.update({{"type", "host_assigned"}, {"roomId", "test"}, {"hostId", "host"}, {"config", config},
        {"players", Json::parse(R"([{"id":"host","name":"H"},{"id":"guest","name":"G"},{"id":"web","name":"W"}])")}});
    room.Both(assignment);
    until([&] { return !room.endpoint.empty(); }, "Endpoint not registered");
    Check(!a.CanPrepareWorld() && !b.CanPrepareWorld(), "Blocking preparation before route selection");
    auto route = common;
    route.update({{"type", "route_commit"}, {"routeVersion", 1}, {"route", "Relay"}, {"playerId", "web"}});
    room.Send("host", route);
    auto ticket = common;
    ticket.update({{"type", "direct_ticket"}, {"ticket", "test-only"}, {"playerId", "guest"},
        {"serverTimeMs", 1000}, {"expiresAtMs", 5000}});
    room.Send("host", ticket);
    ticket.update({{"type", "direct_offer"}, {"address", room.endpoint}});
    room.Send("guest", ticket);
    until([&] { return room.direct.size() == 2; }, "Two direct reports missing");
    Check(room.loaded.empty(), "Ready before commit");
    Check(!a.CanPrepareWorld() && !b.CanPrepareWorld(), "Direct reports mistaken for a committed route");
    route.update({{"playerId", "guest"}, {"route", "Direct"}});
    room.Both(route);
    hostUnfocused = true;
    until([&] { return a.CanPrepareWorld() && b.CanPrepareWorld(); }, "Direct route did not unlock preparation");
    hostGraphics = true;
    for (int i = 0; i < 10; ++i) {
        now += 100ms;
        step();
    }
    Check(room.loaded.empty(), "Unfocused host or unprepared guest signalled readiness");
    hostUnfocused = false;
    until([&] { return room.loaded.count("host"); }, "Host not ready");
    Check(!room.loaded.count("guest"), "Ready before GPU assets");
    guestGraphics = true;
    until([&] { return room.loaded.size() == 2; }, "Guest not ready");

    auto start = common;
    start.update({{"type", "match_start"}, {"serverTimeMs", 2000}, {"startAtMs", 2100}});
    const auto startWithEarlySnapshot = [&] {
        room.Both(start);
        for (int i = 0; i < 20; ++i) {
            step();
        }
        Check(!host.Snapshot() && !guest.Snapshot(), "Early simulation");
        const auto previous = room.snapshots;
        const auto received = b.Stats().received;
        // The host reaches the start time before the guest. Freeze the host
        // after its first snapshot so a second send cannot mask a discarded one.
        guestLag = 40ms;
        now += 100ms;
        until([&] { return room.snapshots > previous && b.Stats().received > received; },
            "First snapshot did not arrive");
        step();
        Check(!guest.Snapshot() && !b.LastReceipt().count && !b.panel.playing, "Guest started too early");
        guestLag = 0ms;
        step();
        Check(b.panel.playing && b.LastReceipt().count == 1 && guest.Snapshot()->tick == host.Snapshot()->tick,
            "Guest lost the first snapshot during countdown");
    };
    startWithEarlySnapshot();
    const auto firstReceipt = b.LastReceipt();
    Check(!a.LastReceipt().count && firstReceipt.count > 0 && firstReceipt.route == Route::Direct &&
        firstReceipt.received != TimePoint{}, "Missing direct snapshot timing or host counted incoming states");
    for (const auto* panel : {&a.panel, &b.panel}) {
        const auto& hud = panel->hud;
        Check(hud.showClassicGoal == (mode == "classic") && hud.showMinimap == (mode != "survival"),
            "Incorrect online goal or minimap");
        Check(hud.stats.find("SCORE ") != std::string::npos, "Missing own score");
        if (mode == "survival") {
            Check(hud.stats.find("ALIVE 3/3") == 0 && hud.rank.empty(), "Survival alive count missing");
        } else if (mode == "color_paint") {
            Check(hud.stats.find("PAINT ") == 0 && hud.rank.find("/3") != std::string::npos, "Paint rank missing");
        } else if (mode == "eat_battle") {
            Check(hud.stats.find("KILLS ") == 0 && hud.rank.find("/3") != std::string::npos, "Battle rank missing");
        } else {
            Check(hud.rank.empty(), "Premature clear rank");
        }
    }
    // Hold simulated time still until the relay input reaches the host. A packet
    // alone must not trigger a snapshot before the jump reaches the simulation.
    const auto received = a.Stats().received + room.firstWebInput.dump().size();
    room.Send("host", room.firstWebInput);
    until([&] { return a.Stats().received >= received; }, "Web input did not arrive");
    step();
    Check(room.snapshots == 1 && !room.WebPlayer().lastJumpId, "Jump published before physics");
    now += 40ms;
    until([&] { return room.WebPlayer().lastJumpId == 1; }, "Relay jump waited for the 50ms deadline");
    Check(room.snapshots == 2 && b.LastReceipt().count == firstReceipt.count,
        "Early relay acknowledgement duplicated or delivered to direct guest");
    input.axes = {1, 0};
    input.jump = true;
    for (int i = 2; i < 12; ++i) {
        now += 20ms;
        step();
    }
    until([&] { return guest.GetWorldView().player.lastJumpId == 1 && room.snapshots >= 5; }, "Direct input missing");
    const auto before = guest.GetWorldView().player.lastSequence;
    const auto webBefore = room.WebPlayer().lastSequence;
    Check(webBefore && room.WebPlayer().lastJumpId == 1, "Relay-only input missing");
    Check(room.snapshots == 5 && !room.inputs && before > 0, "Send rate or path incorrect");

    // The guest closes its direct socket. Host must independently request recovery.
    route.update({{"routeVersion", 2}, {"route", "Relay"}});
    room.Send("guest", route);
    until([&] { return room.requests == 1; }, "Disconnect not observed");
    for (const auto& other : guest.GetWorldView().others) {
        Check(other.displayPosition == other.position, "Direct display history survived relay commit");
    }
    room.relayed = true;
    room.Send("host", route);
    room.Both(route);
    auto oldInput = Encode(PlayerInput{config.at("matchId").get<std::string>(), 5000, 10, {1, 0}, true});
    oldInput.update({{"senderId", "guest"}, {"hostGeneration", 1}, {"routeVersion", 1}});
    room.Send("host", oldInput);
    oldInput.update({{"hostGeneration", 99}, {"routeVersion", 2}});
    room.Send("host", oldInput);
    // A bad relayed frame must not terminate the shared room connection.
    oldInput.update({{"hostGeneration", 1}, {"sequence", "invalid"}});
    room.Send("host", oldInput);
    auto malformed = common;
    malformed.update({{"type", "world_snapshot"}, {"routeVersion", 2}, {"tick", "invalid"}});
    room.Send("guest", malformed);
    input.axes = {0, 1};
    hostUnfocused = true;
    for (int i = 0; i < 37; ++i) {
        now += 20ms;
        step();
    }
    // The lobby channel may beat the final game state to the guest.
    room.Send("guest", {{"type", "phase_update"}, {"phase", "waiting"}, {"room", "test"}});
    now += 20ms;
    step();
    until([&] { return room.result && b.panel.title == "RESULTS"; }, "Missing final result");
    for (const auto* app : {&a, &b}) {
        Check(app->panel.results && app->panel.results->rows.size() == room.result->standings.size() &&
            app->panel.hud.rivals.empty(), "Final player table missing or gameplay markers visible");
        const auto& rows = app->panel.results->rows;
        Check(std::count_if(rows.begin(), rows.end(), [](const auto& row) { return row.local; }) == 1,
            "Result missing local participant");
        for (std::size_t i = 0; i < rows.size(); ++i) {
            const auto& entry = room.result->standings[i];
            Check(rows[i].rank == entry.rank && rows[i].score == entry.score &&
                rows[i].winner == (entry.playerId == room.result->winnerId), "Host and guest results differ");
        }
    }
    hostUnfocused = false;
    Check(b.panel.hud.stats.empty() && b.panel.hud.rank.empty() && !b.panel.hud.showMinimap,
        "Gameplay HUD survived the result transition");
    if (mode == "color_paint") {
        const auto& standings = room.result->standings;
        const auto it = std::find_if(standings.begin(), standings.end(), [](const auto& entry) {
            return entry.playerId == "guest";
        });
        Check(it != standings.end() && !guest.Snapshot()->result && b.panel.detail ==
            "RANK " + std::to_string(it->rank) + "  SCORE " + std::to_string(it->score), "Result fallback missing");
    } else {
        Check(guest.Snapshot()->result && Encode(*room.result) == Encode(*guest.Snapshot()->result),
            "Snapshot and server result differ");
    }
    Check(room.inputs && room.requests == 1 && room.results == 1 && room.snapshots >= 20 && room.snapshots <= 22 &&
        guest.GetWorldView().player.lastSequence > before && guest.GetWorldView().player.lastJumpId == 1 &&
        guest.GetWorldView().others.size() == 2 && guest.GetWorldView().player.lastSequence < 5000,
        "Relay changed identity, sequence, jump, snapshot count or result");
    Check(room.web->IsEnded() && Encode(*room.web->GetResult()) == Encode(*room.result) &&
        room.WebPlayer().lastSequence > webBefore && room.WebPlayer().lastJumpId == 1,
        "Guest recovery affected the relay-only web participant");
    const auto lastReceipt = b.LastReceipt();
    Check(lastReceipt.count > firstReceipt.count && lastReceipt.route == Route::Relay &&
        lastReceipt.received >= firstReceipt.received && lastReceipt.queued >= 0ms,
        "Accepted snapshot timing did not follow relay recovery");
    room.web.reset();
    const auto stats = a.Stats();
    Check(stats.directSent && stats.serverSent && stats.received && !stats.discarded, "Missing network measurements");
    std::cout << mode << " ticks=" << room.result->tick << " states=" << room.snapshots
        << " directBytes=" << stats.directSent << " serverBytes=" << stats.serverSent
        << " receivedBytes=" << stats.received << " peakQueued=" << stats.peakQueued
        << " maxWaitUs=" << stats.longestWait.count() << '\n';
    a.panel.action = b.panel.action = "room";
    step();
    Check(!host.Snapshot() && !guest.Snapshot(), "Match not released");
    Check(!a.panel.results && !b.panel.results, "Previous results survived lobby return");
    Check(!b.LastReceipt().count, "Snapshot timing leaked across matches");
    Check(!a.CanPrepareWorld() && !b.CanPrepareWorld(), "Preparation leaked into the lobby");
    room.Both(assignment);
    for (int i = 0; i < 10; ++i) {
        step();
    }
    Check(!a.panel.loading && !b.panel.loading, "Replayed assignment");

    // A second round starts on relay. A delayed revocation from the first must be ignored.
    room.loaded.clear();
    room.endpoint.clear();
    assignment["config"]["matchId"] = assignment["matchId"] = "next";
    assignment["hostGeneration"] = 2;
    room.Both(assignment);
    until([&] { return !room.endpoint.empty(); }, "Next match failed");
    ticket.update({{"matchId", "next"}, {"hostGeneration", 2}, {"address", "0.0.0.0:5000"}});
    room.Send("guest", ticket);
    until([&] { return room.requests == 2; }, "Initial route refusal ignored");
    route.update({{"matchId", "next"}, {"hostGeneration", 2}});
    guestUnfocused = true;
    room.Both(route);
    route["playerId"] = "web";
    room.Send("host", route);
    until([&] { return room.loaded.count("host") && b.CanPrepareWorld(); }, "Relay did not unlock preparation");
    // A cached world must still wait for foreground, even beyond the initial connection timeout.
    for (int i = 0; i < 45; ++i) {
        now += 100ms;
        step();
    }
    Check(!room.loaded.count("guest") && a.panel.loading && b.panel.loading, "Hidden guest signalled ready on re-entry");
    guestUnfocused = false;
    until([&] { return room.loaded.size() == 2; }, "Next relay not ready");
    start.update({{"matchId", "next"}, {"hostGeneration", 2}});
    startWithEarlySnapshot();
    Check(b.LastReceipt().route == Route::Relay, "Wrong initial route on re-entry");
    if (mode == "survival") {
        room.DropHost();
        until([&] { return !host.Snapshot(); }, "Host continued after server loss");
        Check(a.panel.notice == "CONNECTION LOST" && room.results == 1, "Unauthorized result after disconnect");
        return;
    }
    if (mode == "eat_battle") {
        b.Background();
        until([&] { return room.background; }, "Missing in-game background notice");
        Check(!guest.Snapshot() && !b.panel.playing, "Background guest retained a world");
        auto leave = route;
        leave["type"] = "player_left";
        room.Send("host", leave);
        leave["playerId"] = "guest";
        room.Send("host", leave);
        room.Send("host", leave);
        until([&] { return host.GetWorldView().others.empty(); }, "Concurrent departures leaked players");
        Check(a.panel.hud.rivals.empty(), "Departed players left stale labels");
        return;
    }
    if (mode == "color_paint") {
        room.Send("guest", {{"type", "phase_update"}, {"room", "test"}, {"phase", "waiting"}});
        until([&] { return b.panel.title == "WAITING FOR RESULT"; }, "No result wait");
        now += 3100ms;
        b.Update(now, {}, true, {});
        Check(!guest.Snapshot() && b.panel.notice == "RESULT UNAVAILABLE", "Waiting for a lost result indefinitely");
        room.Send("guest", {{"type", "pong"}, {"clientTimeMs", 0}});
        now += 6100ms;
        b.Update(now, {}, true, {});
        Check(b.panel.notice == "SERVER TIMEOUT", "A stale pong extended server authority");
        return;
    }
    auto expired = Encode(PlayerInput{"next", 5000, 10, {1, 0}, true});
    expired.update({{"senderId", "guest"}, {"hostGeneration", 2}, {"routeVersion", 2}});
    const auto expected = a.Stats().received + expired.dump().size();
    room.Send("host", expired);
    const auto deadline = Clock::now() + 3s;
    while (a.Stats().received < expected && Clock::now() < deadline) {
        std::this_thread::sleep_for(2ms);
    }
    Check(a.Stats().received >= expected, "Expired input did not arrive");
    // Simulate a stalled consumer while the network worker remains active.
    std::this_thread::sleep_for(320ms);
    auto revoke = common;
    revoke["type"] = "host_revoked";
    room.Both(revoke);
    room.Both({{"type", "phase_update"}, {"room", "test"}, {"phase", "waiting"},
        {"matchId", common.at("matchId")}, {"hostGeneration", 1}});
    now += 100ms;
    until([&] { return guest.Snapshot() && guest.Snapshot()->tick >= 5; }, "Stale revocation stopped host");
    Check(guest.GetWorldView().player.lastSequence < 5000 && a.Stats().longestWait >= 300ms,
        "Queued movement or jump replayed after expiry");
    revoke.update({{"matchId", "next"}, {"hostGeneration", 2}});
    room.Both(revoke);
    until([&] { return !host.Snapshot() && !guest.Snapshot(); }, "Revocation ignored");
    now += 1200ms;
    step();
    Check(room.results == 1 && a.panel.notice == "HOST AUTHORITY LOST", "Revoked host published a result");
    b.Background();
    until([&] { return room.background; }, "Missing background notice");
    Check(b.panel.notice == "SESSION INTERRUPTED", "Guest automatically resumed");
    room.DropHost();
    until([&] { return a.panel.notice == "CONNECTION LOST"; }, "Server loss not reported");
    Check(room.results == 1 && !host.Snapshot(), "Server loss produced a second result");
}

}

int main(int argc, char** argv)
{
    try {
        Check((argc == 3 || argc == 5) && ix::initNetSystem(), "Expected content and fixtures");
        const ContentSource content{std::filesystem::u8path(argv[1])};
        const auto play = content.ReadJson("play.json");
        CheckHudData(play, StageAsset::ReadJson(std::filesystem::u8path(argv[2]) / "playback.json"));
        CheckRoomFlow();
        CheckRivalsAndResults();
        CheckUi(content, play);
        const auto config = StageAsset::ReadJson(std::filesystem::u8path(argv[2]) / "protocol.json").at("config");
        for (const std::string mode : {"classic", "survival", "color_paint", "eat_battle"}) {
            auto settings = config;
            settings.update({{"mode", mode}, {"rulesVersion", mode + "-1"}, {"matchId", mode + "-test"}});
            Round(content, play, settings, argc == 5 ? argv[3] : "", argc == 5 ? argv[4] : "");
        }
        ix::uninitNetSystem();
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
