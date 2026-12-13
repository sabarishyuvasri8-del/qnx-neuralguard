"""Property-based mathematical verification using Hypothesis."""

from __future__ import annotations

import math
import statistics

from hypothesis import given, settings
from hypothesis import strategies as st

from neuralguard.analyzers.deadline import (
    DeadlineMonitorEngine,
    WelfordAccumulator,
    compute_median_and_mad,
    compute_percentile,
)
from neuralguard.protocols.schema import TelemetryEvent


def _build_activation_event(
    *,
    activation_id: int,
    release_ns: int,
    start_ns: int,
    completion_ns: int,
    relative_deadline_ns: int,
    period_ns: int | None = None,
    execution_budget_ns: int | None = None,
    cpu_time_ns: int | None = None,
) -> TelemetryEvent:
    return TelemetryEvent(
        schema_version="1.0",
        event_id=f"prop-{activation_id}-{release_ns}",
        timestamp_monotonic_ns=max(1, completion_ns),
        source_id="prop-test-src",
        source_kind="synthetic",
        process_id=100,
        thread_id=1,
        event_type="task_activation",
        task_name="prop_task",
        measurement=float(max(0, completion_ns - release_ns)),
        measurement_unit="ns",
        severity="info",
        metadata={
            "activation_id": activation_id,
            "release_ns": release_ns,
            "start_ns": start_ns,
            "completion_ns": completion_ns,
            "period_ns": period_ns,
            "relative_deadline_ns": relative_deadline_ns,
            "execution_budget_ns": execution_budget_ns,
            "cpu_time_ns": cpu_time_ns,
        },
    )


@given(
    release_ns=st.integers(min_value=1, max_value=10**12),
    sched_lat_ns=st.integers(min_value=0, max_value=50_000_000),
    exec_ns=st.integers(min_value=0, max_value=50_000_000),
    deadline_ns=st.integers(min_value=1, max_value=100_000_000),
    budget_ns=st.one_of(st.none(), st.integers(min_value=1, max_value=80_000_000)),
)
@settings(max_examples=200)
def test_exact_timing_identities_property(
    release_ns: int,
    sched_lat_ns: int,
    exec_ns: int,
    deadline_ns: int,
    budget_ns: int | None,
) -> None:
    start_ns = release_ns + sched_lat_ns
    completion_ns = start_ns + exec_ns

    engine = DeadlineMonitorEngine()
    ev = _build_activation_event(
        activation_id=0,
        release_ns=release_ns,
        start_ns=start_ns,
        completion_ns=completion_ns,
        relative_deadline_ns=deadline_ns,
        execution_budget_ns=budget_ns,
    )
    res = engine.evaluate_activation(ev)

    assert res.valid is True
    assert res.scheduling_latency_ns == sched_lat_ns
    assert res.execution_duration_ns == exec_ns
    assert res.response_time_ns == sched_lat_ns + exec_ns
    assert res.response_time_ns >= res.execution_duration_ns
    assert res.response_time_ns >= res.scheduling_latency_ns
    assert res.absolute_deadline_ns == release_ns + deadline_ns
    assert res.slack_ns == deadline_ns - res.response_time_ns

    if res.slack_ns >= 0:
        assert res.deadline_met is True
        assert res.deadline_overrun_ns == 0
    else:
        assert res.deadline_met is False
        assert res.deadline_overrun_ns == -res.slack_ns

    if budget_ns is not None:
        assert res.execution_overrun is (exec_ns > budget_ns)
        assert res.execution_budget_overrun_ns == max(0, exec_ns - budget_ns)
    else:
        assert res.execution_overrun is False
        assert res.execution_budget_overrun_ns == 0


@given(
    release_ns=st.integers(min_value=10_000, max_value=10**11),
    bad_delta=st.integers(min_value=1, max_value=9_999),
    invert_start=st.booleans(),
)
@settings(max_examples=100)
def test_inverted_monotonic_timestamps_rejected_property(
    release_ns: int, bad_delta: int, invert_start: bool
) -> None:
    engine = DeadlineMonitorEngine()
    if invert_start:
        start_ns = release_ns - bad_delta
        completion_ns = release_ns + 1_000
    else:
        start_ns = release_ns + 500
        completion_ns = start_ns - bad_delta

    ev = _build_activation_event(
        activation_id=0,
        release_ns=release_ns,
        start_ns=start_ns,
        completion_ns=completion_ns,
        relative_deadline_ns=5_000_000,
    )
    res = engine.evaluate_activation(ev)
    assert res.valid is False
    assert res.error_reason is not None
    assert "clock_measurement_error" in res.error_reason

    summary = engine.get_summary("prop-test-src", "prop_task")
    assert summary is not None
    assert summary.valid_activations == 0
    assert summary.invalid_clock_samples == 1


