add_library(JellyGameCore STATIC
    "${CMAKE_CURRENT_LIST_DIR}/GameCore.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/HostReplay.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/ModeRules.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/CoreProtocol.cpp")
if(TARGET Jolt::Jolt)
    target_sources(JellyGameCore PRIVATE
        "${CMAKE_CURRENT_LIST_DIR}/MultiplayerWorld.cpp"
        "${CMAKE_CURRENT_LIST_DIR}/ColorPaintArena.cpp")
endif()
target_link_libraries(JellyGameCore PUBLIC JellyGameWorld)
target_compile_features(JellyGameCore PUBLIC cxx_std_17)
set_target_properties(JellyGameCore PROPERTIES POSITION_INDEPENDENT_CODE ON)
