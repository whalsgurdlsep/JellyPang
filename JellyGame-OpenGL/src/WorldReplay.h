#pragma once

#include "ContentSource.h"

namespace StageNine {
void RunReplay(const StageAsset::ContentSource& content, const StageAsset::Json& scene, std::ostream& trace);
}
