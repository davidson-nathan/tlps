cmake_minimum_required(VERSION 3.20)

project(tlps_c_fuzz LANGUAGES C CXX)

if(NOT CMAKE_C_COMPILER_ID MATCHES "Clang")
    message(FATAL_ERROR "C fuzz targets require Clang")
endif()

add_subdirectory("${CMAKE_CURRENT_LIST_DIR}/.." "${CMAKE_CURRENT_BINARY_DIR}/tlps-c" EXCLUDE_FROM_ALL)

target_compile_options(tlps_c PRIVATE -fsanitize=fuzzer-no-link)

set(TLPS_FUZZ_SOURCES
    "${CMAKE_CURRENT_LIST_DIR}/../fuzz/harness.c"
    "${CMAKE_CURRENT_LIST_DIR}/../fuzz/lexer.c"
    "${CMAKE_CURRENT_LIST_DIR}/../fuzz/parser.c"
    "${CMAKE_CURRENT_LIST_DIR}/../fuzz/marshal.c"
    $<TARGET_OBJECTS:tlps_spec_runner_support>)

function(tlps_add_fuzz_target target category)
    add_executable(${target}
        "${CMAKE_CURRENT_LIST_DIR}/targets/${category}.c"
        ${TLPS_FUZZ_SOURCES})
    target_link_libraries(${target} PRIVATE tlps_c)
    target_include_directories(${target} PRIVATE
        "${CMAKE_CURRENT_LIST_DIR}/../include"
        "${CMAKE_CURRENT_LIST_DIR}/.."
        "${CMAKE_CURRENT_LIST_DIR}/../tests/spec"
        "${CMAKE_CURRENT_LIST_DIR}")
    target_compile_options(${target} PRIVATE -fsanitize=fuzzer-no-link)
    target_link_options(${target} PRIVATE -fsanitize=fuzzer)
    target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -Werror)
endfunction()

tlps_add_fuzz_target(tlps_fuzz_lexer lexer)
tlps_add_fuzz_target(tlps_fuzz_parser parser)
tlps_add_fuzz_target(tlps_fuzz_marshal marshal)
