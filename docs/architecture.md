# QNX NeuralGuard — System Architecture & Mathematical Timing Semantics

## 1. Architectural Overview

QNX NeuralGuard separates **deterministic target-side measurement**, **deterministic host-side real-time telemetry analysis**, **explainable statistical anomaly detection**, **advisory diagnostics**, and **operator visualization** across strict trust and timing boundaries.

```
┌─────────────────────────────────────────────────────────────────────────┐
│ QNX 8.0 Target (Milestone 4 — Pending SDP 8.0 Provisioning)             │
│                                                                         │
│  Instrumented Workloads ──▶ EventRecorder (bounded ring buffer)         │
│  ProcessMonitor / ThreadMonitor / CpuMonitor / MemoryMonitor            │
│  DeadlineMonitor / ExecutionTimeMonitor / SchedulingMonitor             │
│  AgentHealthMonitor ──▶ TelemetryExporter (NDJSON over TCP)             │
└───────────────────────────────────────┬─────────────────────────────────┘
                                        │ Framed NDJSON / TCP (or SSH/TLS tunnel)
                                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Host Engine (Python — Milestone 3)                                      │
│                                                                         │
│  Transport Abstraction ──▶ SchemaValidator (strict Pydantic + bounds)   │
│         │                         │ (quarantines malformed frames)       │
│         ▼                         ▼                                      │
│  TelemetryCollector ──▶ SQLiteStorage (WAL, indexed time-series)        │
│         │                                                               │
│         ├──▶ DeadlineMonitorEngine (deterministic timing & violations)  │
│         ├──▶ AnomalyDetectionEngine (EWMA, Z-score, MAD, trend, IForest)│
│         ├──▶ DiagnosticEngine (evidence-traceable explanations)         │
│         └──▶ FastAPI + WebSocket Server ──▶ React/TS Dashboard (Vite)   │
└─────────────────────────────────────────────────────────────────────────┘
          ▲
          │ Explicitly tagged source_kind = "synthetic"
┌─────────┴───────────────────────────────────────────────────────────────┐
│ Deterministic Synthetic Simulator (Scenarios A–H, Testing Only)         │
└─────────────────────────────────────────────────────────────────────────┘
```

### Core Engineering Invariants
1. **Deterministic Monitoring Is Independent of AI:** Deadline detection, overrun detection, clock sanity checks, and telemetry gap detection are pure deterministic mathematical computations. They remain 100% functional if all ML/AI modules are disabled.
2. **Advisory-Only Diagnostics:** Neither the anomaly engine nor the diagnostic engine can alter QNX thread priorities, scheduling policies, CPU affinities, or task execution.
3. **Zero Provenance Conflation:** Every event carries `source_kind` (`"qnx_target"` or `"synthetic"`). Synthetic events are persisted and displayed with explicit `DEMO MODE / SYNTHETIC` attribution and are never represented as QNX hardware/VM telemetry.
4. **Explicit Unavailable Metrics:** Any metric not obtainable on the target or host (e.g., `cpu_time_ns` or scheduling latency when thread-level dispatch hooks are absent) is stored as `null` and rendered as `"Unavailable"`.

---

## 2. Exact Mathematical Semantics of Real-Time Timing

Before any deadline-monitoring code is implemented, all timing quantities are formally defined over an integer nanosecond monotonic clock domain (`CLOCK_MONOTONIC`, $t \in \mathbb{Z}_{> 0}$).

Consider periodic or sporadic monitored task $\tau_i$ with:
- Nominal period $T_i \in \mathbb{Z}_{>0}$ (nanoseconds, for periodic tasks; `null` for event-driven/aperiodic tasks)
- Relative deadline $D_i \in \mathbb{Z}_{>0}$ (nanoseconds)
- Execution-time budget $C^{\text{budget}}_i \in \mathbb{Z}_{>0}$ (optional WCET budget in nanoseconds; when unset, budget overrun checks are omitted rather than conflated with $D_i$)
- Nominal phase origin $t^{\text{nom}}_{i,0} \in \mathbb{Z}_{>0}$ (optional anchor timestamp for activation $k=0$)

For job (activation) index $k \in \{0, 1, 2, \dots\}$, an instrumented activation emits three primary monotonic timestamps:
- **Release timestamp** $r_{i,k}$: monotonic instant when the job becomes ready/unblocked by its periodic timer or triggering event.
- **Start timestamp** $s_{i,k}$: monotonic instant when the thread enters its task body on a CPU.
- **Completion timestamp** $f_{i,k}$: monotonic instant when the job completes its activation work.

