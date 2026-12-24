add_library(JellyGamePresentation STATIC
    "${CMAKE_CURRENT_LIST_DIR}/ClothSimulation.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/GameUi.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/GameAudio.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/ScreenFlow.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/PlayerVisualMotion.cpp")
target_include_directories(JellyGamePresentation PRIVATE "${MINIAUDIO_INCLUDE_DIR}")
target_link_libraries(JellyGamePresentation PUBLIC JellyGameRuntime)
set_target_properties(JellyGamePresentation PROPERTIES POSITION_INDEPENDENT_CODE ON)
