"""Deterministic real-time deadline and timing evaluation engine.

Implements the exact mathematical timing definitions documented in
`docs/architecture.md`:
  - L_sched = s - r                 (scheduling latency / dispatch delay)
  - E_wall  = f - s                 (wall-clock execution duration)
  - R       = f - r = L_sched + E_wall   (response time)
  - j_rel   = r - t_nom             (signed release jitter)
  - S       = D - R                 (deadline slack; missed iff S < 0)
  - O_exec  = max(0, E_wall - C_budget)  (execution budget overrun)

AI/ML never influences deadline detection or task execution.
"""

from __future__ import annotations

import math
from collections import deque
from dataclasses import dataclass, field

from ..protocols.schema import TaskActivationMeta, TelemetryEvent


def compute_percentile(sorted_values: list[float], pct: float) -> float:
    """Compute linear-interpolated percentile in [0, 100] from sorted values."""
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return float(sorted_values[0])
    rank = (pct / 100.0) * (len(sorted_values) - 1)
    lo = int(math.floor(rank))
    hi = int(math.ceil(rank))
    if lo == hi:
        return float(sorted_values[lo])
    frac = rank - lo
    return float(sorted_values[lo] + frac * (sorted_values[hi] - sorted_values[lo]))


def compute_median_and_mad(values: list[float]) -> tuple[float, float]:
    """Return (median, median absolute deviation) for non-empty finite values."""
    if not values:
        return 0.0, 0.0
    ordered = sorted(values)
    med = compute_percentile(ordered, 50.0)
    abs_devs = sorted(abs(v - med) for v in ordered)
    mad = compute_percentile(abs_devs, 50.0)
    return med, mad


@dataclass(slots=True)
class WelfordAccumulator:
    """Numerically stable streaming mean, variance, min, and max."""

    count: int = 0
    mean: float = 0.0
    m2: float = 0.0
    min_val: float | None = None
    max_val: float | None = None

    def update(self, value: float) -> None:
        self.count += 1
        if self.min_val is None or value < self.min_val:
            self.min_val = value
        if self.max_val is None or value > self.max_val:
            self.max_val = value
        delta = value - self.mean
        self.mean += delta / self.count
        delta2 = value - self.mean
        self.m2 += delta * delta2

    @property
    def sample_variance(self) -> float:
        if self.count < 2:
            return 0.0
        return max(0.0, self.m2 / (self.count - 1))

    @property
    def sample_std(self) -> float:
        return math.sqrt(self.sample_variance)


@dataclass(slots=True)
class DeadlineEvaluation:
    """Deterministic result for a single task activation."""

    source_id: str
    source_kind: str
    task_name: str
    process_id: int
    thread_id: int
    event_id: str
    activation_id: int
    valid: bool
    error_reason: str | None = None

    release_ns: int = 0
    start_ns: int = 0
    completion_ns: int = 0
    period_ns: int | None = None
    nominal_release_ns: int | None = None
    relative_deadline_ns: int = 0
    execution_budget_ns: int | None = None

    scheduling_latency_ns: int | None = None
    execution_duration_ns: int | None = None
    cpu_time_ns: int | None = None
    preemption_overhead_ns: int | None = None
    response_time_ns: int | None = None
    release_jitter_ns: int | None = None
    abs_release_jitter_ns: int | None = None
    inter_release_error_ns: int | None = None
    absolute_deadline_ns: int | None = None
    slack_ns: int | None = None

    deadline_met: bool | None = None
    deadline_overrun_ns: int = 0
    execution_overrun: bool = False
    execution_budget_overrun_ns: int = 0
    consecutive_misses: int = 0

    priority: int | None = None
    sched_policy: str | None = None
    cpu_core: int | None = None


@dataclass(slots=True)
class TaskDeadlineSummary:
    """Aggregated deterministic timing statistics for a monitored task."""

    source_id: str
    source_kind: str
    task_name: str
    process_id: int
    thread_id: int
    total_activations: int
    valid_activations: int
    invalid_clock_samples: int
    missed_deadlines: int
    execution_overruns: int
    current_consecutive_misses: int
    max_consecutive_misses: int
    miss_rate: float
    recent_miss_rate: float
    expected_period_ns: int | None
    relative_deadline_ns: int
    execution_budget_ns: int | None
    avg_execution_ns: float
    max_execution_ns: float
    min_execution_ns: float
    std_execution_ns: float
    p95_execution_ns: float
    p99_execution_ns: float
    avg_response_ns: float
    max_response_ns: float
    p95_response_ns: float
    avg_scheduling_latency_ns: float
    max_scheduling_latency_ns: float
    avg_abs_release_jitter_ns: float | None
    max_abs_release_jitter_ns: float | None
    last_release_ns: int | None
    last_deadline_met: bool | None
    last_slack_ns: int | None
    priority: int | None
    sched_policy: str | None


