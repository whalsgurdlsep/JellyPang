#pragma once

#include <glm/vec2.hpp>
#include <glm/vec4.hpp>

#include <string>

namespace StageTen {
enum class Primitive { Rectangle, Circle, Ring, Arrow, Glyph };
enum class BackgroundFill { None, Cover, Extend };
enum class HudAnchor { None, TopLeft, Top, TopRight, BottomLeft, BottomRight, Projected };

struct Sprite {
    std::string file;
    glm::vec2 origin{}, size{1, 1};
    glm::vec4 tint{1};
    Primitive primitive = Primitive::Rectangle;
    BackgroundFill backgroundFill = BackgroundFill::None;
    HudAnchor hudAnchor = HudAnchor::None;
    glm::vec4 uvRect{0, 0, 1, 1};
    glm::vec2 arrowDirection{0, 1};
};

inline constexpr glm::vec2 moveRadius{0.069f, 0.1226667f}, jumpRadius{0.060f, 0.1066667f};
inline constexpr glm::vec2 moveCenter{0.16f, 0.25f};
inline constexpr glm::vec2 jumpCenter{1 - moveCenter.x, moveCenter.y};
}
