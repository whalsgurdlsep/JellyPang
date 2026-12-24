add_library(JellyGameRuntime STATIC
    "${CMAKE_CURRENT_LIST_DIR}/ContentSource.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/RuntimeSession.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/PlayerMotor.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/JellyAbsorption.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/MatchRules.cpp")
target_compile_features(JellyGameRuntime PUBLIC cxx_std_17)
target_include_directories(JellyGameRuntime PUBLIC "${CMAKE_CURRENT_LIST_DIR}")
target_link_libraries(JellyGameRuntime PUBLIC glm::glm-header-only nlohmann_json::nlohmann_json)
set_target_properties(JellyGameRuntime PROPERTIES POSITION_INDEPENDENT_CODE ON)