### 2.1 Clock Validity Invariants
A timing sample is valid **if and only if**:
$$0 < r_{i,k} \le s_{i,k} \le f_{i,k}$$
and all timestamps are finite integers within sane bounds. If $s_{i,k} < r_{i,k}$ or $f_{i,k} < s_{i,k}$, or if consecutive activations from the same monotonic source exhibit backward jumps in $r_{i,k}$, the collector records a `clock_measurement_error` diagnostic flag and **excludes** the corrupted sample from statistical aggregates rather than clamping negatives to zero.

### 2.2 Derived Timing Quantities

| Metric | Symbol | Exact Formula | Unit | Physical Meaning |
| :--- | :---: | :--- | :---: | :--- |
| **Scheduling Latency (Dispatch Delay)** | $L^{\text{sched}}_{i,k}$ | $s_{i,k} - r_{i,k}$ | ns | Time spent waiting from release until job execution begins (ready-queue + wakeup dispatch delay). |
| **Wall-Clock Execution Duration** | $E^{\text{wall}}_{i,k}$ | $f_{i,k} - s_{i,k}$ | ns | Elapsed monotonic span between task body entry and completion, **including** any preemption or internal blocking. |
| **Thread CPU Execution Time** *(optional)* | $E^{\text{cpu}}_{i,k}$ | $\Delta \text{CLOCK\_THREAD\_CPUTIME\_ID}$ | ns | Actual CPU time consumed on-core by the thread (excludes preemption/sleep). |
| **Preemption / Blocking Overhead** *(optional)* | $O^{\text{preempt}}_{i,k}$ | $\max(0,\; E^{\text{wall}}_{i,k} - E^{\text{cpu}}_{i,k})$ | ns | Wall-clock time lost while preempted or blocked mid-job (only computed when $E^{\text{cpu}}_{i,k}$ is available). |
| **Response Time** | $R_{i,k}$ | $f_{i,k} - r_{i,k} = L^{\text{sched}}_{i,k} + E^{\text{wall}}_{i,k}$ | ns | End-to-end time from actual release to completion. **Never** equated to execution time alone. |
| **Nominal Release Timestamp** *(periodic)* | $t^{\text{nom}}_{i,k}$ | $t^{\text{nom}}_{i,0} + k \cdot T_i$ | ns | Ideal periodic release instant (when phase origin $t^{\text{nom}}_{i,0}$ or explicit `nominal_release_ns` is available). |
| **Signed Release Jitter** | $j^{\text{rel}}_{i,k}$ | $r_{i,k} - t^{\text{nom}}_{i,k}$ | ns | Deviation of actual release from nominal release schedule. |
| **Absolute Release Jitter** | $J^{\text{rel}}_{i,k}$ | $|r_{i,k} - t^{\text{nom}}_{i,k}|$ | ns | Magnitude of release timing error. |
| **Inter-Release Period Error** | $\delta T_{i,k}$ | $(r_{i,k} - r_{i,k-1}) - T_i$ | ns | Activation-to-activation period drift/jitter when $k \ge 1$ and $k-1$ is contiguous. |
| **Absolute Deadline (Relative to Release)** | $d_{i,k}$ | $r_{i,k} + D_i$ | ns | Hard/firm completion boundary measured from actual release. |
| **Deadline Slack / Margin** | $S_{i,k}$ | $d_{i,k} - f_{i,k} = D_i - R_{i,k}$ | ns | Remaining margin before deadline (`>= 0` on time; `< 0` missed). |
| **Deadline Overrun Magnitude** | $\text{overrun}^{\text{dl}}_{i,k}$ | $\max(0,\; R_{i,k} - D_i) = \max(0,\; -S_{i,k})$ | ns | Amount by which response time exceeded relative deadline $D_i$. |
| **Execution Budget Overrun** *(if budget set)* | $\text{overrun}^{\text{exec}}_{i,k}$ | $\max(0,\; E^{\text{wall}}_{i,k} - C^{\text{budget}}_i)$ | ns | Amount by which execution duration exceeded configured budget $C^{\text{budget}}_i$. |

### 2.3 Critical Semantic Distinctions Enforced Across Codebase
1. **Execution Duration ($E^{\text{wall}}_{i,k}$) vs. Response Time ($R_{i,k}$):**
   - Identity: $R_{i,k} = L^{\text{sched}}_{i,k} + E^{\text{wall}}_{i,k}$.
   - Therefore, $R_{i,k} \ge E^{\text{wall}}_{i,k}$ always holds for valid monotonic observations.
   - A task with normal execution time $E^{\text{wall}}_{i,k} \le C^{\text{budget}}_i$ can still **miss its deadline** ($R_{i,k} > D_i$) when scheduling latency $L^{\text{sched}}_{i,k}$ spikes due to higher-priority CPU contention.
