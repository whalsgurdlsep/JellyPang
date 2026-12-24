add_library(HeadlessMatch STATIC HeadlessMatch.cpp)
target_link_libraries(HeadlessMatch PUBLIC JellyGameCore)
target_include_directories(HeadlessMatch PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")

add_executable(JellyGameHeadless HeadlessMain.cpp LiveMatch.cpp ControlPipe.cpp)
target_link_libraries(JellyGameHeadless PRIVATE HeadlessMatch)
if(MINGW)
    target_link_options(JellyGameHeadless PRIVATE -municode)
endif()
