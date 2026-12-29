cmake_minimum_required(VERSION 3.20)
project(tlps_binding_abi_tests LANGUAGES C)

enable_testing()

set(TLPS_SHARED_LIBRARY "${CMAKE_CURRENT_SOURCE_DIR}/../../build/c-shared/libtlps_c.so"
    CACHE FILEPATH "Path to the shared TLPS C ABI library")
if(NOT EXISTS "${TLPS_SHARED_LIBRARY}")
    message(FATAL_ERROR "Build build/c-shared before configuring binding ABI tests")
endif()

add_library(tlps_binding_abi SHARED IMPORTED)
set_target_properties(tlps_binding_abi PROPERTIES IMPORTED_LOCATION "${TLPS_SHARED_LIBRARY}")

foreach(test_name IN ITEMS abi_contract abi_lifecycle)
    add_executable(${test_name} ${test_name}.c)
    target_include_directories(${test_name} PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../../c/include")
    target_link_libraries(${test_name} PRIVATE tlps_binding_abi)
    target_compile_options(${test_name} PRIVATE -Wall -Wextra -Wpedantic -Werror)
    set_target_properties(${test_name} PROPERTIES BUILD_RPATH "${CMAKE_CURRENT_SOURCE_DIR}/../../build/c-shared")
    add_test(NAME ${test_name} COMMAND ${test_name})
endforeach()
