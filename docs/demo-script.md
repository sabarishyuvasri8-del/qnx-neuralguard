# QNX NeuralGuard — 3-Minute Competition Demo Script

**Tagline:** *See the failure before it happens. Understand the system before it breaks.*

---

## 0:00–0:20 — Problem & Product Intro
- **Screen:** Interactive Landing Page (`http://127.0.0.1:5173/`).
- **Script:**
  > "Embedded systems often appear healthy at the CPU-average level while individual real-time tasks silently suffer scheduling delays, budget overruns, and missed deadlines. QNX NeuralGuard makes QNX 8.0 timing behavior observable, deterministic, and explainable—without letting AI touch real-time scheduling."
- **Action:** Toggle **Dark / White mode** briefly and move the **Execution duration (C)** slider in the **Interactive Deadline & Jitter Sandbox** from `2.10 ms` (Healthy) to `5.80 ms` (Confirmed deadline miss) to show the exact mathematical boundary ($R = L + C > D$).

## 0:20–0:50 — Architecture & Target Provenance
- **Screen:** Click **Stage 01–04** in the Architecture Pipeline, then click **Load demo showcase** (or connect a live `qnx_target` agent on TCP `:9100`).
- **Script:**
  > "Our C11 target agent uses `CLOCK_MONOTONIC` and bounded lock-free ring buffers (~1 MiB static footprint, 1 µs p50/p99 host core latency) to stream versioned NDJSON frames. Notice the provenance banner: NeuralGuard strictly separates `source_kind=qnx_target` from `source_kind=synthetic`—no fake hardware claims."

## 0:50–1:35 — Deadline Violation & Gantt Observatory
- **Screen:** **Deadline observatory** (`/observatory`), selecting `sensor_pipeline`.
- **Script:**
  > "Here is the release-aligned Gantt timeline. We distinguish execution budget overruns ($E^{\text{wall}} > C^{\text{budget}}$) from confirmed deadline misses ($R > D$). You can inspect each activation's release, start, completion, and slack down to microseconds."

## 1:35–2:15 — Statistical Anomaly Detection & Diagnostic Center
- **Screen:** **Anomaly intelligence** (`/anomalies`) → **Diagnostic center** (`/diagnostics`).
- **Script:**
  > "Independently of the deterministic deadline engine, our statistical analyzer flags rolling Z-score spikes, EWMA drift, and linear memory growth ($R^2 > 0.9$). In the Diagnostic Center, every explanation is traceable to `event_id`s, ranks unconfirmed hypotheses rather than guessing, and exports a shareable Markdown post-mortem in one click."
- **Action:** Click **Export post-mortem (.md)** and **Generate brief** (showing `deterministic_fallback` advisory mode).

## 2:15–2:50 — Overhead, Trace Replay & Safety Boundaries
- **Screen:** **System overview** (`/overview`).
- **Script:**
  > "For verification, engineers can export or replay `.ndjson` incident traces deterministically and inspect measured collector throughput and C11 ring-buffer latency right in the console. AI remains strictly advisory—it can never change thread priorities or scheduling policies."

## 2:50–3:00 — Closing
- **Script:**
  > "QNX NeuralGuard: deterministic RTOS observability, explainable diagnostics, and competition-grade developer tooling. Thank you."
