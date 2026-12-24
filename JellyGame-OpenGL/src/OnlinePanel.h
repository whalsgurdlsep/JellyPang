#pragma once

#include "RoomFlow.h"

#include <glm/vec3.hpp>

#include <cstddef>
#include <optional>
#include <string>
#include <vector>

namespace StageFive {
struct OnlineHud {
    struct Rival {
        enum class Hint { None, Danger, Prey };
        std::string name;
        glm::vec3 position{};
        float headHeight = 0, distance = 0;
        int level = 0;
        Hint hint = Hint::None;
        bool shield = false;
    };
    bool showClassicGoal = false, showMinimap = false;
    float localHeadHeight = 0;
    std::string heading, objective, stats, rank;
    std::vector<Rival> rivals;
};

struct OnlineResults {
    struct Row {
        std::string name, performance;
        int rank = 0, score = 0;
        bool local = false, winner = false;
    };
    static constexpr std::size_t pageSize = 4;
    std::size_t first = 0;
    std::string headline, metric;
    std::vector<Row> rows;
};

// UI writes one released button. The game thread owns the displayed state.
struct OnlinePanel {
    struct Button {
        std::string action, label;
        bool selected = false;
    };
    struct Roulette {
        std::vector<JellyCore::RoomFlow::Ticket> tickets;
        float center = 0;
        int landing = 0;
        bool landed = false;
    };
    std::optional<Roulette> roulette;
    std::vector<std::pair<std::string, bool>> roster;
    std::string countdown;
    bool voting = false, editingName = false;
    float progress = 0;
    bool active = false, playing = false, loading = false;
    OnlineHud hud;
    std::optional<OnlineResults> results;
    std::string action, title, detail, notice;
    std::vector<Button> buttons;
};
}
