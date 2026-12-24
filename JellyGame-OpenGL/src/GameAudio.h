#pragma once

#include "ContentSource.h"

#include <memory>
#include <string_view>

namespace StageFive {
class Audio {
public:
    Audio(const std::filesystem::path& root, const StageAsset::Json& clips, bool silent);
    Audio(const StageAsset::ContentSource& content, const StageAsset::Json& clips, bool silent, bool muteOutput = false);
    ~Audio();
    void RestartMusic();
    void Play(std::string_view name);
    void SetFootsteps(bool moving, bool milk);
    void SetVolume(bool music, float slider);
    void SetSuspended(bool suspended);
    static void Verify(const std::filesystem::path& root, const StageAsset::Json& clips);
    static void Verify(const StageAsset::ContentSource& content, const StageAsset::Json& clips);

private:
    struct State;
    std::unique_ptr<State> state;
};
}
