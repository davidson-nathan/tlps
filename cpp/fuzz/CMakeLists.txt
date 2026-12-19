cmake_minimum_required(VERSION 3.20)

project(tlps_cpp_fuzz LANGUAGES CXX)

if(NOT CMAKE_CXX_COMPILER_ID MATCHES "Clang")
    message(FATAL_ERROR "TLPS C++ fuzz targets require Clang")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/.. ${CMAKE_BINARY_DIR}/tlps_cpp EXCLUDE_FROM_ALL)

target_compile_options(tlps_cpp PRIVATE -fsanitize=fuzzer-no-link)

function(add_tlps_cpp_fuzz_target name)
    add_executable(tlps_cpp_fuzz_${name}
        targets/${name}.cpp
        harness.cpp
    )
    target_compile_options(tlps_cpp_fuzz_${name} PRIVATE -fsanitize=fuzzer-no-link)
    target_link_options(tlps_cpp_fuzz_${name} PRIVATE -fsanitize=fuzzer)
    target_include_directories(tlps_cpp_fuzz_${name} PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}/..
        ${CMAKE_CURRENT_SOURCE_DIR}
    )
    target_link_libraries(tlps_cpp_fuzz_${name} PRIVATE tlps_cpp)
endfunction()

add_tlps_cpp_fuzz_target(lexer)
add_tlps_cpp_fuzz_target(parser)
add_tlps_cpp_fuzz_target(marshal)
