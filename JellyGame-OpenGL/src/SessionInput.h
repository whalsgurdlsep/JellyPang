
#pragma once

#include "CoreProtocol.h"

#include <string>

namespace JellyCore {

class SessionInput {
public:
    explicit SessionInput(std::string matchId);

    void Sample(glm::vec2 axes, bool jumpHeld);

    void QueueJump();

    // Numbers the next input after those the match has already seen from this player.
    void ContinueAfter(Counter sequence, Counter jumpId);

    PlayerInput Build();

private:
    std::string matchId;

    Counter sequence = 0;
    Counter jumpId = 0;

    glm::vec2 axes{};

    bool previousJumpHeld = false;
    bool pendingJump = false;
};
}
