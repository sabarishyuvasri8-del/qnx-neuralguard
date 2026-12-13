"""Deterministic synthetic telemetry scenarios A-H for host verification.

All generated events strictly set `source_kind: "synthetic"` and never claim
to originate from a real QNX 8.0 target.
"""

from __future__ import annotations

import math
from typing import Any

SCENARIO_CATALOG: dict[str, str] = {
    "SHOWCASE": "Full multi-task showcase (healthy control_loop + sensor_pipeline overrun/misses + compute_worker memory leak & CPU spike)",
    "A": "Normal periodic workload (healthy baseline, zero misses or anomalies)",
    "B": "Execution-time overrun (budget overrun followed by 5.8 ms vs 4.0 ms deadline miss)",
    "C": "Hard deadline miss streak (consecutive deadline violations on control_loop)",
    "D": "Gradual degradation (progressive execution drift triggering EWMA anomaly)",
    "E": "Memory growth (monotonic RSS leak triggering linear trend growth warning)",
    "F": "Telemetry interruption (source goes silent to test gap watchdog)",
    "G": "CPU contention (scheduling latency spike while execution duration remains normal)",
    "H": "Recovery (overrun burst followed by return to baseline and anomaly resolution)",
}


def _make_event(
    *,
    seq: int,
    source_id: str,
    ts_ns: int,
    pid: int,
    tid: int,
    event_type: str,
    task_name: str,
    measurement: float | None,
    unit: str,
    severity: str = "info",
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "schema_version": "1.0",
        "event_id": f"{source_id}-{seq:06d}",
        "sequence_num": seq,
        "timestamp_monotonic_ns": ts_ns,
        "source_id": source_id,
        "source_kind": "synthetic",
        "process_id": pid,
        "thread_id": tid,
        "event_type": event_type,
        "task_name": task_name,
        "measurement": measurement,
        "measurement_unit": unit,
        "severity": severity,
        "metadata": metadata or {},
    }


def _activation_event(
    *,
    seq: int,
    source_id: str,
    activation_id: int,
    nominal_release_ns: int,
    release_jitter_ns: int,
    sched_latency_ns: int,
    exec_duration_ns: int,
    period_ns: int,
    relative_deadline_ns: int,
    execution_budget_ns: int | None,
    cpu_time_ns: int | None,
    pid: int,
    tid: int,
    task_name: str,
    priority: int,
    sched_policy: str = "SCHED_FIFO",
    cpu_core: int = 0,
) -> dict[str, Any]:
    release_ns = nominal_release_ns + release_jitter_ns
    start_ns = release_ns + sched_latency_ns
    completion_ns = start_ns + exec_duration_ns
    response_ns = completion_ns - release_ns
    return _make_event(
        seq=seq,
        source_id=source_id,
        ts_ns=completion_ns,
        pid=pid,
        tid=tid,
        event_type="task_activation",
        task_name=task_name,
        measurement=float(response_ns),
        unit="ns",
        severity="critical" if response_ns > relative_deadline_ns else "info",
        metadata={
            "activation_id": activation_id,
            "release_ns": release_ns,
            "start_ns": start_ns,
            "completion_ns": completion_ns,
            "period_ns": period_ns,
            "nominal_release_ns": nominal_release_ns,
            "relative_deadline_ns": relative_deadline_ns,
            "execution_budget_ns": execution_budget_ns,
            "cpu_time_ns": cpu_time_ns,
            "priority": priority,
            "sched_policy": sched_policy,
            "cpu_core": cpu_core,
        },
    )


def _deterministic_noise(idx: int, amplitude_ns: int) -> int:
    # Deterministic pseudo-jitter without RNG side effects
    return int(round(math.sin(idx * 1.73205) * amplitude_ns))


