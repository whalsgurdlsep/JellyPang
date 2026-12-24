#pragma once

#include "GameSimulation.h"

namespace StageThree {
void VerifyMap(const std::filesystem::path& root, const StageAsset::Json& source, StageTwo::EventSink report);
}
