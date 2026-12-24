#pragma once

#include "GameUi.h"

class TouchGameUi {
public:
    TouchGameUi(const StageAsset::Json& presentation, const StageAsset::Json& play,
        StageFive::Audio& audio, const UserFiles& userFiles, StageTwo::EventSink report = {});
    StageFive::Command Update(const ScreenInput& input, double seconds, bool blockGameActions);
    void ResetInput() { ui.ResetInput(); }
    void SyncOnline(StageFive::OnlinePanel& panel, const StageAsset::Json& scene) { ui.SyncOnline(panel, scene); }
    void ShowResult(int stars) { ui.ShowResult(stars); }
    void HandleEvent(std::string_view event, std::size_t) { ui.HandleEvent(event); }
    StageFive::Screen GetScreen() const { return ui.GetScreen(); }
    bool HasWorld() const { return ui.HasWorld(); }
    bool PlaysGame() const { return ui.PlaysGame(); }
    bool AcceptsGameInput() const { return ui.AcceptsGameInput(); }
    bool HitsHudButton(glm::vec2 point) const { return ui.HitsHudButton(point); }
    bool ShowsMinimap() const { return ui.ShowsMinimap(); }
    std::vector<StageTen::Sprite> Draw(const StageTwo::Status& status, glm::vec2 axes, bool jumpDown,
        bool goalReached, const glm::mat4& viewProjection, const glm::vec3& player, glm::vec4 safeBounds) const;

private:
    StageFive::Ui ui;
};
