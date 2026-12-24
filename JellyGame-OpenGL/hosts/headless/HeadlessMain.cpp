#include "HeadlessMatch.h"

#include <csignal>
#include <iostream>

#ifdef _WIN32
int wmain(int argc, wchar_t** argv)
#else
int main(int argc, char** argv)
#endif
{
    using namespace JellyCore::Headless;
#ifndef _WIN32
    std::signal(SIGPIPE, SIG_IGN);
#endif
    try {
        if (argc >= 3) {
            const std::filesystem::path mode(argv[1]);
            const StageAsset::ContentSource content{std::filesystem::path(argv[2])};
            if (mode == "--replay" && argc == 4) {
                StageAsset::Json recording;
                try {
                    recording = StageAsset::ReadJson(std::filesystem::path(argv[3]));
                } catch (const std::runtime_error& error) {
                    throw Failure(ExitCode::InvalidRequest, error.what());
                }
                Replay(content, recording, [](const auto& message) {
                    if (!(std::cout << message.dump() << '\n')) {
                        throw Failure(ExitCode::ChannelClosed, "Replay output unavailable");
                    }
                });
                if (!std::cout.flush()) {
                    throw Failure(ExitCode::ChannelClosed, "Cannot flush replay output");
                }
                return 0;
            }
            if (mode == "--live" && argc == 3) {
                RunLive(content);
                return 0;
            }
        }
        std::cerr << "Usage: JellyGameHeadless --replay <content> <recording.json> | --live <content>\n";
        return static_cast<int>(ExitCode::Usage);
    } catch (const Failure& error) {
        std::cerr << "JellyGameHeadless: " << error.what() << '\n';
        return static_cast<int>(error.code);
    } catch (const StageAsset::Json::exception& error) {
        std::cerr << "Invalid JSON: " << error.what() << '\n';
        return static_cast<int>(ExitCode::InvalidRequest);
    } catch (const std::invalid_argument& error) {
        std::cerr << "Invalid request: " << error.what() << '\n';
        return static_cast<int>(ExitCode::InvalidRequest);
    } catch (const std::exception& error) {
        std::cerr << "JellyGameHeadless: " << error.what() << '\n';
        return static_cast<int>(ExitCode::RuntimeError);
    }
}
