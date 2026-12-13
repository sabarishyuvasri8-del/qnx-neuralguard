"""Anomaly detection, explainability, and diagnostic intelligence tests."""

from __future__ import annotations

from neuralguard.analyzers.anomaly import AnomalyDetectionEngine
from neuralguard.analyzers.deadline import DeadlineMonitorEngine
from neuralguard.config import ThresholdConfig
from neuralguard.diagnostics.engine import DiagnosticEngine
from neuralguard.protocols.schema import TelemetryEvent


def _activation_ev(
    idx: int,
    *,
    sched_ns: int = 100_000,
    exec_ns: int = 2_000_000,
    deadline_ns: int = 4_000_000,
    budget_ns: int = 3_200_000,
    cpu_time_ns: int | None = 1_950_000,
) -> TelemetryEvent:
    rel = (idx + 1) * 10_000_000
    start = rel + sched_ns
    comp = start + exec_ns
    return TelemetryEvent(
        schema_version="1.0",
        event_id=f"ad-{idx}",
        sequence_num=idx + 1,
        timestamp_monotonic_ns=comp,
        source_id="unit-src",
        source_kind="synthetic",
        process_id=200,
        thread_id=1,
        event_type="task_activation",
        task_name="sensor_pipeline",
        measurement=float(comp - rel),
        measurement_unit="ns",
        severity="info",
        metadata={
            "activation_id": idx,
            "release_ns": rel,
            "start_ns": start,
            "completion_ns": comp,
            "period_ns": 10_000_000,
            "relative_deadline_ns": deadline_ns,
            "execution_budget_ns": budget_ns,
            "cpu_time_ns": cpu_time_ns,
            "priority": 24,
            "sched_policy": "SCHED_FIFO",
        },
    )


def test_warmup_gating_and_explainable_spike_detection() -> None:
    dl = DeadlineMonitorEngine()
    anom = AnomalyDetectionEngine(ThresholdConfig(warmup_samples=12, enable_isolation_forest=False))

    for i in range(12):
        ev = _activation_ev(i, exec_ns=2_000_000 + (i % 3) * 20_000)
        res = dl.evaluate_activation(ev)
        emitted, _ = anom.evaluate_activation(ev, res)
        assert emitted == []

    # Inject spike to 5.8 ms
    spike_ev = _activation_ev(12, exec_ns=5_800_000, cpu_time_ns=5_750_000)
    spike_res = dl.evaluate_activation(spike_ev)
    emitted, _ = anom.evaluate_activation(spike_ev, spike_res)

    assert any(a.metric_name == "execution_duration_ns" for a in emitted)
    exec_anom = next(a for a in emitted if a.metric_name == "execution_duration_ns")
    assert exec_anom.observed_value == 5_800_000.0
    assert exec_anom.expected_baseline > 1_900_000.0
    assert exec_anom.deviation_magnitude > 3_500_000.0
    assert exec_anom.unit == "ns"
    assert "ad-12" in exec_anom.supporting_event_ids
    assert len(exec_anom.investigation_steps) >= 1


def test_multivariate_isolation_forest_triggers_on_joint_shift() -> None:
    import math

    dl = DeadlineMonitorEngine()
    anom = AnomalyDetectionEngine(
        ThresholdConfig(
            warmup_samples=12,
            isolation_forest_warmup=40,
            enable_isolation_forest=True,
        )
    )
    for i in range(42):
        # Correlated normal baseline: execution and scheduling co-vary smoothly
        ex = 2_000_000 + int(math.sin(i * 0.7) * 150_000)
        sc = 150_000 + int(math.sin(i * 0.7) * 30_000)
        ev = _activation_ev(i, sched_ns=sc, exec_ns=ex)
        res = dl.evaluate_activation(ev)
        anom.evaluate_activation(ev, res)

    # Normal in-distribution point should not trigger isolation_forest
    norm = _activation_ev(42, sched_ns=155_000, exec_ns=2_025_000)
    res_norm = dl.evaluate_activation(norm)
    emitted_norm, _ = anom.evaluate_activation(norm, res_norm)
    assert not any(a.algorithm == "isolation_forest" for a in emitted_norm)

    # Off-manifold combination: high execution paired with low scheduling latency, plus joint shift
    outlier = _activation_ev(43, sched_ns=1_900_000, exec_ns=3_600_000, cpu_time_ns=3_550_000)
    res_out = dl.evaluate_activation(outlier)
    emitted, _ = anom.evaluate_activation(outlier, res_out)
    assert any(a.algorithm == "isolation_forest" for a in emitted)
    iso = next(a for a in emitted if a.algorithm == "isolation_forest")
    assert "feature_z_scores" in iso.evidence
    assert "dominant_feature" in iso.evidence


def test_diagnostic_engine_separates_execution_growth_vs_contention_and_uncertainty() -> None:
    dl = DeadlineMonitorEngine()
    diag = DiagnosticEngine()

    for i in range(10):
        ev = _activation_ev(i, sched_ns=100_000, exec_ns=2_000_000, cpu_time_ns=None)
        dl.evaluate_activation(ev)

    # Case 1: Execution overrun without cpu_time_ns -> reports explicit uncertainty
    overrun_ev = _activation_ev(10, sched_ns=120_000, exec_ns=5_800_000, cpu_time_ns=None)
    overrun_eval = dl.evaluate_activation(overrun_ev)
    report1 = diag.diagnose_deadline_evaluation(
        overrun_eval, dl.get_summary("unit-src", "sensor_pipeline"), latest_cpu_pct=None
    )
    assert report1 is not None
    assert report1.category == "deadline_violation"
    assert "5.92 ms" in report1.summary
    assert "4.00 ms" in report1.summary
    assert all(h.confirmed_root_cause is False for h in report1.hypotheses)
    assert "In-task execution growth" in report1.hypotheses[0].title
    assert any("cpu_time_ns" in note for note in report1.uncertainty_notes)

    # Case 2: Scheduling contention (execution stays ~2ms, scheduling jumps to 2.7ms)
    contend_ev = _activation_ev(11, sched_ns=2_700_000, exec_ns=2_050_000, cpu_time_ns=2_000_000)
    contend_eval = dl.evaluate_activation(contend_ev)
    report2 = diag.diagnose_deadline_evaluation(
        contend_eval, dl.get_summary("unit-src", "sensor_pipeline"), latest_cpu_pct=93.0
    )
    assert report2 is not None
    assert "scheduling contention" in report2.hypotheses[0].title.lower()


def test_repeated_agent_errors_detected() -> None:
    anom = AnomalyDetectionEngine()
    for i in range(3):
        ev = TelemetryEvent(
            schema_version="1.0",
            event_id=f"err-{i}",
            timestamp_monotonic_ns=(i + 1) * 1_000_000_000,
            source_id="unit-src",
            source_kind="synthetic",
            process_id=99,
            thread_id=1,
            event_type="agent_error",
            task_name="exporter",
            measurement=1.0,
            measurement_unit="count",
            severity="warning",
            metadata={"error": "ECONNRESET"},
        )
        emitted, _ = anom.evaluate_event(ev)

    assert len(emitted) == 1
    assert emitted[0].metric_name == "repeated_task_errors"
    assert emitted[0].severity == "critical"
