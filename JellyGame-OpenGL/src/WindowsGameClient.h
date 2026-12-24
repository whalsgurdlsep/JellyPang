#pragma once

#include <filesystem>
#include <string_view>

int RunPlayScene(const std::filesystem::path& root, const std::filesystem::path& trace,
    const std::filesystem::path& capture, bool scaleCheckpoint, bool verify, int stage, std::wstring_view view,
    const std::filesystem::path& snapshots = {}, bool hostReplay = false);
