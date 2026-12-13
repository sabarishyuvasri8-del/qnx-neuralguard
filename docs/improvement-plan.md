# QNX NeuralGuard — Implementation & Improvement Plan

**Baseline Verified State:** Milestones 1–3 + Unslop UI (Dark & White modes) + `qnx-agent` C11 core scaffold complete (`33` Python `pytest`/`Hypothesis` tests passing, `5` `vitest` tests + `vite build` passing, `1` host C11 `ctest` passing).  
**Primary Blocker:** QNX SDP 8.0 is not yet provisioned on an officially supported `x86_64` Linux/Windows host.

---

## Priority 1 — Unblock Genuine QNX 8.0 Target Execution (Milestones 4 & 5)

| # | Improvement | Why It Matters | Target Files |
| :---: | :--- | :--- | :--- |
| **1.1** | **Provision QNX SDP 8.0 on `x86_64` Linux** | Required for `qcc`, `$QNX_TARGET` headers, `mkqnximage`, and real QNX ELF builds. | `Ubuntu 22.04/24.04 x86_64` host/VM + myQNX license |
| **1.2** | **Implement QNX `/proc` & Syspage Adapters** | Currently `cpu_percent`, `agent_rss_bytes`, `priority`, `sched_policy`, and `process_count` return `unavailable` (`null`). Inspect `<sys/procfs.h>`, `<sys/neutrino.h>`, `<sys/syspage.h>` to implement `DCMD_PROC_INFO`, `DCMD_PROC_TIDSTATUS`, `ClockCycles()`, and `SYSPAGE_ENTRY(qtime)->cycles_per_sec`. | `qnx-agent/src/platform_monitors.c`, `qnx-agent/include/qnx_platform.h` |
| **1.3** | **Add Multi-Task QNX Contention Workloads** | Currently only `periodic_sensor_workload.c` exists. Add high-priority `control_loop`, CPU-hog `compute_worker`, and `background_logger` threads on QNX to reproduce real scheduling contention (Scenario G) on QNX 8.0. | `qnx-agent/workloads/` |
| **1.4** | **Verify QNX QEMU Boot & Live `qnx_target` Telemetry** | Build with `./scripts/build_qnx.sh x86_64` (or `aarch64le`), boot `com.qnx.qnx800.quickstart.qemu`, stream `source_kind: "qnx_target"` to `127.0.0.1:9100`, and capture real deadline violation evidence. | `qnx-agent/buildfiles/`, `scripts/build_qnx.sh` |

---

## Priority 2 — Host Engine Reliability & Diagnostics (Milestone 6)

| # | Improvement | Current Gap | Target Files |
| :---: | :--- | :--- | :--- |
| **2.1** | **State Hydration on Host Restart** | `DeadlineMonitorEngine` and `AnomalyDetectionEngine` keep rolling windows in memory only; restarting `host-engine` resets live task summaries even though SQLite retains historical rows. Replay recent `task_activations` from `SQLiteStore` at startup. | `host-engine/neuralguard/api/app.py`, `collectors/telemetry_collector.py` |
| **2.2** | **TLS Transport & API Auth** | `TcpNdjsonServer` is plaintext TCP (loopback/QEMU safe only). Add optional `ssl.SSLContext` TLS support on `TcpNdjsonServer` and bearer-token middleware for non-localhost API access. | `host-engine/neuralguard/protocols/transport.py`, `api/app.py` |
| **2.3** | **Incident Bundle Export (`JSON`/`CSV`)** | Engineers need to export activation proofs, anomalies, and diagnostics for bug reports and post-mortems. Add `GET /api/export` and `scripts/export_demo.sh`. | `host-engine/neuralguard/api/app.py`, `scripts/export_demo.sh` |
| **2.4** | **Optional Advisory LLM Summarizer** | Currently only `diagnostic_mode = "deterministic"` is implemented. Add an optional, strictly advisory LLM adapter (disabled by default) that formats multi-event narratives while preserving deterministic evidence grounding. | `host-engine/neuralguard/diagnostics/engine.py` |

---

## Priority 3 — Dashboard UX & Multi-Source Polish (Milestone 7)

| # | Improvement | Current Gap | Target Files |
| :---: | :--- | :--- | :--- |
| **3.1** | **Multi-Source Selector in Header** | When both a QNX 8.0 target and synthetic simulator send events, `/api/overview` selects the first source. Add a top-bar `source_id` filter propagated across all 8 pages. | `dashboard/src/App.tsx`, `services/api.ts` |
| **3.2** | **Configurable Time Windows & Gantt Zoom** | `TimeSeriesChart` and `DeadlineGanttChart` currently show fixed trailing slices (last 150 samples / 24 activations). Add `1m / 5m / 15m / All` range controls and activation pagination. | `dashboard/src/pages/PerformancePage.tsx`, `DeadlineObservatoryPage.tsx`, `charts/` |
| **3.3** | **Date/Time & Metric Filters on Anomalies/Timeline** | `AnomaliesPage` lacks `metric_name` and date-range filters; `TimelinePage` lacks time-window filtering. Wire existing backend query params into the UI. | `dashboard/src/pages/AnomaliesPage.tsx`, `TimelinePage.tsx` |
| **3.4** | **Playwright Visual E2E & Accessibility Audit** | `vitest` tests formatters and 3 component renders, but full 8-page Dark/White mode visual and keyboard audits are unautomated. Add Playwright E2E + axe-core checks. | `dashboard/tests/` |

---

## Priority 4 — Benchmarking, CI & Competition Readiness (Milestones 8 & 9)

| # | Improvement | Deliverable | Target Files |
| :---: | :--- | :--- | :--- |
| **4.1** | **Agent Overhead Benchmarks on QNX 8.0** | Measure CPU %, RSS memory, and max event throughput at 100 Hz, 500 Hz, and 1 kHz; document in `docs/performance.md`. | `docs/performance.md` |
| **4.2** | **GitHub Actions CI Pipeline** | Run `pytest`, `vitest`, `tsc -b`, `vite build`, and C11 `ctest` on every commit. | `.github/workflows/ci.yml` |
| **4.3** | **3-Minute Competition Demo & Repo Polish** | Finalize `docs/demo-script.md`, `CONTRIBUTING.md`, screenshots (Dark + White modes), and record the 3-minute live QNX demonstration. | `docs/demo-script.md`, `CONTRIBUTING.md`, `README.md` |
