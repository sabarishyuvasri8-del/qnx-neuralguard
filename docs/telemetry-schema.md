# QNX NeuralGuard — Versioned Telemetry Schema Specification (`v1.0`)

## 1. Transport & Wire Framing

### 1.1 Primary Development Transport (QEMU & Local Host)
- **Protocol:** Newline-Delimited JSON (`NDJSON`, UTF-8, `\n` delimiter) over a persistent TCP stream (`host-engine` listens on `127.0.0.1:9100` by default; configurable bind address).
- **Maximum Frame Size:** `65,536` bytes (64 KiB) per line. Lines exceeding 64 KiB are rejected, counted in `malformed_frame_count`, and the socket is protected against unbounded memory allocation.
- **Line Endings & Encoding:** Strictly valid UTF-8 JSON object per line (`\r\n` trimmed, blank lines ignored).
- **Optional Session Auth:** Optional `NEURALGUARD_INGEST_TOKEN` shared secret validated either via an initial `"event_type": "connection_event"` hello frame (`metadata.auth_token`) or per-event header/metadata when configured.
- **Transport Security Limitations:** Plain TCP NDJSON is unencrypted and intended **only** for loopback (`127.0.0.1`), local QEMU user-mode networking (`hostfwd`), or isolated lab LANs. For untrusted networks, tunnel TCP over SSH (`ssh -L`) or terminate TLS via a reverse proxy (`stunnel` / mTLS).

### 1.2 Transport Abstraction
All ingestion passes through `TelemetryTransport` so future QNX transports (e.g., TLS socket, serial UART SLIP/COBS framing, or QNX PPS/shared-memory bridge) decode into the exact same `TelemetryEvent` schema.

---

## 2. Canonical Event Schema (`schema_version: "1.0"`)

Every telemetry record MUST be a JSON object with the following fields:

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `schema_version` | `string` | Yes | Semantic version `"1.0"` (`1.x` accepted with backward-compatible defaults; unsupported major versions rejected). |
| `event_id` | `string` | Yes | Unique per-source event identifier (UUID or deterministic monotonic sequence ID, max 128 chars). |
| `sequence_num` | `integer >= 0` | No | Per-source monotonically increasing sequence number for gap & out-of-order detection. |
| `timestamp_monotonic_ns` | `integer > 0` | Yes | Target `CLOCK_MONOTONIC` timestamp in nanoseconds. |
| `timestamp_wall_utc` | `string \| null` | No | Optional ISO-8601 UTC timestamp for human correlation only (never used for timing math). |
| `source_id` | `string` | Yes | Stable identifier of the emitting node/agent (e.g., `"qnx-qemu-x86_64-01"` or `"sim-scenario-c"`). |
| `source_kind` | `string` | Yes | Strictly `"qnx_target"` or `"synthetic"`. Never omitted; prevents provenance spoofing. |
| `process_id` | `integer >= 0` | Yes | OS PID (`0` only when system-wide event without process scope). |
| `thread_id` | `integer >= 0` | Yes | OS TID (`0` when process-wide or system-wide). |
| `event_type` | `string` | Yes | Enumerated event type (Section 3). |
| `task_name` | `string` | Yes | Logical task/component name (e.g., `"sensor_pipeline"` or `"system"`). |
| `measurement` | `number \| null` | Yes | Primary scalar metric value (`null` explicitly denotes unavailable metric). |
| `measurement_unit` | `string` | Yes | Canonical unit (`"ns"`, `"us"`, `"ms"`, `"bytes"`, `"percent"`, `"count"`, `"bool"`, `"none"`). |
| `severity` | `string` | Yes | One of `"info"`, `"warning"`, `"anomaly"`, `"critical"`. |
| `metadata` | `object` | Yes | Structured event-specific attributes (`{}` if none). |

---

## 3. Event Types & `metadata` Contracts

