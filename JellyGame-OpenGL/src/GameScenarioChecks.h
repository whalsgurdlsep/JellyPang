#pragma once

#include "ContentSource.h"
#include "MatchRules.h"

namespace StageTwo {
void VerifyPlay(const std::filesystem::path& root, const StageAsset::Json& scene, EventSink report = {});
void VerifyGrownScale(const std::filesystem::path& root, const StageAsset::Json& scene, EventSink report = {});
}
