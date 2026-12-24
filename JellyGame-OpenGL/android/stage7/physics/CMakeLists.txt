cmake_minimum_required(VERSION 3.21)
project(JellyGameStage7Physics LANGUAGES CXX)

if(MSVC)
    add_compile_options(/utf-8)
endif()

include(JoltProbe.cmake)
add_executable(Stage7PhysicsCheck Main.cpp)
target_link_libraries(Stage7PhysicsCheck PRIVATE Stage7Physics)

