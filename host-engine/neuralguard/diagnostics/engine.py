"""Non-generative, evidence-traceable diagnostic intelligence engine.

Translates deterministic timing evaluations, deadline violations, and
explainable statistical anomalies into structured engineering diagnoses with
ranked hypotheses, supporting telemetry, and explicit uncertainty bounds.

Safety invariant: Diagnostic output is strictly advisory and never modifies
target scheduling, priorities, processes, or hardware state.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

from ..analyzers.anomaly import AnomalyRecord
from ..analyzers.deadline import DeadlineEvaluation, TaskDeadlineSummary


def _ns_to_ms(ns: float | int | None) -> str:
    if ns is None:
        return "unavailable"
    return f"{ns / 1_000_000.0:.2f} ms"


@dataclass(slots=True)
class DiagnosticHypothesis:
    """Ranked candidate factor supported by observed measurements."""

    rank: int
    title: str
    likelihood: str  # "high" | "moderate" | "low"
    rationale: str
    supporting_metrics: dict[str, Any]
    verification_steps: list[str]
    confirmed_root_cause: bool = False  # Always False for inferential hypotheses


@dataclass(slots=True)
class DiagnosticReport:
    """Complete engineering explanation traceable to telemetry records."""

    diagnostic_id: str
    created_at_ns: int
    source_id: str
    source_kind: str
    task_name: str
    process_id: int
    thread_id: int
    category: str  # "deadline_violation" | "execution_overrun" | "anomaly" | "resource_growth" | "telemetry_gap"
    severity: str
    summary: str
    measurements: dict[str, Any]
    historical_comparison: dict[str, Any]
    hypotheses: list[DiagnosticHypothesis]
    uncertainty_notes: list[str]
    recommended_steps: list[str]
    supporting_event_ids: list[str]
    diagnostic_mode: str = "deterministic"


class DiagnosticEngine:
    """Deterministic diagnostic assistant (zero generative AI required)."""

    def __init__(self, mode: str = "deterministic") -> None:
        self.mode = mode

    def diagnose_deadline_evaluation(
        self,
        evaluation: DeadlineEvaluation,
        summary: TaskDeadlineSummary | None,
        *,
        latest_cpu_pct: float | None = None,
    ) -> DiagnosticReport | None:
        """Generate an explanation when a deadline miss or execution overrun occurs."""
        if not evaluation.valid:
            return DiagnosticReport(
                diagnostic_id=f"diag-{uuid.uuid4().hex[:12]}",
                created_at_ns=evaluation.release_ns or 1,
                source_id=evaluation.source_id,
                source_kind=evaluation.source_kind,
                task_name=evaluation.task_name,
                process_id=evaluation.process_id,
                thread_id=evaluation.thread_id,
                category="clock_measurement_error",
                severity="critical",
                summary=(
                    f"Task '{evaluation.task_name}' reported invalid monotonic timing ordering "
                    f"({evaluation.error_reason}). Sample was excluded from timing aggregates."
                ),
                measurements={
                    "release_ns": evaluation.release_ns,
                    "start_ns": evaluation.start_ns,
                    "completion_ns": evaluation.completion_ns,
                },
                historical_comparison={},
                hypotheses=[
                    DiagnosticHypothesis(
                        rank=1,
                        title="Target monotonic clock corruption or un-synchronized instrumentation timestamps",
                        likelihood="high",
                        rationale="Valid monotonic readings require 0 < release <= start <= completion.",
                        supporting_metrics={"error_reason": evaluation.error_reason},
                        verification_steps=[
                            "Verify CLOCK_MONOTONIC is used consistently rather than CLOCK_REALTIME or unsorted ClockCycles across cores.",
                            "Ensure start and completion timestamps are captured on the same job activation context.",
                        ],
                    )
                ],
                uncertainty_notes=["Timing metrics cannot be trusted for this activation."],
                recommended_steps=[
                    "Audit target instrumentation wrapper around clock_gettime(CLOCK_MONOTONIC).",
                ],
                supporting_event_ids=[evaluation.event_id],
                diagnostic_mode=self.mode,
            )

        if evaluation.deadline_met and not evaluation.execution_overrun:
            return None

        exec_ns = evaluation.execution_duration_ns or 0
        resp_ns = evaluation.response_time_ns or 0
        sched_ns = evaluation.scheduling_latency_ns or 0
        dl_ns = evaluation.relative_deadline_ns
        budget_ns = evaluation.execution_budget_ns

        avg_exec = summary.avg_execution_ns if summary else None
        avg_sched = summary.avg_scheduling_latency_ns if summary else None
        avg_resp = summary.avg_response_ns if summary else None
        valid_count = summary.valid_activations if summary else 1

        if not evaluation.deadline_met:
            category = "deadline_violation"
            severity = "critical"
            overrun_ms = _ns_to_ms(evaluation.deadline_overrun_ns)
            summary_text = (
                f"Task '{evaluation.task_name}' missed its configured relative deadline of "
                f"{_ns_to_ms(dl_ns)}. Observed response time was {_ns_to_ms(resp_ns)} "
                f"(overrun of {overrun_ms}): execution duration {_ns_to_ms(exec_ns)} plus "
                f"scheduling latency {_ns_to_ms(sched_ns)}."
            )
            if budget_ns is not None and evaluation.execution_overrun:
                summary_text += (
                    f" Execution duration also exceeded its {_ns_to_ms(budget_ns)} budget "
                    f"by {_ns_to_ms(evaluation.execution_budget_overrun_ns)}."
                )
        else:
            category = "execution_overrun"
            severity = "warning"
            summary_text = (
                f"Task '{evaluation.task_name}' exceeded its execution-time budget of "
                f"{_ns_to_ms(budget_ns)} with observed execution duration {_ns_to_ms(exec_ns)} "
                f"(budget overrun of {_ns_to_ms(evaluation.execution_budget_overrun_ns)}), "
                f"though response time {_ns_to_ms(resp_ns)} remained within the "
                f"{_ns_to_ms(dl_ns)} relative deadline."
            )

        hypotheses: list[DiagnosticHypothesis] = []
        uncertainty: list[str] = []

        if valid_count < 5:
            uncertainty.append(
                f"Insufficient historical baseline ({valid_count} valid activations observed; "
                "minimum 5 recommended before attributing shift magnitude)."
            )

        if evaluation.cpu_time_ns is None:
            uncertainty.append(
                "Thread CPU execution time (cpu_time_ns) is unavailable; cannot definitively "
                "distinguish pure CPU compute growth from mid-execution preemption or blocking."
            )

        exec_ratio = (exec_ns / avg_exec) if (avg_exec and avg_exec > 0) else 1.0
        sched_ratio = (sched_ns / avg_sched) if (avg_sched and avg_sched > 0) else 1.0

        # Rank scheduling contention vs execution inflation using measured deltas
        if sched_ns > max(500_000, dl_ns * 0.25) and sched_ratio >= 2.0 and exec_ratio < 1.5:
            hypotheses.append(
                DiagnosticHypothesis(
                    rank=1,
                    title="Ready-queue scheduling contention / higher-priority preemption before dispatch",
                    likelihood="high",
                    rationale=(
                        f"Scheduling latency spiked to {_ns_to_ms(sched_ns)} "
                        f"(historical mean {_ns_to_ms(avg_sched)}), while execution duration "
                        f"({_ns_to_ms(exec_ns)}) remained close to baseline ({_ns_to_ms(avg_exec)})."
                    ),
                    supporting_metrics={
                        "scheduling_latency_ms": round(sched_ns / 1e6, 3),
                        "baseline_avg_scheduling_ms": round((avg_sched or 0) / 1e6, 3),
                        "execution_duration_ms": round(exec_ns / 1e6, 3),
                        "system_cpu_percent": latest_cpu_pct,
                        "priority": evaluation.priority,
                        "sched_policy": evaluation.sched_policy,
                    },
                    verification_steps=[
                        f"Inspect priorities and ready states of co-scheduled threads alongside '{evaluation.task_name}'.",
                        "Verify whether a higher-priority worker or interrupt burst monopolized CPU cores.",
                        "On QNX, capture kernel trace events (tracelogger) around release_ns to start_ns.",
                    ],
                )
            )
            hypotheses.append(
                DiagnosticHypothesis(
                    rank=2,
                    title="Timer wakeup jitter or priority inheritance delay",
                    likelihood="moderate",
                    rationale="Shared mutexes or high-frequency kernel timers can delay thread dispatch.",
                    supporting_metrics={"release_jitter_ns": evaluation.release_jitter_ns},
                    verification_steps=[
                        "Check shared mutex contention and priority-inheritance configuration.",
                    ],
                )
            )
        else:
            hypotheses.append(
                DiagnosticHypothesis(
                    rank=1,
                    title="In-task execution growth, heavier payload, or mid-execution blocking",
                    likelihood="high",
                    rationale=(
                        f"Execution duration reached {_ns_to_ms(exec_ns)} "
                        f"(historical mean {_ns_to_ms(avg_exec)}), directly driving total response time."
                    ),
                    supporting_metrics={
                        "execution_duration_ms": round(exec_ns / 1e6, 3),
                        "baseline_avg_execution_ms": round((avg_exec or 0) / 1e6, 3),
                        "cpu_time_ms": (
                            round(evaluation.cpu_time_ns / 1e6, 3)
                            if evaluation.cpu_time_ns is not None
                            else None
                        ),
                        "preemption_overhead_ms": (
                            round(evaluation.preemption_overhead_ns / 1e6, 3)
                            if evaluation.preemption_overhead_ns is not None
                            else None
                        ),
                    },
                    verification_steps=[
                        f"Audit recent input size, loop bounds, or allocation changes in '{evaluation.task_name}'.",
                        "Check synchronous IPC (MsgSend), I/O waits, or mutex acquisition inside the task body.",
                    ],
                )
            )
            if evaluation.preemption_overhead_ns and evaluation.preemption_overhead_ns > dl_ns * 0.2:
                hypotheses.append(
                    DiagnosticHypothesis(
                        rank=2,
                        title="Mid-execution preemption or sleep delay",
                        likelihood="high",
                        rationale=(
                            f"Wall execution span exceeded thread CPU time by "
                            f"{_ns_to_ms(evaluation.preemption_overhead_ns)}."
                        ),
                        supporting_metrics={
                            "preemption_overhead_ns": evaluation.preemption_overhead_ns,
                            "cpu_time_ns": evaluation.cpu_time_ns,
                        },
                        verification_steps=[
                            "Inspect thread states (READY vs RECEIVE/MUTEX blocked) during active intervals.",
                        ],
                    )
                )
            else:
                hypotheses.append(
                    DiagnosticHypothesis(
                        rank=2,
                        title="Secondary scheduling or resource contention",
                        likelihood="low" if sched_ratio < 1.5 else "moderate",
                        rationale=f"Observed scheduling latency was {_ns_to_ms(sched_ns)}.",
                        supporting_metrics={
                            "scheduling_latency_ns": sched_ns,
                            "system_cpu_percent": latest_cpu_pct,
                        },
                        verification_steps=[
                            "Correlate with system CPU utilization and concurrent background workloads.",
                        ],
                    )
                )

        if latest_cpu_pct is None:
            uncertainty.append(
                "System CPU utilization telemetry was unavailable in this window; system-wide contention cannot be ruled out."
            )

        steps = []
        for h in hypotheses:
            for s in h.verification_steps:
                if s not in steps:
                    steps.append(s)

        return DiagnosticReport(
            diagnostic_id=f"diag-{uuid.uuid4().hex[:12]}",
            created_at_ns=evaluation.completion_ns,
            source_id=evaluation.source_id,
            source_kind=evaluation.source_kind,
            task_name=evaluation.task_name,
            process_id=evaluation.process_id,
            thread_id=evaluation.thread_id,
            category=category,
            severity=severity,
            summary=summary_text,
            measurements={
                "activation_id": evaluation.activation_id,
                "execution_duration_ns": exec_ns,
                "scheduling_latency_ns": sched_ns,
                "response_time_ns": resp_ns,
                "relative_deadline_ns": dl_ns,
                "execution_budget_ns": budget_ns,
                "slack_ns": evaluation.slack_ns,
                "deadline_overrun_ns": evaluation.deadline_overrun_ns,
                "consecutive_misses": evaluation.consecutive_misses,
                "cpu_time_ns": evaluation.cpu_time_ns,
            },
            historical_comparison={
                "valid_activations": valid_count,
                "avg_execution_ns": avg_exec,
                "avg_scheduling_latency_ns": avg_sched,
                "avg_response_ns": avg_resp,
                "max_execution_ns": summary.max_execution_ns if summary else None,
                "miss_rate": summary.miss_rate if summary else None,
            },
            hypotheses=hypotheses,
            uncertainty_notes=uncertainty,
            recommended_steps=steps,
            supporting_event_ids=[evaluation.event_id],
            diagnostic_mode=self.mode,
        )

    def diagnose_anomaly(
        self,
        anomaly: AnomalyRecord,
        summary: TaskDeadlineSummary | None = None,
    ) -> DiagnosticReport:
        """Generate an evidence-backed explanation for a statistical anomaly."""
        is_time_unit = anomaly.unit == "ns"
        obs_str = (
            _ns_to_ms(anomaly.observed_value)
            if is_time_unit
            else f"{anomaly.observed_value:,.2f} {anomaly.unit}"
        )
        base_str = (
            _ns_to_ms(anomaly.expected_baseline)
            if is_time_unit
            else f"{anomaly.expected_baseline:,.2f} {anomaly.unit}"
        )
        dev_str = (
            _ns_to_ms(anomaly.deviation_magnitude)
            if is_time_unit
            else f"{anomaly.deviation_magnitude:+,.2f} {anomaly.unit}"
        )

        if anomaly.metric_name == "memory_rss_bytes":
            category = "resource_growth"
            slope_bps = anomaly.evidence.get("slope_bytes_per_sec", 0.0)
            r2 = anomaly.evidence.get("r_squared", 0.0)
            summary_text = (
                f"Statistical memory-growth trend detected on '{anomaly.task_name}': "
                f"observed {obs_str} vs initial baseline {base_str} "
                f"(slope {slope_bps:,.1f} B/s, R^2={r2}). Note: linear growth indicates "
                "a potential leak or growing buffer pool, not yet a confirmed OOM failure."
            )
            hypotheses = [
                DiagnosticHypothesis(
                    rank=1,
                    title="Unbounded heap allocation or non-recycled memory buffers",
                    likelihood="high" if r2 >= 0.85 else "moderate",
                    rationale=f"Monotonic upward RSS slope ({slope_bps:,.1f} B/s) with R^2={r2}.",
                    supporting_metrics=anomaly.evidence,
                    verification_steps=anomaly.investigation_steps,
                )
            ]
        elif anomaly.algorithm == "telemetry_gap_watchdog":
            category = "telemetry_gap"
            summary_text = (
                f"Telemetry interruption detected for source '{anomaly.source_id}': "
                f"no events received for {anomaly.observed_value:.2f} s "
                f"(threshold {anomaly.evidence.get('timeout_threshold_seconds')} s)."
            )
            hypotheses = [
                DiagnosticHypothesis(
                    rank=1,
                    title="Target agent crash, network drop, or blocked exporter thread",
                    likelihood="high",
                    rationale="Collector heartbeat watchdog expired without incoming frames.",
                    supporting_metrics=anomaly.evidence,
                    verification_steps=anomaly.investigation_steps,
                )
            ]
        else:
            category = "anomaly"
            summary_text = (
                f"Statistical anomaly ({anomaly.algorithm}) detected on '{anomaly.task_name}' "
                f"for {anomaly.metric_name}: observed {obs_str} against expected baseline "
                f"{base_str} (deviation {dev_str}, confidence {anomaly.confidence:.2f}). "
                "This reflects an unusual statistical shift and does not alone prove a system failure."
            )
            hypotheses = [
                DiagnosticHypothesis(
                    rank=1,
                    title=f"Behavioral shift in {anomaly.metric_name} detected by {anomaly.algorithm}",
                    likelihood="high" if anomaly.confidence >= 0.8 else "moderate",
                    rationale=(
                        f"Observed metric departed from {anomaly.evidence.get('baseline_samples', 'historical')} "
                        "baseline observations."
                    ),
                    supporting_metrics=anomaly.evidence,
                    verification_steps=anomaly.investigation_steps,
                )
            ]

        uncertainty = [
            "Statistical anomaly detectors measure deviation from recent baseline; verify against task deadlines and hardware load before concluding fault."
        ]
        if summary and summary.valid_activations < 20:
            uncertainty.append(
                f"Baseline sample size is modest ({summary.valid_activations} activations)."
            )

        return DiagnosticReport(
            diagnostic_id=f"diag-{uuid.uuid4().hex[:12]}",
            created_at_ns=anomaly.detected_at_ns,
            source_id=anomaly.source_id,
            source_kind=anomaly.source_kind,
            task_name=anomaly.task_name,
            process_id=anomaly.process_id,
            thread_id=anomaly.thread_id,
            category=category,
            severity=anomaly.severity,
            summary=summary_text,
            measurements={
                "metric_name": anomaly.metric_name,
                "observed_value": anomaly.observed_value,
                "expected_baseline": anomaly.expected_baseline,
                "deviation_magnitude": anomaly.deviation_magnitude,
                "unit": anomaly.unit,
                "algorithm": anomaly.algorithm,
                "confidence": anomaly.confidence,
            },
            historical_comparison={
                "evidence": anomaly.evidence,
                "task_miss_rate": summary.miss_rate if summary else None,
                "task_valid_activations": summary.valid_activations if summary else None,
            },
            hypotheses=hypotheses,
            uncertainty_notes=uncertainty,
            recommended_steps=anomaly.investigation_steps,
            supporting_event_ids=list(anomaly.supporting_event_ids),
            diagnostic_mode=self.mode,
        )