2. **Execution Budget Overrun vs. Confirmed Deadline Violation:**
   - Execution overrun occurs when $E_{i,k} > C^{\text{budget}}_i$.
   - Deadline miss occurs when $R_{i,k} > D_i$ (i.e., $f_{i,k} > r_{i,k} + D_i$).
   - If $C^{\text{budget}}_i < D_i$, a task can experience an execution overrun while still meeting its relative deadline ($C^{\text{budget}}_i < E_{i,k} \le R_{i,k} \le D_i$). Both are tracked independently.
3. **Nominal-Phase Deadline Check (Optional Secondary Check):**
   - When `nominal_release_ns` ($t^{\text{nom}}_{i,k}$) is provided, we additionally track $R^{\text{nom}}_{i,k} = f_{i,k} - t^{\text{nom}}_{i,k}$ to expose cumulative phase drift vs. per-release response latency.
4. **Statistical Dispersion of Execution Time:**
   - Online/windowed metrics computed for task $\tau_i$:
     - Count $N$, min, max, arithmetic mean $\mu$, sample standard deviation $s = \sqrt{\frac{1}{N-1}\sum (x_j - \mu)^2}$ (for $N \ge 2$; `0.0` for $N=1$), median $p_{50}$, $p_{95}$, $p_{99}$, range ($\max - \min$), and MAD ($\text{median}(|x_j - p_{50}|)$).

---

## 3. Module Boundaries

### 3.1 QNX Target Agent Modules (`qnx-agent/`, Milestone 4)
1. `ProcessMonitor` — enumerates monitored PIDs via `/proc` + `DCMD_PROC_INFO` (pending SDP 8.0 header verification).
2. `ThreadMonitor` — reads thread TIDs, priorities, scheduling policies, and states via `DCMD_PROC_TIDSTATUS` where permitted.
3. `CpuMonitor` — tracks system/process CPU utilization deltas when supported; returns unavailable otherwise.
4. `MemoryMonitor` — collects RSS / address-space metrics via supported QNX `/proc` map/info interfaces.
5. `DeadlineMonitor` — computes release/start/completion intervals and emits deadline-miss events locally without AI involvement.
6. `ExecutionTimeMonitor` — captures `CLOCK_MONOTONIC` spans and optional `CLOCK_THREAD_CPUTIME_ID` / `ClockCycles()`.
7. `SchedulingMonitor` — measures dispatch delay $s_{i,k} - r_{i,k}$ and records scheduler policy/priority metadata.
8. `EventRecorder` — lock-bounded fixed-capacity ring buffer preventing unbounded allocation on the real-time target.
9. `TelemetryExporter` — serialized buffered TCP NDJSON client with non-blocking/bounded backpressure & sequence IDs.
10. `AgentHealthMonitor` — periodic agent heartbeats reporting dropped events, buffer high-water mark, CPU/RSS self-overhead, and clock health.

### 3.2 Host Engine Modules (`host-engine/neuralguard/`)
- `protocols/`: Strict Pydantic v2 models (`TelemetryEvent`, `TaskActivationMetadata`, `SchemaValidationError`), schema version compatibility (`1.x`), frame size bounds (`<= 65536` bytes), and transport abstraction (`TelemetryTransport`, `TcpNdjsonTransport`, `InMemoryTransport`).
- `collectors/`: Connection lifecycle manager, optional bearer token validator, frame parser, quarantine log for malformed frames, `(source_id, event_id)` deduplication, out-of-order tracking, monotonic backward-jump detector, and telemetry gap/interruption watchdog.
- `storage/`: SQLite WAL persistence (`events`, `task_activations`, `deadline_summaries`, `anomalies`, `diagnostics`, `sources`, `quarantined_frames`) with indexed queries and retention pruning.
- `analyzers/deadline.py`: Pure deterministic evaluator computing $L^{\text{sched}}, E^{\text{wall}}, R, j^{\text{rel}}, S$, deadline miss & consecutive-miss streaks, budget overruns, and Welford/percentile statistics.
- `analyzers/anomaly.py`: Modular detectors (Rolling Z-Score, EWMA Drift, Robust MAD Outlier, Consecutive Deadline Escalation, Memory Linear Growth Trend, Telemetry Gap Detector, Multivariate Composite / optional Isolation Forest) producing explainable `AnomalyRecord` objects.
- `diagnostics/`: Non-generative evidence-based diagnostic engine generating structured explanations, ranked hypotheses (never presented as confirmed root causes without direct deterministic proof), supporting measurements, uncertainty notes, and safe debugging checklists; optional advisory LLM enhancer disabled by default.
- `api/`: FastAPI REST + WebSocket service exposing system overview, time-series performance, deadline observatory activations, anomalies, diagnostics, process/thread snapshots, event timeline, and configuration endpoints (strictly host-side settings + read-only target introspection).
