#pragma once

#include <array>
#include <string_view>

namespace StageFive {
enum class Screen {
    Title, FirstLoading, Menu, TitleHelp, TitleAudio, TitleExit, Prologue, GameLoading,
    Game, Settings, GameAudio, Help, Result, GameMenu, Online
};
enum class Command { None, Restart, Exit, Title };

struct Flow {
    Screen screen = Screen::Title;
    Screen menuParent = Screen::Game;
    double elapsed = 0;
    int page = 0, stars = 0;
    float firstLoadingSeconds = 3.2f, gameLoadingSeconds = 0.15f, resultSeconds = 1.0f;
    std::array<float, 3> slides{};

    void Set(Screen next);
    Command Update(double seconds, bool any, bool back, bool menu, std::string_view button);
};

}