@dataclass
class _TaskState:
    source_id: str
    source_kind: str
    task_name: str
    process_id: int
    thread_id: int
    relative_deadline_ns: int
    expected_period_ns: int | None = None
    execution_budget_ns: int | None = None
    nominal_origin_ns: int | None = None
    first_activation_id: int | None = None
    last_release_ns: int | None = None
    last_activation_id: int | None = None
    last_deadline_met: bool | None = None
    last_slack_ns: int | None = None
    priority: int | None = None
    sched_policy: str | None = None

    total_activations: int = 0
    valid_activations: int = 0
    invalid_clock_samples: int = 0
    missed_deadlines: int = 0
    execution_overruns: int = 0
    current_consecutive_misses: int = 0
    max_consecutive_misses: int = 0

    exec_stats: WelfordAccumulator = field(default_factory=WelfordAccumulator)
    resp_stats: WelfordAccumulator = field(default_factory=WelfordAccumulator)
    sched_stats: WelfordAccumulator = field(default_factory=WelfordAccumulator)
    jitter_stats: WelfordAccumulator = field(default_factory=WelfordAccumulator)

    exec_window: deque[float] = field(default_factory=lambda: deque(maxlen=500))
    resp_window: deque[float] = field(default_factory=lambda: deque(maxlen=500))
    miss_window: deque[int] = field(default_factory=lambda: deque(maxlen=50))


