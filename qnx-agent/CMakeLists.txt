cmake_minimum_required(VERSION 3.20)
project(qnx_neuralguard_agent C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

option(NG_BUILD_HOST_TESTS "Build host-side C11 unit tests for non-QNX core modules" ON)

add_library(neuralguard_core STATIC
    src/event_recorder.c
    src/deadline_monitor.c
    src/telemetry_exporter.c
    src/platform_monitors.c
)

target_include_directories(neuralguard_core PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)

target_compile_options(neuralguard_core PRIVATE -Wall -Wextra -Werror)

if(CMAKE_SYSTEM_NAME STREQUAL "QNX")
    target_compile_definitions(neuralguard_core PUBLIC NG_TARGET_QNX=1)
    # QNX socket library is required for POSIX networking
    target_link_libraries(neuralguard_core PUBLIC socket)
else()
    message(STATUS "Building non-QNX host C11 unit-test build only (not a QNX 8.0 target binary).")
    target_compile_definitions(neuralguard_core PUBLIC NG_TARGET_QNX=0)
    find_package(Threads REQUIRED)
    target_link_libraries(neuralguard_core PUBLIC Threads::Threads m)
endif()

if(CMAKE_SYSTEM_NAME STREQUAL "QNX")
    add_executable(neuralguard_agent
        src/agent_main.c
        workloads/periodic_sensor_workload.c
    )
    target_link_libraries(neuralguard_agent PRIVATE neuralguard_core)
    target_compile_options(neuralguard_agent PRIVATE -Wall -Wextra -Werror)
endif()

if(NG_BUILD_HOST_TESTS)
    enable_testing()
    add_executable(test_agent_core
        tests/test_agent_core.c
        workloads/periodic_sensor_workload.c
    )
    target_link_libraries(test_agent_core PRIVATE neuralguard_core)
    target_compile_options(test_agent_core PRIVATE -Wall -Wextra -Werror)
    add_test(NAME agent_core_unit_tests COMMAND test_agent_core)

    add_executable(bench_agent_core
        tests/bench_agent_core.c
    )
    target_link_libraries(bench_agent_core PRIVATE neuralguard_core)
    target_compile_options(bench_agent_core PRIVATE -O2 -Wall -Wextra -Werror)
endif()
