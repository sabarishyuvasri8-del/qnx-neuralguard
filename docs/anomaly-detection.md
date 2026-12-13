# QNX NeuralGuard — Explainable Anomaly Detection & Diagnostics Design

## 1. Philosophy

- **Monitoring First, AI Advisory Second:** Deadline violations (`R_k > D`) and budget overruns (`E_k > C_budget`) are deterministic facts, never probabilistic guesses.
- **No Unexplained Black-Box Alerts:** Every emitted anomaly includes:
  - `anomaly_id`, `detected_at_ns`, `source_id`, `process_id`, `thread_id`, `task_name`
  - `metric_name`, `observed_value`, `expected_baseline`, `deviation_magnitude`, `unit`
  - `severity`, `algorithm`, `confidence` (`0.0..1.0` statistical evidence score), `evidence` (window sample count, baseline stats, z-score / slope / p-value proxy), `supporting_event_ids`, and `investigation_steps`.
- **Distinct Language:** Statistical anomalies indicate *unusual deviation from historical baseline*; they are explicitly distinguished from *confirmed deadline violations*.

---

## 2. Implemented Detection Algorithms (Host Engine)

### 2.1 Rolling Baseline & Z-Score (`rolling_zscore`)
- Maintains a baseline window (configurable, default `W = 30` prior valid observations, min warmup `10`) excluding confirmed anomalies where configured.
- Computes $\mu$, sample standard deviation $s$, and $z = \frac{x - \mu}{\max(s, \epsilon_{\text{floor}})}$.
- Minimum floor $\epsilon_{\text{floor}}$ avoids false alarms when a synthetic/periodic task has near-zero baseline jitter (e.g., $\sigma \approx 0$).
- Triggers warning at $|z| \ge 3.0$ (with relative change $\ge 15\%$) and high/critical severity at $|z| \ge 5.0$.

### 2.2 Robust Median & MAD Outlier (`mad_robust`)
- Uses median $m = \text{median}(X)$ and $\text{MAD} = \text{median}(|X - m|)$.
- Modified Z-score:
  $$M_i = \frac{0.6745 \cdot (x - m)}{\max(\text{MAD}, \epsilon_{\text{floor}})}$$
- Resistant to isolated spikes corrupting the baseline mean/std.

### 2.3 EWMA Step/Drift Detector (`ewma_drift`)
- Smooths recent values with $\alpha = 0.25$: $E_t = \alpha x_t + (1 - \alpha) E_{t-1}$.
- Compares sustained smoothed mean $E_t$ against historical baseline $\mu_0 \pm k \cdot s_0 / \sqrt{n_{\text{eff}}}$, catching gradual degradation (Scenario D) before catastrophic deadline misses occur.

### 2.4 Consecutive Deadline Miss Escalator (`deadline_escalation`)
- Tracks consecutive deadline violations per `(source_id, task_name)` and rolling miss rate in the last $K$ activations.
- Escalates from single transient miss (`warning`) to sustained deadline failure (`critical`, e.g., `>= 3` consecutive misses or `>= 20%` miss ratio over last `20` activations).

### 2.5 Resource Growth Linear Trend (`linear_trend_growth`)
- Applies ordinary least squares (OLS) slope over a sliding window of `memory_sample` (`bytes`) or `cpu_sample` (`percent`).
- Reports slope (`bytes/sec` or `%/sec`), $R^2$ goodness-of-fit, total net delta over the window, and minimum relative growth threshold to prevent noise triggers.

### 2.6 Telemetry Interruption Watchdog (`telemetry_gap`)
- Tracks monotonic and wall-clock heartbeat silence per connected source (`timeout_sec`, e.g., `5.0` s) plus `sequence_num` discontinuities.
- Emits `telemetry_interruption` anomaly + `connection_event` warning when an active source goes silent.

### 2.7 Multivariate Isolation Forest (`isolation_forest`, Optional ML)
- Uses `scikit-learn` `IsolationForest` over normalized per-activation feature vectors `[execution_duration_ns, scheduling_latency_ns, response_time_ns, abs_release_jitter_ns]` after baseline warmup (`N >= 40`).
- **Rule:** Only enabled when sufficient baseline samples exist; catches unusual *combinations* of individually borderline metrics (e.g., simultaneous elevation of scheduling latency + jitter + execution duration) and outputs per-feature z-score attribution so the operator sees *which* features drove the outlier score.
- Does **not** require GPU or JAX.

### 2.8 Optional JAX Offline Experimentation
- `host-engine` core never imports or requires `jax`. An optional offline module may be added later strictly for batch hyperparameter experiments if desired.

---

## 3. Non-Generative Explainable Diagnostic Engine

Given an anomaly, deadline violation, or task summary, `DiagnosticEngine` deterministically synthesizes:
1. **Plain-Language Event Summary:** Exact task name, observed value + unit, baseline/deadline comparison, and overrun/deviation delta (e.g., `"Task sensor_pipeline exceeded its configured relative deadline of 4.00 ms with response time 5.80 ms (overrun +1.80 ms). Execution duration was 5.45 ms and scheduling latency was 0.35 ms."`).
2. **Causal Attribution Decomposition:**
   - Separates **compute/execution growth** ($\Delta E^{\text{wall}}$) from **scheduling/contention delay** ($\Delta L^{\text{sched}}$) and **release timer jitter** ($\Delta j^{\text{rel}}$).
   - Correlates concurrent `cpu_sample`, `memory_sample`, and `agent_heartbeat` pressure in the same time window.
3. **Ranked Hypotheses with Confidence & Uncertainty:**
   - Every hypothesis explicitly lists supporting metric evidence and what additional telemetry would confirm/falsify it (e.g., if `cpu_time_ns` is `null`, explicitly states: `"Thread CPU time is unavailable; cannot separate pure compute growth from mid-execution preemption."`).
4. **Safe, Advisory Investigation Steps:** Actionable debugging procedures (`pidin`, tracelogger, mutex/IPC contention inspection, priority/CPU affinity check) with **zero** autonomous mutations.
