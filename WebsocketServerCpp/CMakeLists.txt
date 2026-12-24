cmake_minimum_required(VERSION 3.20)
project(JellyPangRelayServer LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Boost.Asio + Boost.Beast (header-only libraries from Boost 1.87.0 CMake release)
set(BOOST_INCLUDE_LIBRARIES asio beast)
set(BOOST_ENABLE_CMAKE ON)
add_subdirectory(third_party/boost-1.87.0 EXCLUDE_FROM_ALL)

add_executable(WebsocketServerCpp
    src/main.cpp
    src/QaEventLogService.cpp
    src/RelayServerService.cpp
    src/HttpWsServer.cpp
)

target_include_directories(WebsocketServerCpp PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party
)

target_link_libraries(WebsocketServerCpp PRIVATE
    Boost::asio
    Boost::beast
)

target_compile_definitions(WebsocketServerCpp PRIVATE
    BOOST_BEAST_USE_STD_STRING_VIEW
    BOOST_ASIO_NO_DEPRECATED
    BOOST_ALL_NO_LIB
    WIN32_LEAN_AND_MEAN
    NOMINMAX
    _WIN32_WINNT=0x0A00
)

if(MSVC)
    target_compile_options(WebsocketServerCpp PRIVATE /utf-8 /bigobj /W3 /EHsc)
    target_link_libraries(WebsocketServerCpp PRIVATE ws2_32 mswsock)
endif()
