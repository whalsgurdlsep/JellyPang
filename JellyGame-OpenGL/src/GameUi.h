#pragma once

#include "PlatformFrame.h"
#include "ScreenFlow.h"
#include "OnlinePanel.h"
#include "ContentSource.h"
#include "UiDrawData.h"
#include "MatchRules.h"
#include "UserFiles.h"

namespace StageFive {
class Audio;

class Ui {
public:
    Ui(const StageAsset::Json& manifest, Audio& audio, StageTwo::EventSink report, UserFiles userFiles,
        bool touch = false);
    ~Ui();
    Command Update(const ScreenInput& input, double seconds, bool blockGameActions);
    void ResetInput();
    void SyncOnline(OnlinePanel& panel, const StageAsset::Json& scene);
    void ShowResult(int stars);
    void HandleEvent(std::string_view event);
    Screen GetScreen() const;
    bool HasWorld() const;
    bool PlaysGame() const { return GetScreen() == Screen::Game; }
    bool ShowsMinimap() const;
    bool AcceptsGameInput() const;
    bool HitsHudButton(glm::vec2 point) const;
    void SetCaptureView(std::string_view view);
    std::vector<std::string> PreloadFiles() const;
    std::vector<StageTen::Sprite> Draw(const StageTwo::Status& status, bool goalReached,
        const glm::mat4& viewProjection, const glm::vec3& player, glm::vec2 canvasScale,
        const std::vector<StageTen::Sprite>& gameOverlay = {},
        glm::vec4 safeBounds = {0, 0, 1, 1}) const;

private:
    class State;
    std::unique_ptr<State> state;
};
}
