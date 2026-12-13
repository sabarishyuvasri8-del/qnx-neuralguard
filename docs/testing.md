# QNX NeuralGuard — Testing Strategy & Verification Plan

## 1. Testing Layers

1. **Mathematical & Property-Based Tests (`hypothesis`):**
   - Verify exact timing identities across randomized valid monotonic tuples $(r, s, f, T, D, C^{\text{budget}})$:
     - $R = L^{\text{sched}} + E^{\text{wall}}$
     - $R \ge E^{\text{wall}} \ge 0$ and $R \ge L^{\text{sched}} \ge 0$
     - $S = D - R$ (`S >= 0` iff `status == "met"`, `S < 0` iff `status == "missed"`)
     - Execution budget overrun independent from deadline miss when $C^{\text{budget}} < D$
     - Sample mean, min, max, Welford variance/std invariants (e.g., constant series $\implies \sigma = 0$; scale equivariance)
   - Fuzz invalid/inverted timestamps ($s < r$, $f < s$, negative values) to verify rejection/flagging as `clock_measurement_error`.
2. **Protocol & Collector Edge-Case Tests (`pytest`):**
   - Valid `v1.0` & backward-compatible `v1.1` payloads
   - Unsupported schema major version (`2.0`)
   - Oversized frames (`> 65536` bytes), invalid UTF-8, `NaN`/`Infinity`, missing required fields
   - Duplicate `(source_id, event_id)` deduplication
   - Out-of-order monotonic events
   - Backward clock jumps across consecutive events from same source
   - Sudden socket disconnection & telemetry gap timeout detection
   - High-volume burst ingestion performance & bounded memory
3. **Anomaly Detector & Diagnostic Engine Tests (`pytest`):**
   - Baseline warmup gating (no false positives before warmup)
   - Rolling Z-score, MAD outlier, EWMA drift, consecutive deadline escalation, memory linear growth, multivariate Isolation Forest
   - Explainability invariants: every anomaly references actual `event_id`s, observed value, baseline, unit, and non-zero evidence
   - Diagnostic invariants: separates scheduling contention from execution growth, reports explicit uncertainty when `cpu_time_ns` is unavailable, never labels hypotheses as confirmed root causes
4. **Required Synthetic Scenarios A–H Integration Tests:**
   - **Scenario A (Normal):** Stable periodic execution, 0 misses, 0 anomalies.
   - **Scenario B (Execution Overrun):** Execution exceeds budget (e.g., 4 ms -> 5.8 ms) -> overrun + anomaly + explanation.
   - **Scenario C (Deadline Miss):** Response time exceeds relative deadline -> confirmed deadline violation + consecutive miss tracking.
   - **Scenario D (Gradual Degradation):** Linear/stepped execution drift -> EWMA/Z-score anomaly prior to/alongside violations.
   - **Scenario E (Memory Growth):** Monotonic RSS climb -> linear growth anomaly.
   - **Scenario F (Telemetry Interruption):** Stream halts -> telemetry interruption alert + offline source state.
   - **Scenario G (CPU Contention):** Execution time stays near baseline while scheduling latency spikes -> response time deadline miss attributed to scheduling delay rather than compute growth!
   - **Scenario H (Recovery):** Workload stabilizes back to baseline -> active alerts resolve / recovery reflected in metrics.
5. **Frontend Build & Component/Logic Tests (`npm test` / TypeScript check):**
   - `tsc --noEmit` & `vite build`
   - Unit tests for formatting, unavailable states, and telemetry source badges (`DEMO MODE / SYNTHETIC` vs `QNX TARGET`).
6. **QNX 8.0 Target Verification (Milestone 4 & 5 — Pending SDP 8.0):**
   - Cross-compilation with `qcc` on officially supported x86-64 Linux host, QEMU boot, real QNX target telemetry capture, and overhead measurement.
