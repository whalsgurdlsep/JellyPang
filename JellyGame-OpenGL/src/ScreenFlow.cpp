#include "ScreenFlow.h"

namespace StageFive {
void Flow::Set(Screen next)
{
    screen = next;
    elapsed = 0;
}

Command Flow::Update(double seconds, bool any, bool back, bool menu, std::string_view button)
{
    elapsed += seconds;
    switch (screen) {
    case Screen::Title:
        if (any) {
            Set(Screen::FirstLoading);
        }
        break;
    case Screen::FirstLoading:
        if (elapsed >= firstLoadingSeconds) {
            Set(Screen::Menu);
        }
        break;
    case Screen::Menu:
        if (button == "online") {
            Set(Screen::Online);
        } else if (button == "StartBtn") {
            page = 0;
            Set(Screen::Prologue);
        } else if (button == "HelpBtn") {
            Set(Screen::TitleHelp);
        } else if (button == "OptionBtn") {
            Set(Screen::TitleAudio);
        } else if (button == "ExitBtn" || back) {
            Set(Screen::TitleExit);
        }
        break;
    case Screen::Online:
        break;
    case Screen::TitleHelp:
    case Screen::TitleAudio:
    case Screen::TitleExit:
        if (button == "exit") {
            return Command::Exit;
        }
        if (back || button == "close") {
            Set(Screen::Menu);
        }
        break;
    case Screen::Prologue:
        if (elapsed >= slides.at(page) && any) {
            if (page + 1 < static_cast<int>(slides.size())) {
                ++page;
                elapsed = 0;
            } else {
                Set(Screen::GameLoading);
            }
        }
        break;
    case Screen::GameLoading:
        if (elapsed >= gameLoadingSeconds) {
            Set(Screen::Game);
            return Command::Restart;
        }
        break;
    case Screen::Game:
        if (back || button == "settings") {
            Set(Screen::Settings);
        } else if (button == "help") {
            Set(Screen::Help);
        } else if (menu) {
            menuParent = screen;
            Set(Screen::GameMenu);
        }
        break;
    case Screen::Settings:
        if (back || button == "close" || button == "continue") {
            Set(Screen::Game);
        } else if (button == "audio") {
            Set(Screen::GameAudio);
        } else if (button == "retry") {
            Set(Screen::GameLoading);
        } else if (button == "exit") {
            return Command::Exit;
        } else if (menu) {
            menuParent = screen;
            Set(Screen::GameMenu);
        }
        break;
    case Screen::GameAudio:
        if (back || button == "close") {
            Set(Screen::Settings);
        }
        break;
    case Screen::Help:
        if (back || button == "close") {
            Set(Screen::Game);
        }
        break;
    case Screen::Result:
        if (button == "retry" && elapsed >= resultSeconds) {
            Set(Screen::GameLoading);
        } else if (button == "exit" && elapsed >= resultSeconds) {
            return Command::Exit;
        } else if (menu) {
            menuParent = screen;
            Set(Screen::GameMenu);
        }
        break;
    case Screen::GameMenu:
        if (button == "title") {
            Set(Screen::Title);
            return Command::Title;
        }
        if (button == "exit") {
            return Command::Exit;
        }
        if (back || menu || button == "close") {
            Set(menuParent);
        }
        break;
    }
    return Command::None;
}
}
