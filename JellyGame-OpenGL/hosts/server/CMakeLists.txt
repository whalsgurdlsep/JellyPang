add_executable(JellyGameServer ServerMain.cpp)
target_link_libraries(JellyGameServer PRIVATE JellyGameServerCore)
# The server looks for its content next to the executable.
add_custom_command(TARGET JellyGameServer POST_BUILD
    COMMAND "${CMAKE_COMMAND}" -E copy_directory "${CMAKE_CURRENT_SOURCE_DIR}/content"
        "$<TARGET_FILE_DIR:JellyGameServer>/content"
    COMMAND "${CMAKE_COMMAND}" -E copy_if_different "${CMAKE_CURRENT_SOURCE_DIR}/RunServer.ps1"
        "$<TARGET_FILE_DIR:JellyGameServer>"
    VERBATIM)
if(MINGW)
    target_link_options(JellyGameServer PRIVATE -municode)
endif()
