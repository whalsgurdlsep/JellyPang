#include "UserFiles.h"

#include "RoomFlow.h"

#include <atomic>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <limits>
#include <locale>
#include <string>
#include <utility>

namespace {
constexpr Volumes defaultVolumes{0.5f, 0.5f};

bool ValidNickname(const std::string& nickname)
{
    return !nickname.empty() && nickname.size() <= JellyCore::RoomFlow::nicknameLimit &&
        nickname.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") == std::string::npos;
}

bool Valid(float value)
{
    return std::isfinite(value) && value >= 0 && value <= 1;
}
}

UserFiles::UserFiles(std::filesystem::path directory) : directory(std::move(directory)) {}

std::string UserFiles::ReadNickname() const
{
    if (directory.empty()) {
        return {};
    }
    std::ifstream input(directory / "nickname.v1");
    std::string name;
    std::getline(input, name);
    return ValidNickname(name) ? name : std::string{};
}

bool UserFiles::WriteNickname(const std::string& nickname) const
{
    if (directory.empty() || !ValidNickname(nickname)) {
        return false;
    }
    std::error_code error;
    std::filesystem::create_directories(directory, error);
    if (error) {
        return false;
    }
    std::ofstream output(directory / "nickname.v1", std::ios::trunc);
    output << nickname;
    output.close();
    return output.good();
}

Volumes UserFiles::ReadVolumes() const
{
    if (directory.empty()) {
        return defaultVolumes;
    }
    std::ifstream input(directory / "volume.v1");
    input.imbue(std::locale::classic());
    Volumes volumes{};
    return (input >> volumes[0] >> volumes[1]) && Valid(volumes[0]) && Valid(volumes[1]) ? volumes : defaultVolumes;
}

bool UserFiles::WriteVolumes(const Volumes& volumes) const
{
    if (directory.empty() || !Valid(volumes[0]) || !Valid(volumes[1])) {
        return false;
    }
    std::error_code error;
    std::filesystem::create_directories(directory, error);
    if (error) {
        return false;
    }
    static std::atomic_uint sequence{0};
    const auto timestamp = std::chrono::steady_clock::now().time_since_epoch().count();
    const auto temporary = directory / ("volume.tmp-" + std::to_string(timestamp) + "-" + std::to_string(sequence++));
    std::ofstream output(temporary, std::ios::trunc);
    output.imbue(std::locale::classic());
    output << std::setprecision(std::numeric_limits<float>::max_digits10) << volumes[0] << ' ' << volumes[1] << '\n';
    output.close();
    if (output) {
        std::filesystem::rename(temporary, directory / "volume.v1", error);
        if (!error) {
            return true;
        }
    }
    std::filesystem::remove(temporary, error);
    return false;
}

std::filesystem::path UserFiles::RuntimeLog() const
{
    if (directory.empty()) {
        return {};
    }
    std::error_code error;
    std::filesystem::create_directories(directory, error);
    return error ? std::filesystem::path{} : directory / "last-run.csv";
}