@given(
    values=st.lists(
        st.floats(min_value=0.0, max_value=1e9, allow_nan=False, allow_infinity=False),
        min_size=2,
        max_size=120,
    )
)
@settings(max_examples=150)
def test_welford_matches_reference_statistics_property(values: list[float]) -> None:
    acc = WelfordAccumulator()
    for v in values:
        acc.update(v)

    ref_mean = statistics.mean(values)
    ref_var = statistics.variance(values)

    assert acc.count == len(values)
    assert acc.min_val == min(values)
    assert acc.max_val == max(values)
    assert math.isclose(acc.mean, ref_mean, rel_tol=1e-9, abs_tol=1e-9)
    assert math.isclose(acc.sample_variance, ref_var, rel_tol=1e-7, abs_tol=1e-6)

    ordered = sorted(values)
    p50 = compute_percentile(ordered, 50.0)
    p95 = compute_percentile(ordered, 95.0)
    p99 = compute_percentile(ordered, 99.0)
    assert ordered[0] <= p50 <= p95 <= p99 <= ordered[-1]

    med, mad = compute_median_and_mad(values)
    assert math.isclose(med, p50, rel_tol=1e-12, abs_tol=1e-12)
    assert mad >= 0.0


def test_budget_overrun_vs_deadline_miss_distinction() -> None:
    """Explicitly confirm budget overrun and deadline miss are distinct concepts."""
    engine = DeadlineMonitorEngine()
    # Case 1: Execution (3.5ms) > budget (3.0ms), yet Response (3.6ms) <= Deadline (4.0ms)
    ev1 = _build_activation_event(
        activation_id=0,
        release_ns=1_000_000_000,
        start_ns=1_000_100_000,
        completion_ns=1_003_600_000,
        relative_deadline_ns=4_000_000,
        execution_budget_ns=3_000_000,
    )
    r1 = engine.evaluate_activation(ev1)
    assert r1.execution_overrun is True
    assert r1.execution_budget_overrun_ns == 500_000
    assert r1.deadline_met is True
    assert r1.slack_ns == 400_000

    # Case 2: Execution (2.0ms) <= budget (3.0ms), yet high scheduling latency (2.5ms) causes Deadline Miss!
    ev2 = _build_activation_event(
        activation_id=1,
        release_ns=1_010_000_000,
        start_ns=1_012_500_000,
        completion_ns=1_014_500_000,
        relative_deadline_ns=4_000_000,
        execution_budget_ns=3_000_000,
    )
    r2 = engine.evaluate_activation(ev2)
    assert r2.execution_overrun is False
    assert r2.deadline_met is False
    assert r2.deadline_overrun_ns == 500_000


def test_out_of_order_nominal_release_jitter() -> None:
    """Verify nominal release phase math handles out-of-order activation_ids."""
    engine = DeadlineMonitorEngine()
    period = 10_000_000
    origin = 5_000_000_000

    # Arrival order: activation_id=2 arrives before activation_id=0
    ev2 = _build_activation_event(
        activation_id=2,
        release_ns=origin + 2 * period + 50_000,
        start_ns=origin + 2 * period + 100_000,
        completion_ns=origin + 2 * period + 2_100_000,
        relative_deadline_ns=4_000_000,
        period_ns=period,
    )
    ev0 = _build_activation_event(
        activation_id=0,
        release_ns=origin + 10_000,
        start_ns=origin + 60_000,
        completion_ns=origin + 2_060_000,
        relative_deadline_ns=4_000_000,
        period_ns=period,
    )
    r2 = engine.evaluate_activation(ev2)
    r0 = engine.evaluate_activation(ev0)
    assert r2.release_jitter_ns == 0  # activation_id=2 established origin
    assert r0.nominal_release_ns == (origin + 2 * period + 50_000) - 2 * period
    assert r0.release_jitter_ns == -40_000
