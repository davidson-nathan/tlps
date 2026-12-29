cmake_minimum_required(VERSION 3.20)

project(tlps_c LANGUAGES C CXX)

enable_testing()

option(TLPS_BUILD_SHARED "Build the C implementation as a shared library" OFF)

message(STATUS "TLPS C compiler: ${CMAKE_C_COMPILER_ID} ${CMAKE_C_COMPILER_VERSION}")
message(STATUS "TLPS C++ compiler: ${CMAKE_CXX_COMPILER_ID} ${CMAKE_CXX_COMPILER_VERSION}")

set(CMAKE_C_STANDARD 17)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(TLPS_PUBLIC_HEADERS
    include/tlps/abi.h
    include/tlps/allocator.h
    include/tlps/document.h
    include/tlps/value.h
    include/tlps/schema.h
    include/tlps/diagnostic.h
    include/tlps/encode.h)

function(tlps_enable_warnings target)
    if(MSVC)
        target_compile_options(${target} PRIVATE /W4 /WX)
    else()
        target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic -Werror)
    endif()
endfunction()

set(TLPS_LIBRARY_TYPE STATIC)
if(TLPS_BUILD_SHARED)
    set(TLPS_LIBRARY_TYPE SHARED)
endif()

add_library(tlps_c ${TLPS_LIBRARY_TYPE}
    abi.c
    version.c
    registry.c
    allocator.c
    arena.c
    diagnostic.c
    document.c
    limits.c
    lexer/source.c
    lexer/token.c
    lexer/lexer.c
    parser/cst.c
    parser/parser.c
    parser/recovery.c
    ast/ast.c
    ast/ast_builder.c
    resolver/resolve.c
    resolver/infer.c
    resolver/validate.c
    schema.c
    value.c
    number.c
    encode.c
    convert.c)
