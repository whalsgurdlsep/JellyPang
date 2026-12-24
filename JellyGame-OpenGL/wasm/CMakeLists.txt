cmake_minimum_required(VERSION 3.21)
project(JellyGameWasm LANGUAGES CXX)

if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "Configure the WASM build with emcmake cmake -S wasm -B <build>")
endif()

set(STAGE7_DEPENDENCIES "" CACHE PATH "Directory containing pinned GLM, JSON, Jolt and Recast sources")
set(sharedSource "${CMAKE_CURRENT_LIST_DIR}/../src")
set(tests "${CMAKE_CURRENT_LIST_DIR}/../tests")
set(fixtures "${tests}/fixtures/core")
option(JELLYGAME_WASM_MINIMAL "Build only the rule and protocol checks" OFF)

add_library(glm::glm-header-only INTERFACE IMPORTED)
set_target_properties(glm::glm-header-only PROPERTIES
    INTERFACE_INCLUDE_DIRECTORIES "${STAGE7_DEPENDENCIES}/glm-1.0.3")
configure_file("${STAGE7_DEPENDENCIES}/json.hpp" "${CMAKE_CURRENT_BINARY_DIR}/headers/nlohmann/json.hpp" COPYONLY)
add_library(nlohmann_json::nlohmann_json INTERFACE IMPORTED)
set_target_properties(nlohmann_json::nlohmann_json PROPERTIES
    INTERFACE_INCLUDE_DIRECTORIES "${CMAKE_CURRENT_BINARY_DIR}/headers")

# Configuration and asset errors must unwind to the API boundary.
add_compile_options(-fexceptions)
add_link_options(-fexceptions)
include("${sharedSource}/RuntimeTarget.cmake")

include(CTest)
if(BUILD_TESTING)
    add_executable(WasmRulesTest "${tests}/MatchRulesTest.cpp")
    target_link_libraries(WasmRulesTest PRIVATE JellyGameRuntime)
    add_test(NAME WasmRules COMMAND WasmRulesTest)

    add_executable(WasmProtocolTest "${tests}/CoreProtocolTest.cpp"
        "${sharedSource}/CoreProtocol.cpp" "${sharedSource}/ModeRules.cpp")
    target_link_libraries(WasmProtocolTest PRIVATE JellyGameRuntime)
    foreach(file IN ITEMS protocol.json playback.json)
        target_link_options(WasmProtocolTest PRIVATE "SHELL:--embed-file \"${fixtures}/${file}@/fixtures/${file}\"")
        set_property(TARGET WasmProtocolTest APPEND PROPERTY LINK_DEPENDS "${fixtures}/${file}")
    endforeach()
    add_test(NAME WasmProtocol COMMAND WasmProtocolTest /fixtures)
endif()
if(JELLYGAME_WASM_MINIMAL)
    return()
endif()

set(CMAKE_POLICY_VERSION_MINIMUM 3.10)
set(CMAKE_POLICY_DEFAULT_CMP0077 NEW)
set(RECASTNAVIGATION_DEMO OFF)
set(RECASTNAVIGATION_TESTS OFF)
set(RECASTNAVIGATION_EXAMPLES OFF)
add_subdirectory("${STAGE7_DEPENDENCIES}/recastnavigation-1.6.0" recast EXCLUDE_FROM_ALL)
include("${sharedSource}/JoltTarget.cmake")
include("${sharedSource}/WorldTarget.cmake")
include("${sharedSource}/CoreTarget.cmake")

add_executable(JellyGameWasm WasmBindings.cpp SingleGame.cpp)
configure_file(JellyCore.mjs JellyCore.mjs COPYONLY)
target_link_libraries(JellyGameWasm PRIVATE JellyGameCore)
set_target_properties(JellyGameWasm PROPERTIES SUFFIX ".mjs")
target_link_options(JellyGameWasm PRIVATE
    --no-entry
    -sMODULARIZE=1
    -sEXPORT_ES6=1
    -sEXPORT_NAME=createJellyModule
    -sENVIRONMENT=web,worker,node
    -sEXPORTED_RUNTIME_METHODS=HEAPU8
    -sFILESYSTEM=0
    -sSTACK_SIZE=1048576
    -sINITIAL_MEMORY=134217728
    -sALLOW_MEMORY_GROWTH=1
    -sMAXIMUM_MEMORY=536870912)

if(BUILD_TESTING)
    configure_file("${tests}/wasm/Bindings.mjs" Bindings.mjs COPYONLY)
    add_test(NAME WasmBindings COMMAND ${CMAKE_CROSSCOMPILING_EMULATOR}
        "${CMAKE_CURRENT_BINARY_DIR}/Bindings.mjs")
