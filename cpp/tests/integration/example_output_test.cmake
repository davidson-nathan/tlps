# Runs a built example and compares its stdout byte-for-byte with a checked
# expected file. Invoked by CTest as:
#
#   cmake -DEXAMPLE_NAME=... -DEXAMPLE_EXECUTABLE=... \
#         -DEXPECTED_STDOUT=... -DACTUAL_STDOUT=... \
#         -P example_output_test.cmake

foreach(required EXAMPLE_NAME EXAMPLE_EXECUTABLE EXPECTED_STDOUT ACTUAL_STDOUT)
    if(NOT DEFINED ${required} OR "${${required}}" STREQUAL "")
        message(FATAL_ERROR "${required} is required")
    endif()
endforeach()

if(NOT EXISTS "${EXAMPLE_EXECUTABLE}")
    message(FATAL_ERROR "example executable not found: ${EXAMPLE_EXECUTABLE}")
endif()
if(NOT EXISTS "${EXPECTED_STDOUT}")
    message(FATAL_ERROR "expected stdout file not found: ${EXPECTED_STDOUT}")
endif()

execute_process(
    COMMAND "${EXAMPLE_EXECUTABLE}"
    OUTPUT_FILE "${ACTUAL_STDOUT}"
    ERROR_VARIABLE example_stderr
    RESULT_VARIABLE example_result)
if(NOT example_result STREQUAL "0")
    message(FATAL_ERROR
            "${EXAMPLE_NAME} exited with '${example_result}': ${example_stderr}")
endif()

execute_process(
    COMMAND "${CMAKE_COMMAND}" -E compare_files
            "${ACTUAL_STDOUT}" "${EXPECTED_STDOUT}"
    RESULT_VARIABLE compare_result)
if(NOT compare_result STREQUAL "0")
    file(READ "${EXPECTED_STDOUT}" expected_text)
    file(READ "${ACTUAL_STDOUT}" actual_text)
    message(FATAL_ERROR
            "${EXAMPLE_NAME} stdout mismatch\nexpected:\n${expected_text}\nactual:\n${actual_text}")
endif()
