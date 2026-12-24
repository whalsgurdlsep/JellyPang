#pragma once

#include <array>
#include <filesystem>
#include <string>

using Volumes = std::array<float, 2>;

class UserFiles {
public:
    explicit UserFiles(std::filesystem::path directory = {});
    std::string ReadNickname() const;
    bool WriteNickname(const std::string& nickname) const;
    Volumes ReadVolumes() const;
    bool WriteVolumes(const Volumes& volumes) const;
    std::filesystem::path RuntimeLog() const;

private:
    std::filesystem::path directory;
};