target_include_directories(tlps_c
    PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(tlps_c PRIVATE TLPS_BUILDING_LIBRARY=1)
if(TLPS_BUILD_SHARED)
    target_compile_definitions(tlps_c PUBLIC TLPS_BUILD_SHARED=1)
    set_target_properties(tlps_c PROPERTIES VERSION 1.0 SOVERSION 1)
    if(NOT MSVC)
        set_target_properties(tlps_c PROPERTIES
                              C_VISIBILITY_PRESET hidden
                              VISIBILITY_INLINES_HIDDEN YES)
    endif()
endif()
tlps_enable_warnings(tlps_c)

set(TLPS_SPEC_VALID_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/spec/valid)
set(TLPS_SPEC_INVALID_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/spec/invalid)
set(TLPS_SPEC_CANONICAL_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/spec/canonical)
set(TLPS_SPEC_LIMITS_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/spec/limits)
set(TLPS_FUZZ_LEXER_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/fuzz/lexer)
set(TLPS_FUZZ_PARSER_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/fuzz/parser)
set(TLPS_FUZZ_MARSHAL_ROOT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/fuzz/marshal)

add_library(tlps_spec_runner_support OBJECT
            tests/spec/discovery.c
            tests/spec/companion.c)
target_include_directories(tlps_spec_runner_support
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/spec)
target_compile_definitions(tlps_spec_runner_support
    PRIVATE TLPS_SPEC_VALID_ROOT="${TLPS_SPEC_VALID_ROOT}"
            TLPS_SPEC_INVALID_ROOT="${TLPS_SPEC_INVALID_ROOT}"
            TLPS_SPEC_CANONICAL_ROOT="${TLPS_SPEC_CANONICAL_ROOT}"
            TLPS_SPEC_LIMITS_ROOT="${TLPS_SPEC_LIMITS_ROOT}"
            TLPS_FUZZ_LEXER_ROOT="${TLPS_FUZZ_LEXER_ROOT}"
            TLPS_FUZZ_PARSER_ROOT="${TLPS_FUZZ_PARSER_ROOT}"
            TLPS_FUZZ_MARSHAL_ROOT="${TLPS_FUZZ_MARSHAL_ROOT}")
tlps_enable_warnings(tlps_spec_runner_support)

add_library(tlps_public_header_compile_c OBJECT tests/integration/public_header_compile.c)
target_include_directories(tlps_public_header_compile_c PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_public_header_compile_c)

add_library(tlps_public_header_compile_cpp OBJECT tests/integration/public_header_compile.cpp)
target_include_directories(tlps_public_header_compile_cpp PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_public_header_compile_cpp)

add_custom_target(tlps_public_header_compile ALL
                  DEPENDS tlps_public_header_compile_c tlps_public_header_compile_cpp)

add_library(tlps_c_runner_support OBJECT tests/support/tlps_syntax_probe.c)
target_include_directories(tlps_c_runner_support
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/support)
tlps_enable_warnings(tlps_c_runner_support)

if(NOT TLPS_BUILD_SHARED)
add_executable(tlps_spec_runner_selftest
               tests/spec/runner_test.c
               tests/spec/runner.c
               $<TARGET_OBJECTS:tlps_spec_runner_support>)
target_link_libraries(tlps_spec_runner_selftest PRIVATE tlps_c)
target_include_directories(tlps_spec_runner_selftest
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/spec)
target_compile_definitions(tlps_spec_runner_selftest
    PRIVATE TLPS_SPEC_RUNNER_LIBRARY_ONLY=1)
tlps_enable_warnings(tlps_spec_runner_selftest)
add_test(NAME tlps_spec_runner_selftest COMMAND tlps_spec_runner_selftest)

add_executable(tlps_spec_all_test
               tests/spec/runner.c
               tests/spec/valid.c
               tests/spec/invalid.c
               tests/spec/canonical.c
               tests/spec/limits.c
               $<TARGET_OBJECTS:tlps_spec_runner_support>)
target_link_libraries(tlps_spec_all_test PRIVATE tlps_c)
target_include_directories(tlps_spec_all_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/spec)
target_compile_definitions(tlps_spec_all_test
    PRIVATE TLPS_SPEC_VALID_ROOT="${TLPS_SPEC_VALID_ROOT}"
            TLPS_SPEC_INVALID_ROOT="${TLPS_SPEC_INVALID_ROOT}"
            TLPS_SPEC_CANONICAL_ROOT="${TLPS_SPEC_CANONICAL_ROOT}"
            TLPS_SPEC_LIMITS_ROOT="${TLPS_SPEC_LIMITS_ROOT}")
tlps_enable_warnings(tlps_spec_all_test)
add_custom_target(tlps_spec_all DEPENDS tlps_spec_all_test)
add_test(NAME tlps_spec_all COMMAND tlps_spec_all_test)

add_executable(tlps_integration_seed_corpus_test
               tests/integration/seed_corpus_test.c
               fuzz/harness.c
               fuzz/lexer.c
               fuzz/parser.c
               fuzz/marshal.c
               $<TARGET_OBJECTS:tlps_spec_runner_support>)
target_link_libraries(tlps_integration_seed_corpus_test PRIVATE tlps_c)
target_include_directories(tlps_integration_seed_corpus_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/spec
            ${CMAKE_CURRENT_SOURCE_DIR}/fuzz)
target_compile_definitions(tlps_integration_seed_corpus_test
    PRIVATE TLPS_FUZZ_LEXER_ROOT="${TLPS_FUZZ_LEXER_ROOT}"
            TLPS_FUZZ_PARSER_ROOT="${TLPS_FUZZ_PARSER_ROOT}"
            TLPS_FUZZ_MARSHAL_ROOT="${TLPS_FUZZ_MARSHAL_ROOT}")
tlps_enable_warnings(tlps_integration_seed_corpus_test)
add_custom_target(tlps_integration_seed_corpus DEPENDS tlps_integration_seed_corpus_test)
add_test(NAME tlps_integration_seed_corpus COMMAND tlps_integration_seed_corpus_test)

add_executable(tlps_integration_syntax_probe_test
               tests/integration/syntax_probe_test.c
               $<TARGET_OBJECTS:tlps_spec_runner_support>
               $<TARGET_OBJECTS:tlps_c_runner_support>)
target_link_libraries(tlps_integration_syntax_probe_test PRIVATE tlps_c)
target_include_directories(tlps_integration_syntax_probe_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/spec
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/support)
target_compile_definitions(tlps_integration_syntax_probe_test
    PRIVATE TLPS_FUZZ_PARSER_ROOT="${TLPS_FUZZ_PARSER_ROOT}")
tlps_enable_warnings(tlps_integration_syntax_probe_test)
add_custom_target(tlps_integration_syntax_probe DEPENDS tlps_integration_syntax_probe_test)
add_test(NAME tlps_integration_syntax_probe COMMAND tlps_integration_syntax_probe_test)
set_tests_properties(tlps_integration_seed_corpus PROPERTIES TIMEOUT 30)

add_executable(tlps_unit_allocation_test tests/unit/allocator_test.c)
target_link_libraries(tlps_unit_allocation_test PRIVATE tlps_c)
target_include_directories(tlps_unit_allocation_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include ${CMAKE_CURRENT_SOURCE_DIR})
tlps_enable_warnings(tlps_unit_allocation_test)
add_test(NAME tlps_unit_allocation COMMAND tlps_unit_allocation_test)

add_executable(tlps_unit_diagnostics_test tests/unit/diagnostic_test.c)
target_link_libraries(tlps_unit_diagnostics_test PRIVATE tlps_c)
target_include_directories(tlps_unit_diagnostics_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include ${CMAKE_CURRENT_SOURCE_DIR})
tlps_enable_warnings(tlps_unit_diagnostics_test)
add_test(NAME tlps_unit_diagnostics COMMAND tlps_unit_diagnostics_test)

endif()

add_executable(tlps_integration_public_api_test tests/integration/public_api_test.c)
target_link_libraries(tlps_integration_public_api_test PRIVATE tlps_c)
target_include_directories(tlps_integration_public_api_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_integration_public_api_test)
add_test(NAME tlps_integration_public_api COMMAND tlps_integration_public_api_test)

if(NOT TLPS_BUILD_SHARED)
add_executable(tlps_integration_memory_test tests/integration/allocation_memory_test.c)
target_link_libraries(tlps_integration_memory_test PRIVATE tlps_c)
target_include_directories(tlps_integration_memory_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include ${CMAKE_CURRENT_SOURCE_DIR})
tlps_enable_warnings(tlps_integration_memory_test)
add_test(NAME tlps_integration_memory COMMAND tlps_integration_memory_test)
endif()

add_executable(tlps_integration_memory_safety_test tests/integration/ownership_safety_test.c)
target_link_libraries(tlps_integration_memory_safety_test PRIVATE tlps_c)
target_include_directories(tlps_integration_memory_safety_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_integration_memory_safety_test)
add_test(NAME tlps_integration_memory_safety COMMAND tlps_integration_memory_safety_test)

if(NOT TLPS_BUILD_SHARED)
add_executable(tlps_unit_lexer_test tests/unit/lexer_test.c)
target_link_libraries(tlps_unit_lexer_test PRIVATE tlps_c)
target_include_directories(tlps_unit_lexer_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include ${CMAKE_CURRENT_SOURCE_DIR})
tlps_enable_warnings(tlps_unit_lexer_test)
add_test(NAME tlps_unit_lexer COMMAND tlps_unit_lexer_test)

add_executable(tlps_unit_numbers_test tests/unit/number_test.c)
target_link_libraries(tlps_unit_numbers_test PRIVATE tlps_c)
target_include_directories(tlps_unit_numbers_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include ${CMAKE_CURRENT_SOURCE_DIR})
tlps_enable_warnings(tlps_unit_numbers_test)
add_test(NAME tlps_unit_numbers COMMAND tlps_unit_numbers_test)

add_executable(tlps_support_syntax_probe_test
               tests/support/tlps_syntax_probe.c
               tests/support/tlps_syntax_probe_test.c)
target_link_libraries(tlps_support_syntax_probe_test PRIVATE tlps_c)
target_include_directories(tlps_support_syntax_probe_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include
            ${CMAKE_CURRENT_SOURCE_DIR}
            ${CMAKE_CURRENT_SOURCE_DIR}/tests/support)
tlps_enable_warnings(tlps_support_syntax_probe_test)
add_test(NAME tlps_support_syntax_probe COMMAND tlps_support_syntax_probe_test)
endif()

add_executable(tlps_integration_api_views_test tests/integration/api_views_test.c)
target_link_libraries(tlps_integration_api_views_test PRIVATE tlps_c)
target_include_directories(tlps_integration_api_views_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_integration_api_views_test)
add_test(NAME tlps_integration_api_views COMMAND tlps_integration_api_views_test)

add_executable(tlps_integration_encoding_test tests/integration/encoding_test.c)
target_link_libraries(tlps_integration_encoding_test PRIVATE tlps_c)
target_include_directories(tlps_integration_encoding_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_integration_encoding_test)
add_test(NAME tlps_integration_encoding COMMAND tlps_integration_encoding_test)
set_tests_properties(tlps_integration_encoding PROPERTIES
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
    ENVIRONMENT "TLPS_FIXTURE_ROOT=${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/spec/canonical")

if(NOT TLPS_BUILD_SHARED)
add_executable(tlps_unit_conversion_test tests/unit/convert_test.c)
target_link_libraries(tlps_unit_conversion_test PRIVATE tlps_c)
target_include_directories(tlps_unit_conversion_test
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include ${CMAKE_CURRENT_SOURCE_DIR})
tlps_enable_warnings(tlps_unit_conversion_test)
add_test(NAME tlps_unit_conversion COMMAND tlps_unit_conversion_test)
endif()

add_executable(tlps_integration_abi_test tests/integration/abi_test.c)
target_link_libraries(tlps_integration_abi_test PRIVATE tlps_c)
target_include_directories(tlps_integration_abi_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_integration_abi_test)
add_test(NAME tlps_integration_abi COMMAND tlps_integration_abi_test)

add_test(NAME tlps_abi COMMAND tlps_integration_abi_test)
add_test(NAME tlps_public_api COMMAND tlps_integration_public_api_test)
add_test(NAME tlps_api_views COMMAND tlps_integration_api_views_test)
add_test(NAME tlps_encoding COMMAND tlps_integration_encoding_test)
set_tests_properties(tlps_encoding PROPERTIES
    WORKING_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}
    ENVIRONMENT "TLPS_FIXTURE_ROOT=${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/spec/canonical")