class DeadlineMonitorEngine:
    """Deterministic per-task timing and deadline-violation evaluator."""

    def __init__(self, *, recent_miss_window: int = 20) -> None:
        self._tasks: dict[tuple[str, str], _TaskState] = {}
        self._task_overrides: dict[str, dict[str, int | None]] = {}
        self._recent_miss_window = recent_miss_window

    def set_task_override(
        self,
        task_name: str,
        *,
        relative_deadline_ns: int | None = None,
        execution_budget_ns: int | None = None,
    ) -> None:
        """Configure host-side deadline or budget overrides for evaluation."""
        self._task_overrides[task_name] = {
            "relative_deadline_ns": relative_deadline_ns,
            "execution_budget_ns": execution_budget_ns,
        }

    def get_task_overrides(self) -> dict[str, dict[str, int | None]]:
        return {k: dict(v) for k, v in self._task_overrides.items()}

    def evaluate_activation(self, event: TelemetryEvent) -> DeadlineEvaluation:
        """Evaluate a `task_activation` event and update deterministic summaries."""
        meta: TaskActivationMeta = event.parse_activation_meta()
        key = (event.source_id, event.task_name)

        override = self._task_overrides.get(event.task_name, {})
        relative_deadline_ns = override.get("relative_deadline_ns") or meta.relative_deadline_ns
        execution_budget_ns = (
            override["execution_budget_ns"]
            if "execution_budget_ns" in override and override["execution_budget_ns"] is not None
            else meta.execution_budget_ns
        )

        state = self._tasks.get(key)
        if state is None:
            state = _TaskState(
                source_id=event.source_id,
                source_kind=event.source_kind,
                task_name=event.task_name,
                process_id=event.process_id,
                thread_id=event.thread_id,
                relative_deadline_ns=relative_deadline_ns,
                expected_period_ns=meta.period_ns,
                execution_budget_ns=execution_budget_ns,
                miss_window=deque(maxlen=self._recent_miss_window),
            )
            self._tasks[key] = state
        else:
            state.relative_deadline_ns = relative_deadline_ns
            if meta.period_ns is not None:
                state.expected_period_ns = meta.period_ns
            if execution_budget_ns is not None:
                state.execution_budget_ns = execution_budget_ns
            state.process_id = event.process_id
            state.thread_id = event.thread_id

        if meta.priority is not None:
            state.priority = meta.priority
        if meta.sched_policy is not None:
            state.sched_policy = meta.sched_policy

        state.total_activations += 1

        # Verify strict monotonic ordering invariants: 0 < release <= start <= completion
        if meta.start_ns < meta.release_ns:
            state.invalid_clock_samples += 1
            return DeadlineEvaluation(
                source_id=event.source_id,
                source_kind=event.source_kind,
                task_name=event.task_name,
                process_id=event.process_id,
                thread_id=event.thread_id,
                event_id=event.event_id,
                activation_id=meta.activation_id,
                valid=False,
                error_reason=(
                    f"clock_measurement_error: start_ns ({meta.start_ns}) < "
                    f"release_ns ({meta.release_ns})"
                ),
                release_ns=meta.release_ns,
                start_ns=meta.start_ns,
                completion_ns=meta.completion_ns,
                relative_deadline_ns=relative_deadline_ns,
                execution_budget_ns=execution_budget_ns,
            )

        if meta.completion_ns < meta.start_ns:
            state.invalid_clock_samples += 1
            return DeadlineEvaluation(
                source_id=event.source_id,
                source_kind=event.source_kind,
                task_name=event.task_name,
                process_id=event.process_id,
                thread_id=event.thread_id,
                event_id=event.event_id,
                activation_id=meta.activation_id,
                valid=False,
                error_reason=(
                    f"clock_measurement_error: completion_ns ({meta.completion_ns}) < "
                    f"start_ns ({meta.start_ns})"
                ),
                release_ns=meta.release_ns,
                start_ns=meta.start_ns,
                completion_ns=meta.completion_ns,
                relative_deadline_ns=relative_deadline_ns,
                execution_budget_ns=execution_budget_ns,
            )

        # Exact mathematical formulas
        scheduling_latency_ns = meta.start_ns - meta.release_ns
        execution_duration_ns = meta.completion_ns - meta.start_ns
        response_time_ns = meta.completion_ns - meta.release_ns  # == scheduling_latency + execution_duration
        absolute_deadline_ns = meta.release_ns + relative_deadline_ns
        slack_ns = absolute_deadline_ns - meta.completion_ns  # == relative_deadline - response_time
        deadline_met = slack_ns >= 0
        deadline_overrun_ns = max(0, -slack_ns)

        preemption_overhead_ns: int | None = None
        if meta.cpu_time_ns is not None:
            preemption_overhead_ns = max(0, execution_duration_ns - meta.cpu_time_ns)

        execution_overrun = False
        execution_budget_overrun_ns = 0
        if execution_budget_ns is not None and execution_duration_ns > execution_budget_ns:
            execution_overrun = True
            execution_budget_overrun_ns = execution_duration_ns - execution_budget_ns

        # Nominal release & jitter computation
        nominal_release_ns = meta.nominal_release_ns
        if nominal_release_ns is None and meta.period_ns is not None:
            if state.nominal_origin_ns is None:
                state.nominal_origin_ns = meta.release_ns
                state.first_activation_id = meta.activation_id
            delta_k = meta.activation_id - (state.first_activation_id or 0)
            candidate_nom = state.nominal_origin_ns + delta_k * meta.period_ns
            if candidate_nom > 0:
                nominal_release_ns = candidate_nom

        release_jitter_ns: int | None = None
        abs_release_jitter_ns: int | None = None
        if nominal_release_ns is not None:
            release_jitter_ns = meta.release_ns - nominal_release_ns
            abs_release_jitter_ns = abs(release_jitter_ns)

        inter_release_error_ns: int | None = None
        if (
            meta.period_ns is not None
            and state.last_release_ns is not None
            and state.last_activation_id is not None
            and meta.activation_id == state.last_activation_id + 1
        ):
            inter_release_error_ns = (meta.release_ns - state.last_release_ns) - meta.period_ns

        # Update deterministic counters & statistics
        state.valid_activations += 1
        if state.last_activation_id is None or meta.activation_id >= state.last_activation_id:
            state.last_release_ns = meta.release_ns
            state.last_activation_id = meta.activation_id
            state.last_deadline_met = deadline_met
            state.last_slack_ns = slack_ns

        if not deadline_met:
            state.missed_deadlines += 1
            state.current_consecutive_misses += 1
            state.max_consecutive_misses = max(
                state.max_consecutive_misses, state.current_consecutive_misses
            )
            state.miss_window.append(1)
        else:
            state.current_consecutive_misses = 0
            state.miss_window.append(0)

        if execution_overrun:
            state.execution_overruns += 1

        state.exec_stats.update(float(execution_duration_ns))
        state.resp_stats.update(float(response_time_ns))
        state.sched_stats.update(float(scheduling_latency_ns))
        state.exec_window.append(float(execution_duration_ns))
        state.resp_window.append(float(response_time_ns))
        if abs_release_jitter_ns is not None:
            state.jitter_stats.update(float(abs_release_jitter_ns))

        return DeadlineEvaluation(
            source_id=event.source_id,
            source_kind=event.source_kind,
            task_name=event.task_name,
            process_id=event.process_id,
            thread_id=event.thread_id,
            event_id=event.event_id,
            activation_id=meta.activation_id,
            valid=True,
            release_ns=meta.release_ns,
            start_ns=meta.start_ns,
            completion_ns=meta.completion_ns,
            period_ns=meta.period_ns,
            nominal_release_ns=nominal_release_ns,
            relative_deadline_ns=relative_deadline_ns,
            execution_budget_ns=execution_budget_ns,
            scheduling_latency_ns=scheduling_latency_ns,
            execution_duration_ns=execution_duration_ns,
            cpu_time_ns=meta.cpu_time_ns,
            preemption_overhead_ns=preemption_overhead_ns,
            response_time_ns=response_time_ns,
            release_jitter_ns=release_jitter_ns,
            abs_release_jitter_ns=abs_release_jitter_ns,
            inter_release_error_ns=inter_release_error_ns,
            absolute_deadline_ns=absolute_deadline_ns,
            slack_ns=slack_ns,
            deadline_met=deadline_met,
            deadline_overrun_ns=deadline_overrun_ns,
            execution_overrun=execution_overrun,
            execution_budget_overrun_ns=execution_budget_overrun_ns,
            consecutive_misses=state.current_consecutive_misses,
            priority=meta.priority,
            sched_policy=meta.sched_policy,
            cpu_core=meta.cpu_core,
        )

    def get_summary(self, source_id: str, task_name: str) -> TaskDeadlineSummary | None:
        state = self._tasks.get((source_id, task_name))
        if state is None:
            return None
        return self._build_summary(state)

    def list_summaries(self, source_id: str | None = None) -> list[TaskDeadlineSummary]:
        results = [
            self._build_summary(state)
            for (sid, _), state in self._tasks.items()
            if source_id is None or sid == source_id
        ]
        results.sort(key=lambda item: (item.source_id, item.task_name))
        return results

    def _build_summary(self, state: _TaskState) -> TaskDeadlineSummary:
        exec_sorted = sorted(state.exec_window)
        resp_sorted = sorted(state.resp_window)
        miss_rate = (
            state.missed_deadlines / state.valid_activations
            if state.valid_activations > 0
            else 0.0
        )
        recent_miss_rate = (
            sum(state.miss_window) / len(state.miss_window)
            if state.miss_window
            else 0.0
        )
        return TaskDeadlineSummary(
            source_id=state.source_id,
            source_kind=state.source_kind,
            task_name=state.task_name,
            process_id=state.process_id,
            thread_id=state.thread_id,
            total_activations=state.total_activations,
            valid_activations=state.valid_activations,
            invalid_clock_samples=state.invalid_clock_samples,
            missed_deadlines=state.missed_deadlines,
            execution_overruns=state.execution_overruns,
            current_consecutive_misses=state.current_consecutive_misses,
            max_consecutive_misses=state.max_consecutive_misses,
            miss_rate=miss_rate,
            recent_miss_rate=recent_miss_rate,
            expected_period_ns=state.expected_period_ns,
            relative_deadline_ns=state.relative_deadline_ns,
            execution_budget_ns=state.execution_budget_ns,
            avg_execution_ns=state.exec_stats.mean,
            max_execution_ns=state.exec_stats.max_val or 0.0,
            min_execution_ns=state.exec_stats.min_val or 0.0,
            std_execution_ns=state.exec_stats.sample_std,
            p95_execution_ns=compute_percentile(exec_sorted, 95.0),
            p99_execution_ns=compute_percentile(exec_sorted, 99.0),
            avg_response_ns=state.resp_stats.mean,
            max_response_ns=state.resp_stats.max_val or 0.0,
            p95_response_ns=compute_percentile(resp_sorted, 95.0),
            avg_scheduling_latency_ns=state.sched_stats.mean,
            max_scheduling_latency_ns=state.sched_stats.max_val or 0.0,
            avg_abs_release_jitter_ns=(
                state.jitter_stats.mean if state.jitter_stats.count > 0 else None
            ),
            max_abs_release_jitter_ns=state.jitter_stats.max_val,
            last_release_ns=state.last_release_ns,
            last_deadline_met=state.last_deadline_met,
            last_slack_ns=state.last_slack_ns,
            priority=state.priority,
            sched_policy=state.sched_policy,
        )
