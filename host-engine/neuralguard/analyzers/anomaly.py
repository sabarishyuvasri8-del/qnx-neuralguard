"""Explainable anomaly detection engine for real-time telemetry.

Supports:
  1. Rolling Z-score & Robust MAD outlier detection (execution, response, scheduling, CPU)
  2. EWMA step/drift detection (gradual degradation)
  3. Variance inflation detection (excessive execution-time jitter)
  4. Consecutive deadline miss escalation
  5. Resource linear-trend growth detection (memory leaks / steady climbs)
  6. Telemetry interruption & sequence gap detection
  7. Repeated task/agent error detection
  8. Optional multivariate Isolation Forest over joint timing features

Statistical anomalies never overwrite or replace confirmed deadline violations,
and never modify QNX target scheduling or task execution.
"""

from __future__ import annotations

import math
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Any

import numpy as np
from sklearn.ensemble import IsolationForest

from ..config import ThresholdConfig
from ..protocols.schema import TelemetryEvent
from .deadline import DeadlineEvaluation, compute_median_and_mad


@dataclass(slots=True)
class AnomalyRecord:
    """Structured explainable anomaly output."""

    anomaly_id: str
    detected_at_ns: int
    source_id: str
    source_kind: str
    process_id: int
    thread_id: int
    task_name: str
    metric_name: str
    observed_value: float
    expected_baseline: float
    deviation_magnitude: float
    unit: str
    severity: str  # "warning" | "anomaly" | "critical"
    algorithm: str
    confidence: float
    evidence: dict[str, Any]
    supporting_event_ids: list[str]
    investigation_steps: list[str]
    resolved: bool = False
    resolved_at_ns: int | None = None


@dataclass
class _MetricSeries:
    baseline: deque[tuple[str, float]] = field(default_factory=lambda: deque(maxlen=60))
    recent: deque[tuple[str, float]] = field(default_factory=lambda: deque(maxlen=30))
    ewma: float | None = None
    recovery_streak: int = 0
    baseline_std_ref: float | None = None
    event_count: int = 0


@dataclass
class _TimedResourceSeries:
    points: deque[tuple[str, int, float]] = field(default_factory=lambda: deque(maxlen=60))
    baseline: deque[tuple[str, float]] = field(default_factory=lambda: deque(maxlen=60))
    recovery_streak: int = 0


@dataclass
class _MultivariateBuffer:
    baseline_vectors: list[list[float]] = field(default_factory=list)
    baseline_event_ids: list[str] = field(default_factory=list)
    model: IsolationForest | None = None
    active_mask: np.ndarray | None = None
    feature_means: np.ndarray | None = None
    feature_stds: np.ndarray | None = None
    trained_size: int = 0


