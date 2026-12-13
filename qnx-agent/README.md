# QNX NeuralGuard Target Agent (`qnx-agent`)

This directory contains the C11 target monitoring agent, configurable real-time test workload, QNX SDP 8.0 CMake toolchains, and host-side C11 core unit tests.

## Implementation Boundary

- **Core Modules (`event_recorder.c`, `deadline_monitor.c`, `telemetry_exporter.c`):** Standard C11 + POSIX (`CLOCK_MONOTONIC`, `<sys/socket.h>`). Emits versioned `schema_version: "1.0"` NDJSON with `source_kind: "qnx_target"` on QNX builds.
- **QNX Platform Boundary (`qnx_platform.h`, `platform_monitors.c`):** System-wide CPU % and `/proc` `devctl()` probes are explicitly reported as `unavailable` (`null` in JSON) until `$QNX_TARGET/usr/include/` headers are inspected on an SDP 8.0 host.

## Building for QNX 8.0 (Requires QNX SDP 8.0 on x86-64 Linux/Windows)

```bash
source ~/qnx800/qnxsdp-env.sh
./scripts/build_qnx.sh x86_64     # or aarch64le
```

## Running Host C11 Unit Tests (Not a QNX Target Build)

```bash
cmake -S qnx-agent -B qnx-agent/build-host-tests
cmake --build qnx-agent/build-host-tests
ctest --test-dir qnx-agent/build-host-tests --output-on-failure
```