### 3.1 `task_activation`
Emitted once per completed job $k$ of a monitored task $\tau_i$.
- `measurement`: `response_time_ns` (or execution duration if release unavailable; `measurement_unit: "ns"`).
- Required `metadata` keys:
  - `activation_id` (`int >= 0`)
  - `release_ns` (`int > 0`)
  - `start_ns` (`int > 0`)
  - `completion_ns` (`int > 0`)
  - `period_ns` (`int > 0 | null`)
  - `nominal_release_ns` (`int > 0 | null`)
  - `relative_deadline_ns` (`int > 0`)
  - `execution_budget_ns` (`int > 0 | null`)
  - `cpu_time_ns` (`int >= 0 | null`) — `null` when `CLOCK_THREAD_CPUTIME_ID` / `/proc` delta unavailable
  - `priority` (`int | null`)
  - `sched_policy` (`string | null`, e.g., `"SCHED_FIFO"`, `"SCHED_RR"`, `"SCHED_OTHER"`, or `null`)
  - `cpu_core` (`int | null`)

### 3.2 `deadline_violation`
Emitted when $f_{i,k} > r_{i,k} + D_i$ (confirmed deterministic miss).
- `measurement`: `overrun_ns` ($R_{i,k} - D_i$, `measurement_unit: "ns"`).
- `severity`: `"critical"` (or `"warning"` if soft-deadline policy configured).
- `metadata`: includes `activation_id`, `response_time_ns`, `execution_duration_ns`, `scheduling_latency_ns`, `relative_deadline_ns`, `consecutive_misses`.

### 3.3 `execution_overrun`
Emitted when execution duration exceeds `execution_budget_ns` ($E_{i,k} > C^{\text{budget}}_i$).
- `measurement`: `budget_overrun_ns` (`measurement_unit: "ns"`).

### 3.4 `cpu_sample` / `memory_sample`
- `cpu_sample`: `measurement` = CPU utilization `0.0..100.0` (`"percent"`) or `null` if unsupported.
- `memory_sample`: `measurement` = resident / mapped bytes (`"bytes"`) or `null` if unsupported; `metadata` may include `rss_bytes`, `vm_size_bytes`, `system_free_bytes`, `system_total_bytes`.

### 3.5 `process_snapshot` / `thread_snapshot`
Periodic inventory snapshot from `ProcessMonitor` / `ThreadMonitor` (unknown fields MUST be `null`, never fabricated):
- `metadata`: `pid`, `tid`, `name`, `state`, `priority`, `sched_policy`, `cpu_time_ns`, `rss_bytes`, `num_threads`.

### 3.6 `scheduling_sample`
Captures scheduling latency / dispatch delay (`measurement_unit: "ns"`).

### 3.7 `agent_heartbeat` / `agent_error` / `connection_event`
- `agent_heartbeat`: reports `agent_cpu_percent`, `agent_rss_bytes`, `ring_buffer_occupancy`, `dropped_events`, `clock_source`, `target_os`, `target_arch`, `qnx_version` (all nullable if unavailable).
- `agent_error`: non-fatal internal error on target (e.g., `/proc` permission denied, socket backpressure drop).
- `connection_event`: transport connect/disconnect/auth handshake or host-detected telemetry interruption.

---

## 4. Schema Validation & Evolution Rules

1. **Unknown Major Version:** Reject `schema_version` not starting with `"1."`.
2. **Minor Compatibility (`1.1`, `1.2`):** Unknown keys inside `metadata` are preserved (bounded depth `<= 4`, bounded key count `<= 64`) so older collectors do not break on newer metadata fields.
3. **NaN / Infinity Rejection:** JSON `NaN`, `Infinity`, `-Infinity` are rejected at parse time (`allow_nan=False`).
4. **Deduplication:** Duplicate `(source_id, event_id)` pairs are detected, logged in collector metrics (`duplicate_event_count`), and NOT double-counted in deadline or anomaly statistics.
5. **Out-of-Order Events:** Events arriving with `timestamp_monotonic_ns` older than the latest observed timestamp for that `source_id` are tagged `out_of_order=True`, persisted at their true timestamp, and analyzed in chronological order rather than dropped (unless older than retention).
6. **Backward-Clock Jumps on Activation Timestamps:** Violated timing invariants ($s < r$ or $f < s$) are quarantined/flagged as `clock_measurement_error` and never coerced into valid latency numbers.