class AnomalyDetectionEngine:
    """Modular explainable anomaly detection over telemetry and timing evaluations."""

    def __init__(self, thresholds: ThresholdConfig | None = None) -> None:
        self.cfg = thresholds or ThresholdConfig()
        self._metric_series: dict[tuple[str, str, str], _MetricSeries] = {}
        self._resource_series: dict[tuple[str, str, str], _TimedResourceSeries] = {}
        self._multivariate: dict[tuple[str, str], _MultivariateBuffer] = {}
        self._error_history: dict[tuple[str, str], deque[tuple[str, int]]] = {}
        self._active_anomalies: dict[tuple[str, str, str], AnomalyRecord] = {}
        self._resolved_events: list[AnomalyRecord] = []

    def update_thresholds(self, thresholds: ThresholdConfig) -> None:
        self.cfg = thresholds

    def get_active_anomalies(self, source_id: str | None = None) -> list[AnomalyRecord]:
        items = [
            rec
            for rec in self._active_anomalies.values()
            if not rec.resolved and (source_id is None or rec.source_id == source_id)
        ]
        items.sort(key=lambda r: r.detected_at_ns, reverse=True)
        return items

    def evaluate_activation(
        self,
        event: TelemetryEvent,
        evaluation: DeadlineEvaluation,
    ) -> tuple[list[AnomalyRecord], list[AnomalyRecord]]:
        """Inspect a valid DeadlineEvaluation and return (new_anomalies, resolved_anomalies)."""
        if not evaluation.valid:
            return [], []

        emitted: list[AnomalyRecord] = []
        resolved: list[AnomalyRecord] = []

        # 1. Execution duration spikes, MAD outliers, EWMA drift, and variance inflation
        if evaluation.execution_duration_ns is not None:
            a, r = self._check_univariate_metric(
                event=event,
                metric_name="execution_duration_ns",
                value=float(evaluation.execution_duration_ns),
                unit="ns",
                floor=max(50_000.0, float(evaluation.relative_deadline_ns) * 0.02),
                steps=[
                    f"Inspect workload changes or loop iterations inside task '{event.task_name}'.",
                    "Check mutex/semaphore wait states or synchronous MsgSend IPC delays.",
                    "Compare Thread CPU time (cpu_time_ns) vs wall execution duration to check for preemption.",
                ],
            )
            emitted.extend(a)
            resolved.extend(r)

        # 2. Response time degradation
        if evaluation.response_time_ns is not None:
            a, r = self._check_univariate_metric(
                event=event,
                metric_name="response_time_ns",
                value=float(evaluation.response_time_ns),
                unit="ns",
                floor=max(50_000.0, float(evaluation.relative_deadline_ns) * 0.02),
                steps=[
                    f"Decompose response time into scheduling latency vs execution duration for '{event.task_name}'.",
                    "Check for higher-priority ready threads or interrupt storms delaying completion.",
                ],
            )
            emitted.extend(a)
            resolved.extend(r)

        # 3. Scheduling latency / dispatch delay
        if evaluation.scheduling_latency_ns is not None:
            a, r = self._check_univariate_metric(
                event=event,
                metric_name="scheduling_latency_ns",
                value=float(evaluation.scheduling_latency_ns),
                unit="ns",
                floor=30_000.0,
                steps=[
                    f"Verify priority and scheduling policy (FIFO/RR) of '{event.task_name}'.",
                    "Inspect concurrent CPU-bound threads causing ready-queue contention.",
                    "Check priority inversion across shared mutexes or QNX resource managers.",
                ],
            )
            emitted.extend(a)
            resolved.extend(r)

        # 4. Consecutive deadline miss escalation
        if not evaluation.deadline_met:
            if evaluation.consecutive_misses >= self.cfg.consecutive_miss_critical:
                rec = self._upsert_active_anomaly(
                    key=(event.source_id, event.task_name, "consecutive_deadline_misses"),
                    detected_at_ns=event.timestamp_monotonic_ns,
                    event=event,
                    metric_name="consecutive_deadline_misses",
                    observed_value=float(evaluation.consecutive_misses),
                    expected_baseline=0.0,
                    deviation_magnitude=float(evaluation.consecutive_misses),
                    unit="count",
                    severity="critical",
                    algorithm="deadline_escalation",
                    confidence=0.99,
                    evidence={
                        "consecutive_misses": evaluation.consecutive_misses,
                        "last_overrun_ns": evaluation.deadline_overrun_ns,
                        "relative_deadline_ns": evaluation.relative_deadline_ns,
                        "threshold_consecutive": self.cfg.consecutive_miss_critical,
                    },
                    supporting_event_ids=[event.event_id],
                    investigation_steps=[
                        f"Task '{event.task_name}' has missed {evaluation.consecutive_misses} consecutive deadlines.",
                        "Verify whether overrun stems from execution growth or scheduling contention.",
                        "Review thread priority assignment, CPU affinity, and period feasibility.",
                    ],
                )
                emitted.append(rec)
        else:
            rec = self._maybe_resolve_key(
                (event.source_id, event.task_name, "consecutive_deadline_misses"),
                event.timestamp_monotonic_ns,
            )
            if rec is not None:
                resolved.append(rec)

        # 5. Optional multivariate Isolation Forest (joint unusual combinations)
        if self.cfg.enable_isolation_forest:
            mv = self._check_multivariate(event, evaluation)
            if mv is not None:
                emitted.append(mv)

        return emitted, resolved

    def evaluate_event(
        self, event: TelemetryEvent
    ) -> tuple[list[AnomalyRecord], list[AnomalyRecord]]:
        """Inspect non-activation events (cpu, memory, agent_error)."""
        emitted: list[AnomalyRecord] = []
        resolved: list[AnomalyRecord] = []

        if event.event_type == "cpu_sample" and event.measurement is not None:
            a, r = self._check_univariate_metric(
                event=event,
                metric_name="cpu_utilization_percent",
                value=float(event.measurement),
                unit="percent",
                floor=3.0,
                steps=[
                    "List top CPU-consuming processes and threads on target.",
                    "Check for busy-wait loops or runaway background threads.",
                ],
            )
            emitted.extend(a)
            resolved.extend(r)

        elif event.event_type == "memory_sample" and event.measurement is not None:
            a, r = self._check_memory_growth(event)
            emitted.extend(a)
            resolved.extend(r)

        elif event.event_type == "agent_error":
            key = (event.source_id, event.task_name)
            hist = self._error_history.setdefault(key, deque(maxlen=20))
            hist.append((event.event_id, event.timestamp_monotonic_ns))
            recent_errors = [
                eid
                for eid, ts in hist
                if (event.timestamp_monotonic_ns - ts) <= 30_000_000_000
            ]
            if len(recent_errors) >= 3:
                rec = self._upsert_active_anomaly(
                    key=(event.source_id, event.task_name, "repeated_task_errors"),
                    detected_at_ns=event.timestamp_monotonic_ns,
                    event=event,
                    metric_name="repeated_task_errors",
                    observed_value=float(len(recent_errors)),
                    expected_baseline=0.0,
                    deviation_magnitude=float(len(recent_errors)),
                    unit="count",
                    severity="critical",
                    algorithm="repeated_failure_window",
                    confidence=0.95,
                    evidence={
                        "errors_in_30s": len(recent_errors),
                        "last_error_detail": event.metadata.get("error", "unspecified"),
                    },
                    supporting_event_ids=recent_errors[-5:],
                    investigation_steps=[
                        "Inspect target agent_error metadata and stderr/slog2 logs.",
                        "Verify ring-buffer sizing, socket backpressure, and /proc permissions.",
                    ],
                )
                emitted.append(rec)

        return emitted, resolved

    def report_telemetry_gap(
        self,
        *,
        source_id: str,
        source_kind: str,
        detected_at_ns: int,
        silence_sec: float,
        last_event_id: str | None,
    ) -> AnomalyRecord:
        """Emit an explainable anomaly when an active source stops sending telemetry."""
        dummy_event = TelemetryEvent(
            schema_version="1.0",
            event_id=f"gap-{uuid.uuid4().hex[:12]}",
            timestamp_monotonic_ns=max(1, detected_at_ns),
            source_id=source_id,
            source_kind="synthetic" if source_kind == "synthetic" else "qnx_target",
            process_id=0,
            thread_id=0,
            event_type="connection_event",
            task_name="telemetry_link",
            measurement=silence_sec,
            measurement_unit="count",
            severity="critical",
            metadata={"silence_sec": silence_sec},
        )
        return self._upsert_active_anomaly(
            key=(source_id, "telemetry_link", "telemetry_interruption"),
            detected_at_ns=max(1, detected_at_ns),
            event=dummy_event,
            metric_name="telemetry_interruption_sec",
            observed_value=round(silence_sec, 3),
            expected_baseline=1.0,
            deviation_magnitude=round(max(0.0, silence_sec - self.cfg.telemetry_gap_timeout_sec), 3),
            unit="count",
            severity="critical",
            algorithm="telemetry_gap_watchdog",
            confidence=0.98,
            evidence={
                "silence_seconds": round(silence_sec, 3),
                "timeout_threshold_seconds": self.cfg.telemetry_gap_timeout_sec,
                "last_seen_event_id": last_event_id,
            },
            supporting_event_ids=[last_event_id] if last_event_id else [],
            investigation_steps=[
                f"Verify network connectivity between host collector and source '{source_id}'.",
                "Check whether the QNX agent process exited, hung, or hit socket send timeouts.",
                "Inspect QEMU port forwarding or target firewall state.",
            ],
        )

    def resolve_telemetry_gap(self, source_id: str, resumed_at_ns: int) -> AnomalyRecord | None:
        return self._maybe_resolve_key(
            (source_id, "telemetry_link", "telemetry_interruption"), resumed_at_ns
        )

    def _check_univariate_metric(
        self,
        *,
        event: TelemetryEvent,
        metric_name: str,
        value: float,
        unit: str,
        floor: float,
        steps: list[str],
    ) -> tuple[list[AnomalyRecord], list[AnomalyRecord]]:
        key = (event.source_id, event.task_name, metric_name)
        series = self._metric_series.get(key)
        if series is None:
            series = _MetricSeries(
                baseline=deque(maxlen=self.cfg.rolling_window),
                recent=deque(maxlen=self.cfg.rolling_window),
            )
            self._metric_series[key] = series

        series.event_count += 1
        series.recent.append((event.event_id, value))

        if len(series.baseline) < self.cfg.warmup_samples:
            series.baseline.append((event.event_id, value))
            series.ewma = value if series.ewma is None else (
                self.cfg.ewma_alpha * value + (1.0 - self.cfg.ewma_alpha) * series.ewma
            )
            if len(series.baseline) == self.cfg.warmup_samples:
                vals = [v for _, v in series.baseline]
                mean_b = sum(vals) / len(vals)
                var_b = sum((v - mean_b) ** 2 for v in vals) / max(1, len(vals) - 1)
                series.baseline_std_ref = math.sqrt(var_b)
            return [], []

        base_vals = [v for _, v in series.baseline]
        base_ids = [eid for eid, _ in series.baseline]
        n = len(base_vals)
        mean_b = sum(base_vals) / n
        var_b = sum((v - mean_b) ** 2 for v in base_vals) / max(1, n - 1)
        std_b = math.sqrt(var_b)
        eff_std = max(std_b, floor)

        med_b, mad_b = compute_median_and_mad(base_vals)
        eff_mad = max(mad_b, floor * 0.6745)

        z_score = (value - mean_b) / eff_std
        mod_z = 0.6745 * (value - med_b) / eff_mad
        rel_change = abs(value - mean_b) / max(abs(mean_b), floor)

        prev_ewma = series.ewma if series.ewma is not None else mean_b
        ewma = self.cfg.ewma_alpha * value + (1.0 - self.cfg.ewma_alpha) * prev_ewma
        series.ewma = ewma

        # Variance inflation check over recent half-window vs initial baseline std
        recent_vals = [v for _, v in list(series.recent)[-self.cfg.warmup_samples :]]
        r_mean = sum(recent_vals) / len(recent_vals)
        r_std = math.sqrt(
            sum((v - r_mean) ** 2 for v in recent_vals) / max(1, len(recent_vals) - 1)
        )
        ref_std = max(series.baseline_std_ref or std_b, floor)
        variance_ratio = r_std / ref_std

        emitted: list[AnomalyRecord] = []
        resolved: list[AnomalyRecord] = []

        # Point spike / step shift: Z-score or robust MAD outlier (upward or large shift)
        is_point_anomaly = (
            (z_score >= self.cfg.zscore_warning or mod_z >= self.cfg.mad_warning)
            and rel_change >= self.cfg.min_relative_change
        )

        # Gradual drift via EWMA
        ewma_se = eff_std * math.sqrt(self.cfg.ewma_alpha / (2.0 - self.cfg.ewma_alpha))
        ewma_z = (ewma - mean_b) / max(ewma_se, floor * 0.5)
        is_ewma_drift = (
            ewma_z >= self.cfg.ewma_drift_z
            and abs(ewma - mean_b) / max(abs(mean_b), floor) >= self.cfg.min_relative_change * 0.8
        )

        # Excessive execution-time variation (jitter / bimodal spread)
        is_variance_anomaly = (
            metric_name == "execution_duration_ns"
            and len(recent_vals) >= self.cfg.warmup_samples
            and variance_ratio >= 3.0
            and r_std >= floor
        )

        if is_point_anomaly or is_ewma_drift:
            series.recovery_streak = 0
            if z_score >= self.cfg.zscore_critical or mod_z >= self.cfg.mad_critical:
                severity = "critical"
            elif is_point_anomaly:
                severity = "anomaly"
            else:
                severity = "warning"

            if is_point_anomaly and mod_z > z_score:
                algo = "mad_robust"
                score_val = mod_z
            elif is_point_anomaly:
                algo = "rolling_zscore"
                score_val = z_score
            else:
                algo = "ewma_drift"
                score_val = ewma_z

            confidence = min(0.99, round(0.50 + 0.12 * min(score_val, 4.0), 3))
            rec = self._upsert_active_anomaly(
                key=key,
                detected_at_ns=event.timestamp_monotonic_ns,
                event=event,
                metric_name=metric_name,
                observed_value=round(value, 2),
                expected_baseline=round(mean_b, 2),
                deviation_magnitude=round(value - mean_b, 2),
                unit=unit,
                severity=severity,
                algorithm=algo,
                confidence=confidence,
                evidence={
                    "baseline_mean": round(mean_b, 2),
                    "baseline_std": round(std_b, 2),
                    "baseline_median": round(med_b, 2),
                    "baseline_mad": round(mad_b, 2),
                    "baseline_samples": n,
                    "z_score": round(z_score, 3),
                    "modified_z_score": round(mod_z, 3),
                    "ewma_value": round(ewma, 2),
                    "ewma_z": round(ewma_z, 3),
                    "relative_change_pct": round(rel_change * 100.0, 2),
                },
                supporting_event_ids=base_ids[-3:] + [event.event_id],
                investigation_steps=steps,
            )
            emitted.append(rec)
        else:
            # Normal observation: update clean baseline and evaluate recovery
            series.baseline.append((event.event_id, value))
            if abs(z_score) < 1.8 and abs(ewma_z) < 2.0:
                series.recovery_streak += 1
                if series.recovery_streak >= 4:
                    rec = self._maybe_resolve_key(key, event.timestamp_monotonic_ns)
                    if rec is not None:
                        resolved.append(rec)

        if is_variance_anomaly:
            var_key = (event.source_id, event.task_name, f"{metric_name}_variation")
            rec = self._upsert_active_anomaly(
                key=var_key,
                detected_at_ns=event.timestamp_monotonic_ns,
                event=event,
                metric_name=f"{metric_name}_stddev",
                observed_value=round(r_std, 2),
                expected_baseline=round(ref_std, 2),
                deviation_magnitude=round(r_std - ref_std, 2),
                unit=unit,
                severity="warning",
                algorithm="variance_inflation",
                confidence=min(0.95, round(0.55 + 0.08 * min(variance_ratio, 5.0), 3)),
                evidence={
                    "recent_std": round(r_std, 2),
                    "baseline_std_ref": round(ref_std, 2),
                    "variance_ratio": round(variance_ratio, 2),
                    "window_samples": len(recent_vals),
                },
                supporting_event_ids=[eid for eid, _ in list(series.recent)[-5:]],
                investigation_steps=[
                    f"Investigate bimodal execution paths or cache/lock contention causing erratic runtime on '{event.task_name}'.",
                    "Inspect p95/p99 vs median execution times in Deadline Observatory.",
                ],
            )
            emitted.append(rec)
        elif metric_name == "execution_duration_ns" and variance_ratio < 1.8:
            rec = self._maybe_resolve_key(
                (event.source_id, event.task_name, f"{metric_name}_variation"),
                event.timestamp_monotonic_ns,
            )
            if rec is not None:
                resolved.append(rec)

        return emitted, resolved

    def _check_memory_growth(
        self, event: TelemetryEvent
    ) -> tuple[list[AnomalyRecord], list[AnomalyRecord]]:
        assert event.measurement is not None
        key = (event.source_id, event.task_name, "memory_bytes")
        series = self._resource_series.get(key)
        if series is None:
            series = _TimedResourceSeries(
                points=deque(maxlen=max(self.cfg.memory_growth_window, 20)),
                baseline=deque(maxlen=self.cfg.rolling_window),
            )
            self._resource_series[key] = series

        val = float(event.measurement)
        series.points.append((event.event_id, event.timestamp_monotonic_ns, val))
        if len(series.baseline) < 5:
            series.baseline.append((event.event_id, val))

        if len(series.points) < self.cfg.memory_growth_window:
            return [], []

        window = list(series.points)[-self.cfg.memory_growth_window :]
        t0 = window[0][1]
        xs = np.array([(ts - t0) / 1e9 for _, ts, _ in window], dtype=np.float64)
        ys = np.array([v for _, _, v in window], dtype=np.float64)

        span_sec = float(xs[-1] - xs[0])
        if span_sec <= 0.1:
            return [], []

        x_mean = float(np.mean(xs))
        y_mean = float(np.mean(ys))
        ss_xx = float(np.sum((xs - x_mean) ** 2))
        if ss_xx <= 1e-12:
            return [], []

        slope = float(np.sum((xs - x_mean) * (ys - y_mean)) / ss_xx)
        intercept = y_mean - slope * x_mean
        preds = slope * xs + intercept
        ss_tot = float(np.sum((ys - y_mean) ** 2))
        ss_res = float(np.sum((ys - preds) ** 2))
        r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-9 else 0.0
        net_delta = float(ys[-1] - ys[0])
        base_val = float(series.baseline[0][1])

        if (
            slope >= self.cfg.memory_growth_min_bytes_per_sec
            and r2 >= self.cfg.memory_growth_min_r2
            and net_delta > 0
        ):
            series.recovery_streak = 0
            severity = "critical" if (net_delta / max(base_val, 1.0)) >= 0.5 else "warning"
            rec = self._upsert_active_anomaly(
                key=(event.source_id, event.task_name, "memory_growth"),
                detected_at_ns=event.timestamp_monotonic_ns,
                event=event,
                metric_name="memory_rss_bytes",
                observed_value=round(val, 0),
                expected_baseline=round(base_val, 0),
                deviation_magnitude=round(val - base_val, 0),
                unit="bytes",
                severity=severity,
                algorithm="linear_trend_growth",
                confidence=min(0.98, round(0.5 + 0.45 * r2, 3)),
                evidence={
                    "slope_bytes_per_sec": round(slope, 2),
                    "r_squared": round(r2, 4),
                    "window_net_delta_bytes": round(net_delta, 0),
                    "window_span_sec": round(span_sec, 2),
                    "window_samples": len(window),
                },
                supporting_event_ids=[eid for eid, _, _ in window[-5:]],
                investigation_steps=[
                    f"Inspect heap allocations, buffer pools, or unreleased shmem objects in '{event.task_name}'.",
                    "Check QNX DCMD_PROC_MAPINFO / malloc arena growth across repeated cycles.",
                ],
            )
            return [rec], []

        series.recovery_streak += 1
        if series.recovery_streak >= 3 and slope <= self.cfg.memory_growth_min_bytes_per_sec * 0.2:
            resolved = self._maybe_resolve_key(
                (event.source_id, event.task_name, "memory_growth"),
                event.timestamp_monotonic_ns,
            )
            if resolved is not None:
                return [], [resolved]

        return [], []

    def _check_multivariate(
        self,
        event: TelemetryEvent,
        evaluation: DeadlineEvaluation,
    ) -> AnomalyRecord | None:
        if (
            evaluation.execution_duration_ns is None
            or evaluation.scheduling_latency_ns is None
            or evaluation.response_time_ns is None
        ):
            return None

        vec = [
            float(evaluation.execution_duration_ns),
            float(evaluation.scheduling_latency_ns),
            float(evaluation.response_time_ns),
            float(evaluation.abs_release_jitter_ns or 0),
        ]
        key = (event.source_id, event.task_name)
        buf = self._multivariate.setdefault(key, _MultivariateBuffer())

        warmup = self.cfg.isolation_forest_warmup
        feature_names = [
            "execution_duration_ns",
            "scheduling_latency_ns",
            "response_time_ns",
            "abs_release_jitter_ns",
        ]
        if len(buf.baseline_vectors) < warmup:
            buf.baseline_vectors.append(vec)
            buf.baseline_event_ids.append(event.event_id)
            if len(buf.baseline_vectors) == warmup:
                arr = np.asarray(buf.baseline_vectors, dtype=np.float64)
                stds_raw = np.std(arr, axis=0, ddof=1)
                active_mask = stds_raw > 0.0
                if not np.any(active_mask):
                    return None
                arr_active = arr[:, active_mask]
                means = np.mean(arr_active, axis=0)
                stds = np.maximum(np.std(arr_active, axis=0, ddof=1), 10_000.0)
                scaled = (arr_active - means) / stds
                model = IsolationForest(
                    n_estimators=100,
                    contamination="auto",
                    random_state=42,
                )
                model.fit(scaled)
                buf.model = model
                buf.active_mask = active_mask
                buf.feature_means = means
                buf.feature_stds = stds
                buf.trained_size = len(arr)
            return None

        if (
            buf.model is None
            or buf.active_mask is None
            or buf.feature_means is None
            or buf.feature_stds is None
        ):
            return None

        active_vec = np.asarray(vec, dtype=np.float64)[buf.active_mask]
        scaled_vec = ((active_vec - buf.feature_means) / buf.feature_stds).reshape(1, -1)
        pred = int(buf.model.predict(scaled_vec)[0])
        score = float(buf.model.decision_function(scaled_vec)[0])  # < 0 => outlier
        active_names = [
            name for name, keep in zip(feature_names, buf.active_mask, strict=True) if keep
        ]
        feature_z = {
            name: round(float(scaled_vec[0, idx]), 2)
            for idx, name in enumerate(active_names)
        }
        max_z = max(abs(v) for v in feature_z.values()) if feature_z else 0.0

        # Trigger on strong IsolationForest outlier score (< -0.04) even if individual
        # features sit near normal range (detecting joint off-manifold combinations).
        if pred == -1 and score < -0.04:
            dominant = max(feature_z.items(), key=lambda item: abs(item[1]))[0]
            return self._upsert_active_anomaly(
                key=(event.source_id, event.task_name, "multivariate_profile"),
                detected_at_ns=event.timestamp_monotonic_ns,
                event=event,
                metric_name="multivariate_timing_vector",
                observed_value=round(-score, 4),
                expected_baseline=0.0,
                deviation_magnitude=round(max_z, 2),
                unit="count",
                severity="anomaly",
                algorithm="isolation_forest",
                confidence=min(0.95, round(0.60 + min(abs(score) * 2.0, 0.35), 3)),
                evidence={
                    "decision_score": round(score, 4),
                    "feature_z_scores": feature_z,
                    "dominant_feature": dominant,
                    "trained_baseline_samples": buf.trained_size,
                },
                supporting_event_ids=[event.event_id],
                investigation_steps=[
                    f"Inspect multi-metric shift in '{event.task_name}'; dominant contributor: {dominant}.",
                    "Check correlations between scheduling delay, execution span, and release jitter.",
                ],
            )
        return None

    def _upsert_active_anomaly(
        self,
        *,
        key: tuple[str, str, str],
        detected_at_ns: int,
        event: TelemetryEvent,
        metric_name: str,
        observed_value: float,
        expected_baseline: float,
        deviation_magnitude: float,
        unit: str,
        severity: str,
        algorithm: str,
        confidence: float,
        evidence: dict[str, Any],
        supporting_event_ids: list[str],
        investigation_steps: list[str],
    ) -> AnomalyRecord:
        existing = self._active_anomalies.get(key)
        if existing is not None and not existing.resolved:
            existing.detected_at_ns = detected_at_ns
            existing.observed_value = observed_value
            existing.expected_baseline = expected_baseline
            existing.deviation_magnitude = deviation_magnitude
            existing.severity = severity
            existing.algorithm = algorithm
            existing.confidence = confidence
            existing.evidence = evidence
            for eid in supporting_event_ids:
                if eid not in existing.supporting_event_ids:
                    existing.supporting_event_ids.append(eid)
            existing.supporting_event_ids = existing.supporting_event_ids[-10:]
            return existing

        record = AnomalyRecord(
            anomaly_id=f"anom-{uuid.uuid4().hex[:12]}",
            detected_at_ns=detected_at_ns,
            source_id=event.source_id,
            source_kind=event.source_kind,
            process_id=event.process_id,
            thread_id=event.thread_id,
            task_name=event.task_name,
            metric_name=metric_name,
            observed_value=observed_value,
            expected_baseline=expected_baseline,
            deviation_magnitude=deviation_magnitude,
            unit=unit,
            severity=severity,
            algorithm=algorithm,
            confidence=confidence,
            evidence=evidence,
            supporting_event_ids=list(dict.fromkeys(supporting_event_ids))[-10:],
            investigation_steps=investigation_steps,
            resolved=False,
        )
        self._active_anomalies[key] = record
        return record

    def _maybe_resolve_key(
        self, key: tuple[str, str, str], resolved_at_ns: int
    ) -> AnomalyRecord | None:
        existing = self._active_anomalies.get(key)
        if existing is None or existing.resolved:
            return None
        existing.resolved = True
        existing.resolved_at_ns = resolved_at_ns
        self._resolved_events.append(existing)
        return existing