endif()

set(JELLYGAME_STAGE9_CONTENT "" CACHE PATH "Directory with the exported play.json and collision meshes")
set(JELLYGAME_FIREFOX "" CACHE FILEPATH "Optional Firefox executable for the browser test")
if(BUILD_TESTING AND JELLYGAME_STAGE9_CONTENT)
    set(trial "${CMAKE_CURRENT_BINARY_DIR}/trial")
    configure_file(WorldDelta.mjs "${trial}/WorldDelta.mjs" COPYONLY)
    configure_file(WorldCompression.mjs "${trial}/WorldCompression.mjs" COPYONLY)
    foreach(file IN ITEMS SingleClient.mjs SingleWorker.mjs)
        configure_file("${file}" "${trial}/${file}" COPYONLY)
    endforeach()
    foreach(file IN ITEMS SingleReplay.mjs Single.html Lifecycle.mjs BrowserWorker.mjs index.html BrowserTest.py RunNode.mjs
                          WorldDeltaTest.mjs WorldCompressionTest.mjs Client.mjs HostWorker.mjs Relay.cjs)
        configure_file("${tests}/wasm/${file}" "${trial}/${file}" COPYONLY)
    endforeach()
    foreach(file IN ITEMS single.json protocol.json headless-replay.json content-manifest.txt)
        configure_file("${fixtures}/${file}" "${trial}/${file}" COPYONLY)
    endforeach()
    file(STRINGS "${fixtures}/content-manifest.txt" assets)
    foreach(file IN LISTS assets)
        configure_file("${JELLYGAME_STAGE9_CONTENT}/${file}" "${trial}/content/${file}" COPYONLY)
    endforeach()
    # Run the native offline scenarios in a test-only module. The shipped worker
    # never receives placement or forced-level controls.
    add_executable(WasmOfflineReplay "${sharedSource}/WorldReplayMain.cpp" "${sharedSource}/WorldReplay.cpp")
    target_link_libraries(WasmOfflineReplay PRIVATE JellyGameCore)
    target_link_options(WasmOfflineReplay PRIVATE -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576
        "SHELL:--embed-file \"${trial}/content@/content\"")
    foreach(file IN LISTS assets)
        set_property(TARGET WasmOfflineReplay APPEND PROPERTY LINK_DEPENDS "${trial}/content/${file}")
    endforeach()
    add_test(NAME WasmOfflineReplay COMMAND WasmOfflineReplay /content)
    add_custom_target(WasmTrial ALL
        COMMAND "${CMAKE_COMMAND}" -E copy_if_different
            "$<TARGET_FILE:JellyGameWasm>" "${CMAKE_CURRENT_BINARY_DIR}/JellyGameWasm.wasm"
            "${CMAKE_CURRENT_BINARY_DIR}/JellyCore.mjs" "${trial}"
        DEPENDS JellyGameWasm VERBATIM)
    add_test(NAME WasmSingleReplay COMMAND ${CMAKE_CROSSCOMPILING_EMULATOR} "${trial}/SingleReplay.mjs")
    set_tests_properties(WasmSingleReplay PROPERTIES TIMEOUT 180)
    add_test(NAME WasmLifecycle COMMAND ${CMAKE_CROSSCOMPILING_EMULATOR} "${trial}/RunNode.mjs")
    add_test(NAME WasmWorldDelta COMMAND ${CMAKE_CROSSCOMPILING_EMULATOR} "${trial}/WorldDeltaTest.mjs")
    add_test(NAME WasmWorldCompression COMMAND ${CMAKE_CROSSCOMPILING_EMULATOR} "${trial}/WorldCompressionTest.mjs")
    set_tests_properties(WasmLifecycle WasmWorldDelta WasmWorldCompression PROPERTIES TIMEOUT 180)
    if(JELLYGAME_FIREFOX)
        find_program(JELLYGAME_PYTHON NAMES python3 python REQUIRED NO_CMAKE_FIND_ROOT_PATH)
        add_test(NAME WasmBrowser COMMAND "${JELLYGAME_PYTHON}" -B BrowserTest.py "${JELLYGAME_FIREFOX}")
        add_test(NAME WasmSingleBrowser COMMAND "${JELLYGAME_PYTHON}" -B BrowserTest.py "${JELLYGAME_FIREFOX}" --single)
        set_tests_properties(WasmBrowser WasmSingleBrowser PROPERTIES WORKING_DIRECTORY "${trial}" TIMEOUT 180 RUN_SERIAL TRUE)
    endif()
endif()
