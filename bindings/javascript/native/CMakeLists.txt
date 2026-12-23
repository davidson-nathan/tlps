cmake_minimum_required(VERSION 3.24)
project(tlps_napi LANGUAGES C CXX)

set(CMAKE_C_STANDARD 17)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

if(NOT DEFINED NODE_INCLUDE_DIR OR NODE_INCLUDE_DIR STREQUAL "")
    message(FATAL_ERROR "NODE_INCLUDE_DIR must point to the Node.js headers")
endif()
if(NOT EXISTS "${NODE_INCLUDE_DIR}/node_api.h")
    message(FATAL_ERROR "Node.js header not found: ${NODE_INCLUDE_DIR}/node_api.h")
endif()
if(WIN32)
    if(NOT DEFINED NODE_IMPORT_LIBRARY OR NODE_IMPORT_LIBRARY STREQUAL "")
        message(FATAL_ERROR "NODE_IMPORT_LIBRARY must point to node.lib on Windows")
    endif()
    if(NOT EXISTS "${NODE_IMPORT_LIBRARY}")
        message(FATAL_ERROR "Node.js import library not found: ${NODE_IMPORT_LIBRARY}")
    endif()
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")
endif()
if(NOT DEFINED TLPS_PREBUILD_DIR OR TLPS_PREBUILD_DIR STREQUAL "")
    message(FATAL_ERROR "TLPS_PREBUILD_DIR must name the prebuild staging directory")
endif()

if(APPLE)
    set(CMAKE_INSTALL_NAME_DIR "@rpath")
    set(CMAKE_BUILD_WITH_INSTALL_NAME_DIR ON)
    set(TLPS_BUNDLE_RPATH "@loader_path")
else()
    set(TLPS_BUNDLE_RPATH "$ORIGIN")
endif()

set(TLPS_BUILD_SHARED ON CACHE BOOL "Build the C implementation as a shared library" FORCE)
add_subdirectory("${CMAKE_CURRENT_SOURCE_DIR}/../../../c" "${CMAKE_CURRENT_BINARY_DIR}/tlps-c" EXCLUDE_FROM_ALL)

add_library(tlps_napi MODULE addon.c document.c value.c schema.c diagnostic.c)
target_include_directories(tlps_napi PRIVATE
    "${NODE_INCLUDE_DIR}"
    "${CMAKE_CURRENT_SOURCE_DIR}/../../../c/include")
target_compile_definitions(tlps_napi PRIVATE NODE_GYP_MODULE_NAME=tlps_napi)
if(MSVC)
    target_compile_options(tlps_napi PRIVATE /W4 /WX)
else()
    target_compile_options(tlps_napi PRIVATE -Wall -Wextra -Wpedantic -Werror)
endif()

if(WIN32)
    target_link_libraries(tlps_napi PRIVATE tlps_c "${NODE_IMPORT_LIBRARY}")
    set(TLPS_PACKAGED_LIBRARY "$<TARGET_FILE:tlps_c>")
    set(TLPS_PACKAGED_LIBRARY_NAME "tlps_c.dll")
elseif(APPLE)
    target_link_libraries(tlps_napi PRIVATE tlps_c)
    target_link_options(tlps_napi PRIVATE "-undefined" "dynamic_lookup")
    set(TLPS_PACKAGED_LIBRARY "$<TARGET_FILE:tlps_c>")
    set(TLPS_PACKAGED_LIBRARY_NAME "libtlps_c.1.dylib")
else()
    target_link_libraries(tlps_napi PRIVATE tlps_c)
    set(TLPS_PACKAGED_LIBRARY "$<TARGET_FILE:tlps_c>")
    set(TLPS_PACKAGED_LIBRARY_NAME "libtlps_c.so.1")
endif()

set_target_properties(tlps_napi PROPERTIES
    PREFIX ""
    SUFFIX ".node"
    C_VISIBILITY_PRESET hidden
    BUILD_WITH_INSTALL_RPATH ON
    INSTALL_RPATH "${TLPS_BUNDLE_RPATH}")
set_target_properties(tlps_c PROPERTIES
    BUILD_WITH_INSTALL_RPATH ON
    INSTALL_RPATH "${TLPS_BUNDLE_RPATH}")

add_custom_target(tlps_stage_prebuild ALL
    COMMAND "${CMAKE_COMMAND}" -E make_directory "${TLPS_PREBUILD_DIR}"
    COMMAND "${CMAKE_COMMAND}" -E copy "$<TARGET_FILE:tlps_napi>" "${TLPS_PREBUILD_DIR}/tlps_napi.node"
    COMMAND "${CMAKE_COMMAND}" -E copy "${TLPS_PACKAGED_LIBRARY}" "${TLPS_PREBUILD_DIR}/${TLPS_PACKAGED_LIBRARY_NAME}"
    DEPENDS tlps_napi tlps_c
    VERBATIM)