def generate_scenario_events(
    scenario: str,
    *,
    source_id: str | None = None,
    base_monotonic_ns: int = 10_000_000_000,
) -> list[dict[str, Any]]:
    """Generate deterministic telemetry event dictionaries for Scenario A..H."""
    code = scenario.upper().strip()
    if code not in SCENARIO_CATALOG:
        raise ValueError(f"Unknown scenario '{scenario}'; expected one of {sorted(SCENARIO_CATALOG)}")

    sid = source_id or f"sim-scenario-{code.lower()}"
    events: list[dict[str, Any]] = []
    seq = 1

    # Initial inventory & heartbeat so process/thread explorer & overview stay populated
    events.append(
        _make_event(
            seq=seq,
            source_id=sid,
            ts_ns=base_monotonic_ns,
            pid=4100,
            tid=1,
            event_type="agent_heartbeat",
            task_name="neuralguard_sim",
            measurement=1.0,
            unit="bool",
            metadata={
                "target_os": "Synthetic Simulator (Host-Only Demo)",
                "target_arch": "simulated",
                "qnx_version": None,
                "clock_source": "synthetic_monotonic_ns",
                "agent_cpu_percent": 0.4,
                "agent_rss_bytes": 2_048_000,
                "ring_buffer_occupancy": 2,
                "dropped_events": 0,
            },
        )
    )
    seq += 1

    # Process and thread snapshots for explorer visibility
    snapshot_defs = [
        (4100, 1, "sensor_pipeline", 24, "SCHED_FIFO", 26_214_400),
        (4100, 2, "control_loop", 30, "SCHED_FIFO", 12_582_912),
        (4102, 1, "telemetry_logger", 10, "SCHED_OTHER", 8_388_608),
        (4105, 1, "compute_worker", 18, "SCHED_RR", 33_554_432),
    ]
    for pid, tid, name, prio, policy, rss in snapshot_defs:
        events.append(
            _make_event(
                seq=seq,
                source_id=sid,
                ts_ns=base_monotonic_ns + seq * 1_000,
                pid=pid,
                tid=tid,
                event_type="thread_snapshot",
                task_name=name,
                measurement=float(prio),
                unit="count",
                metadata={
                    "pid": pid,
                    "tid": tid,
                    "name": name,
                    "state": "READY",
                    "priority": prio,
                    "sched_policy": policy,
                    "cpu_time_ns": None,
                    "rss_bytes": rss,
                },
            )
        )
        seq += 1
        if tid == 1:
            events.append(
                _make_event(
                    seq=seq,
                    source_id=sid,
                    ts_ns=base_monotonic_ns + seq * 1_000,
                    pid=pid,
                    tid=0,
                    event_type="process_snapshot",
                    task_name=name,
                    measurement=float(rss),
                    unit="bytes",
                    metadata={
                        "pid": pid,
                        "name": name,
                        "num_threads": 2 if pid == 4100 else 1,
                        "rss_bytes": rss,
                        "priority": prio,
                        "sched_policy": policy,
                    },
                )
            )
            seq += 1

    if code == "A":
        # Normal stable periodic operation across 3 tasks
        for k in range(30):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k, 25_000),
                    sched_latency_ns=110_000 + abs(_deterministic_noise(k, 15_000)),
                    exec_duration_ns=2_100_000 + _deterministic_noise(k, 80_000),
                    period_ns=10_000_000,
                    relative_deadline_ns=4_000_000,
                    execution_budget_ns=3_200_000,
                    cpu_time_ns=2_050_000 + _deterministic_noise(k, 60_000),
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=24,
                )
            )
            seq += 1
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k + 3, 12_000),
                    sched_latency_ns=45_000 + abs(_deterministic_noise(k, 10_000)),
                    exec_duration_ns=850_000 + _deterministic_noise(k, 35_000),
                    period_ns=5_000_000,
                    relative_deadline_ns=2_000_000,
                    execution_budget_ns=1_500_000,
                    cpu_time_ns=830_000 + _deterministic_noise(k, 30_000),
                    pid=4100,
                    tid=2,
                    task_name="control_loop",
                    priority=30,
                )
            )
            seq += 1
            if k % 3 == 0:
                events.append(
                    _make_event(
                        seq=seq,
                        source_id=sid,
                        ts_ns=t_nom + 500_000,
                        pid=0,
                        tid=0,
                        event_type="cpu_sample",
                        task_name="system",
                        measurement=22.5 + (_deterministic_noise(k, 20) / 10.0),
                        unit="percent",
                    )
                )
                seq += 1
                events.append(
                    _make_event(
                        seq=seq,
                        source_id=sid,
                        ts_ns=t_nom + 600_000,
                        pid=4100,
                        tid=0,
                        event_type="memory_sample",
                        task_name="sensor_pipeline",
                        measurement=26_214_400.0 + _deterministic_noise(k, 8192),
                        unit="bytes",
                    )
                )
                seq += 1

    elif code == "B":
        # Baseline 2.1ms (20 acts), budget overrun without miss (3 acts @ 3.55ms), hard overrun 5.8ms vs 4.0ms deadline (6 acts)
        for k in range(29):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            if k < 20:
                exec_ns = 2_100_000 + _deterministic_noise(k, 60_000)
                cpu_ns = exec_ns - 40_000
            elif k < 23:
                # Exceeds 3.2ms budget, still meets 4.0ms relative deadline
                exec_ns = 3_550_000 + _deterministic_noise(k, 30_000)
                cpu_ns = exec_ns - 50_000
            else:
                # Classic NeuralGuard example: ~5.8ms against 4.0ms deadline
                exec_ns = 5_800_000 + _deterministic_noise(k, 40_000)
                cpu_ns = exec_ns - 80_000
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k, 20_000),
                    sched_latency_ns=120_000,
                    exec_duration_ns=exec_ns,
                    period_ns=10_000_000,
                    relative_deadline_ns=4_000_000,
                    execution_budget_ns=3_200_000,
                    cpu_time_ns=cpu_ns,
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=24,
                )
            )
            seq += 1

    elif code == "C":
        # Hard deadline miss streak on control_loop (D = 2.0ms)
        for k in range(26):
            t_nom = base_monotonic_ns + (k + 1) * 5_000_000
            exec_ns = (
                900_000 + _deterministic_noise(k, 35_000)
                if k < 20
                else 2_750_000 + (k - 20) * 120_000
            )
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k, 10_000),
                    sched_latency_ns=60_000,
                    exec_duration_ns=exec_ns,
                    period_ns=5_000_000,
                    relative_deadline_ns=2_000_000,
                    execution_budget_ns=1_500_000,
                    cpu_time_ns=exec_ns - 20_000,
                    pid=4100,
                    tid=2,
                    task_name="control_loop",
                    priority=30,
                )
            )
            seq += 1

    elif code == "D":
        # Gradual execution-time degradation: steady 2.0ms for 22 samples, then +0.10ms/sample drift
        for k in range(50):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            if k < 22:
                exec_ns = 2_000_000 + _deterministic_noise(k, 40_000)
            else:
                exec_ns = 2_000_000 + (k - 21) * 100_000 + _deterministic_noise(k, 25_000)
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k, 18_000),
                    sched_latency_ns=100_000,
                    exec_duration_ns=exec_ns,
                    period_ns=10_000_000,
                    relative_deadline_ns=4_500_000,
                    execution_budget_ns=3_800_000,
                    cpu_time_ns=exec_ns - 30_000,
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=24,
                )
            )
            seq += 1

    elif code == "E":
        # Memory growth scenario (512 KiB/sec monotonic climb over 16s)
        base_rss = 33_554_432.0
        for k in range(18):
            ts = base_monotonic_ns + (k + 1) * 1_000_000_000
            rss = base_rss + k * 524_288.0 + _deterministic_noise(k, 4096)
            events.append(
                _make_event(
                    seq=seq,
                    source_id=sid,
                    ts_ns=ts,
                    pid=4105,
                    tid=0,
                    event_type="memory_sample",
                    task_name="compute_worker",
                    measurement=rss,
                    unit="bytes",
                    metadata={"rss_bytes": int(rss), "vm_size_bytes": int(rss * 1.4)},
                )
            )
            seq += 1

    elif code == "F":
        # Telemetry interruption: emits 12 clean activations and stops
        for k in range(12):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=15_000,
                    sched_latency_ns=90_000,
                    exec_duration_ns=1_900_000,
                    period_ns=10_000_000,
                    relative_deadline_ns=4_000_000,
                    execution_budget_ns=3_000_000,
                    cpu_time_ns=1_850_000,
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=24,
                )
            )
            seq += 1

    elif code == "G":
        # CPU contention: execution time stays ~2.05ms, scheduling latency jumps from 0.12ms to 2.65ms
        for k in range(28):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            contended = k >= 20
            sched_ns = 2_650_000 + abs(_deterministic_noise(k, 120_000)) if contended else 120_000 + abs(_deterministic_noise(k, 15_000))
            exec_ns = 2_050_000 + _deterministic_noise(k, 45_000)
            cpu_pct = 91.5 if contended else 23.0
            events.append(
                _make_event(
                    seq=seq,
                    source_id=sid,
                    ts_ns=t_nom + 100_000,
                    pid=0,
                    tid=0,
                    event_type="cpu_sample",
                    task_name="system",
                    measurement=cpu_pct,
                    unit="percent",
                )
            )
            seq += 1
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=180_000 if contended else 15_000,
                    sched_latency_ns=sched_ns,
                    exec_duration_ns=exec_ns,
                    period_ns=10_000_000,
                    relative_deadline_ns=4_000_000,
                    execution_budget_ns=3_200_000,
                    cpu_time_ns=exec_ns - 40_000,
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=18,
                    sched_policy="SCHED_RR",
                )
            )
            seq += 1

    elif code == "H":
        # Recovery: 18 baseline -> 6 overruns -> 20 healthy normal samples
        for k in range(44):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            if 18 <= k < 24:
                exec_ns = 5_200_000 + _deterministic_noise(k, 30_000)
            else:
                exec_ns = 2_100_000 + _deterministic_noise(k, 50_000)
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k, 20_000),
                    sched_latency_ns=110_000,
                    exec_duration_ns=exec_ns,
                    period_ns=10_000_000,
                    relative_deadline_ns=4_000_000,
                    execution_budget_ns=3_200_000,
                    cpu_time_ns=exec_ns - 35_000,
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=24,
                )
            )
            seq += 1

    elif code == "SHOWCASE":
        # Rich multi-task showcase populating every page simultaneously:
        # 1. control_loop (healthy 5ms task, 0 misses)
        # 2. sensor_pipeline (20 healthy @ 2.1ms -> 3 budget overruns @ 3.55ms -> 6 deadline misses @ 5.8ms)
        # 3. telemetry_logger (background logger experiencing scheduling delay during CPU surge)
        # 4. system CPU samples (24% -> 89%) + compute_worker memory leak (+512 KiB/s)
        for k in range(29):
            t_nom = base_monotonic_ns + (k + 1) * 10_000_000
            in_surge = k >= 23

            # Healthy high-priority control loop
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k + 2, 12_000),
                    sched_latency_ns=45_000 + abs(_deterministic_noise(k, 8_000)),
                    exec_duration_ns=860_000 + _deterministic_noise(k, 35_000),
                    period_ns=5_000_000,
                    relative_deadline_ns=2_000_000,
                    execution_budget_ns=1_500_000,
                    cpu_time_ns=840_000 + _deterministic_noise(k, 30_000),
                    pid=4100,
                    tid=2,
                    task_name="control_loop",
                    priority=30,
                )
            )
            seq += 1

            # Sensor pipeline: baseline -> budget overrun -> hard deadline miss
            if k < 20:
                sp_exec = 2_100_000 + _deterministic_noise(k, 55_000)
                sp_sched = 115_000 + abs(_deterministic_noise(k, 12_000))
            elif k < 23:
                sp_exec = 3_550_000 + _deterministic_noise(k, 30_000)
                sp_sched = 125_000
            else:
                sp_exec = 5_800_000 + _deterministic_noise(k, 40_000)
                sp_sched = 140_000
            events.append(
                _activation_event(
                    seq=seq,
                    source_id=sid,
                    activation_id=k,
                    nominal_release_ns=t_nom,
                    release_jitter_ns=_deterministic_noise(k, 22_000),
                    sched_latency_ns=sp_sched,
                    exec_duration_ns=sp_exec,
                    period_ns=10_000_000,
                    relative_deadline_ns=4_000_000,
                    execution_budget_ns=3_200_000,
                    cpu_time_ns=sp_exec - 45_000,
                    pid=4100,
                    tid=1,
                    task_name="sensor_pipeline",
                    priority=24,
                )
            )
            seq += 1

            # Background logger every 2nd tick
            if k % 2 == 0:
                events.append(
                    _activation_event(
                        seq=seq,
                        source_id=sid,
                        activation_id=k // 2,
                        nominal_release_ns=t_nom,
                        release_jitter_ns=_deterministic_noise(k, 30_000),
                        sched_latency_ns=1_850_000 if in_surge else 240_000,
                        exec_duration_ns=4_100_000 + _deterministic_noise(k, 120_000),
                        period_ns=20_000_000,
                        relative_deadline_ns=15_000_000,
                        execution_budget_ns=10_000_000,
                        cpu_time_ns=3_950_000,
                        pid=4102,
                        tid=1,
                        task_name="telemetry_logger",
                        priority=10,
                        sched_policy="SCHED_OTHER",
                    )
                )
                seq += 1

            # System CPU & monotonic memory growth samples (1s apart for slope clarity)
            if k < 18:
                mem_ts = base_monotonic_ns + (k + 1) * 1_000_000_000
                rss = 33_554_432.0 + k * 524_288.0 + _deterministic_noise(k, 4096)
                cpu_pct = 88.5 if k >= 14 else 24.0 + (_deterministic_noise(k, 25) / 10.0)
                events.append(
                    _make_event(
                        seq=seq,
                        source_id=sid,
                        ts_ns=mem_ts,
                        pid=0,
                        tid=0,
                        event_type="cpu_sample",
                        task_name="system",
                        measurement=cpu_pct,
                        unit="percent",
                    )
                )
                seq += 1
                events.append(
                    _make_event(
                        seq=seq,
                        source_id=sid,
                        ts_ns=mem_ts + 100_000,
                        pid=4105,
                        tid=0,
                        event_type="memory_sample",
                        task_name="compute_worker",
                        measurement=rss,
                        unit="bytes",
                        metadata={"rss_bytes": int(rss), "vm_size_bytes": int(rss * 1.4)},
                    )
                )
                seq += 1

    return events
