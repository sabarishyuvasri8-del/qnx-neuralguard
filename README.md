# QNX NeuralGuard

**See the failure before it happens. Understand the system before it breaks.**

QNX NeuralGuard is a real-time observability, deterministic deadline-monitoring, explainable anomaly-detection, and evidence-based diagnostic platform targeting **QNX 8.0**.

> **Current Verification Status:**
> - **Verified on QNX 8.0.0 Target (`QEMU_virt` / `aarch64le`):** `neuralguard_agent` compiled with QNX SDP 8.0 `qcc` and executed on QNX `8.0.0` (`QEMU_virt` `aarch64le`), streaming `56` genuine `CLOCK_MONOTONIC` telemetry events (`source_kind=qnx_target`, `48` deadline misses, `30` execution overruns, `0` dropped frames) to the host collector over TCP `:9100`.
> - **Verified on Host:** Full architecture & mathematical timing semantics ([docs/architecture.md](docs/architecture.md)), versioned `v1.0` NDJSON telemetry schema ([docs/telemetry-schema.md](docs/telemetry-schema.md)), C11 core unit & latency benchmarks (`qnx-agent/`), Python `host-engine` (TCP/HTTP collector, SQLite WAL store, deterministic deadline engine, statistical + Isolation Forest anomaly engine, evidence-traceable diagnostics, Markdown post-mortem export, `.ndjson` trace replay, optional advisory LLM brief), offline synthetic simulator (Scenarios A–H + `SHOWCASE`), and React/TypeScript/Vite dashboard (`dashboard/`) with Dark & White modes.

---

## Architecture Overview

```
+-------------------------------+         TCP NDJSON (:9100)         +----------------------------------+
| QNX 8.0 Agent (C11)           | ---------------------------------> | Host Telemetry Collector         |
|  - CLOCK_MONOTONIC timestamps |   or Synthetic Simulator (A-H)     |  - Schema v1.x validation        |
|  - Bounded 256-slot ring buf  |                                    |  - Dedup & sequence-gap tracking |
+-------------------------------+                                    |  - SQLite WAL persistence        |
                                                                     +----------------+-----------------+
                                                                                      |
                                                                                      v
+-------------------------------+         REST / WebSocket           +----------------------------------+
| React/TS/Vite Console         | <--------------------------------- | Deterministic + Advisory Engines |
|  - Interactive Landing & Sandbox                                   |  - Deadline Engine (R vs D)      |
|  - 8 Diagnostic Views         |                                    |  - Z-score / MAD / EWMA / IForest|
|  - Dark & White Modes         |                                    |  - Post-Mortem Export & Replay   |
+-------------------------------+                                    +----------------------------------+
```

### Timing Semantics Enforced by `DeadlineMonitorEngine`
- **Scheduling Latency:** $L^{\text{sched}} = s - r \ge 0$
- **Wall-Clock Execution Duration:** $E^{\text{wall}} = f - s \ge 0$
- **Response Time:** $R = f - r = L^{\text{sched}} + E^{\text{wall}}$
- **Signed Release Jitter:** $j^{\text{rel}} = r - t^{\text{nom}}$
- **Deadline Slack:** $S = D - R$ (confirmed miss iff $S < 0$)
- **Execution Budget Overrun:** $\max(0, E^{\text{wall}} - C^{\text{budget}})$ (tracked independently of deadline misses)

---

## Measured Host Overhead (`scripts/benchmark_overhead.py`)

From [test-results/overhead-benchmark.json](test-results/overhead-benchmark.json) (measured on macOS development host; QNX target numbers require `qcc` build on QNX 8.0):
- **C11 Agent Core (`bench_agent_core`, 50,000 iterations):** `1000 ns` p50 / `1000 ns` p99 / `16000 ns` max per `ng_deadline_evaluate` + NDJSON format + ring-buffer push/pop; `1,048,616` bytes static ring buffer (256 slots) + `88` bytes tracker state.
- **Host Collector + SQLite + Engines (2,000 frames):** `204.1` events/sec (`4.85 ms` p50, `7.49 ms` p99 per frame).

---

## Documentation Index

- [System Architecture & Timing Semantics](docs/architecture.md)
- [Versioned Telemetry Protocol (`v1.0`)](docs/telemetry-schema.md)
- [QNX 8.0 Integration & Plan](docs/qnx-integration.md) | [Integration Plan](docs/qnx-integration-plan.md)
- [Explainable Anomaly Detection & Diagnostics](docs/anomaly-detection.md)
- [3-Minute Competition Demo Script](docs/demo-script.md)
- [Testing Plan](docs/testing.md) | [Known Limitations](docs/limitations.md) | [Security Policy](SECURITY.md)

---

## Running Locally (Host MVP + Synthetic Simulator)

### 1. Run All Automated Tests
```bash
./scripts/run_tests.sh
```

### 2. Run the Overhead & Determinism Benchmark
```bash
host-engine/.venv/bin/python scripts/benchmark_overhead.py
```

### 3. Start the Host Engine (`127.0.0.1:8080` API/WS + `127.0.0.1:9100` TCP NDJSON Ingest)
```bash
./scripts/start_host.sh
```

### 4. Start the Engineering Dashboard (`http://127.0.0.1:5173`)
```bash
cd dashboard
npm run dev
```

### 5. Stream a Synthetic Scenario Over TCP (`source_kind: "synthetic"`)
```bash
PYTHONPATH=host-engine:. host-engine/.venv/bin/python -m simulator.runner --scenario B --port 9100
```

---

## License

Apache-2.0 — see [LICENSE](LICENSE).
