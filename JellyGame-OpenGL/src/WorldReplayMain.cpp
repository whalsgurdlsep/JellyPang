#include "WorldReplay.h"

#include <exception>
#include <iostream>

#ifdef _WIN32
int wmain(int argc, wchar_t** argv)
#else
int main(int argc, char** argv)
#endif
{
    if (argc != 2) {
        std::cerr << "Usage: StageNineReplay <content folder containing play.json>\n";
        return 2;
    }
    try {
        const StageAsset::ContentSource content{std::filesystem::path(argv[1])};
        StageNine::RunReplay(content, content.ReadJson("play.json"), std::cout);
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "Stage 9 replay: " << error.what() << '\n';
        return 1;
    }
}