add_test(NAME tlps_memory_safety COMMAND tlps_integration_memory_safety_test)

add_executable(tlps_c_example examples/basic.c)
target_link_libraries(tlps_c_example PRIVATE tlps_c)
target_include_directories(tlps_c_example PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include)
tlps_enable_warnings(tlps_c_example)

set(TLPS_C_EXAMPLE_EXPECTED_STDOUT
    ${CMAKE_CURRENT_SOURCE_DIR}/../tests/fixtures/examples/c/basic.stdout)
add_test(NAME tlps_c_example_output
         COMMAND ${CMAKE_COMMAND}
                 -DEXAMPLE_EXECUTABLE=$<TARGET_FILE:tlps_c_example>
                 -DEXPECTED_STDOUT=${TLPS_C_EXAMPLE_EXPECTED_STDOUT}
                 -DACTUAL_STDOUT=${CMAKE_CURRENT_BINARY_DIR}/tlps_c_example.stdout
                 -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/integration/example_output_test.cmake)

# Guard: conversion convenience header must never enter the installed set.
list(FIND TLPS_PUBLIC_HEADERS "include/tlps/convert.h" TLPS_CONVERT_PUBLIC_INDEX)
if(NOT TLPS_CONVERT_PUBLIC_INDEX EQUAL -1)
    message(FATAL_ERROR "internal convert.h must not be a public header")
endif()
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/include/tlps/convert.h")
    message(FATAL_ERROR "convert.h must not live under include/tlps")
endif()

install(TARGETS tlps_c
        ARCHIVE DESTINATION lib
        LIBRARY DESTINATION lib
        RUNTIME DESTINATION bin)
install(FILES ${TLPS_PUBLIC_HEADERS} DESTINATION include/tlps)
install(FILES ../LICENSE ../README.md ../docs/tlps-language-specification.md
        DESTINATION share/doc/tlps-c)
