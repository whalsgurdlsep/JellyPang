add_library(JellyGameWorld STATIC
    "${CMAKE_CURRENT_LIST_DIR}/GameSimulation.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/WorldDefinition.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/MapEnvironmentRules.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/NavMesh.cpp"
    "${CMAKE_CURRENT_LIST_DIR}/JellyAgent.cpp")
target_link_libraries(JellyGameWorld PUBLIC JellyGameRuntime PRIVATE
    RecastNavigation::Recast RecastNavigation::Detour)
if(TARGET Jolt::Jolt)
    target_sources(JellyGameWorld PRIVATE "${CMAKE_CURRENT_LIST_DIR}/JoltWorld.cpp")
    target_link_libraries(JellyGameWorld PRIVATE Jolt::Jolt)
    target_compile_definitions(JellyGameWorld PRIVATE JELLYGAME_PORTABLE_MAP_RANDOM PUBLIC JELLYGAME_MULTIPLAYER=1)
else()
    target_sources(JellyGameWorld PRIVATE "${CMAKE_CURRENT_LIST_DIR}/PhysXWorld.cpp")
    target_link_libraries(JellyGameWorld PRIVATE unofficial::omniverse-physx-sdk::sdk)
endif()
set_target_properties(JellyGameWorld PROPERTIES POSITION_INDEPENDENT_CODE ON)
