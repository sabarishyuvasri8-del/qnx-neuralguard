#!/usr/bin/env python3
"""Measure QNX NeuralGuard C11 agent core & Python host collector overhead."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "host-engine"))

from neuralguard.collectors.telemetry_collector import TelemetryCollector
from neuralguard.config import HostConfig
from neuralguard.storage.sqlite_store import SQLiteStore


def run_c_benchmark() -> dict | None:
    bench_bin = ROOT / "qnx-agent" / "build-host-tests" / "bench_agent_core"
    if not bench_bin.exists():
        return None
    proc = subprocess.run([str(bench_bin)], capture_output=True, text=True, check=True)
    return json.loads(proc.stdout)


async def run_host_benchmark(n_frames: int = 2000) -> dict:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "bench.db"
        store = SQLiteStore(str(db_path))
        cfg = HostConfig()
        collector = TelemetryCollector(config=cfg, store=store)

        frames = []
        base_ns = 1_000_000_000
        for i in range(n_frames):
            rel = base_ns + i * 10_000_000
            start = rel + 120_000
            comp = start + (2_100_000 if i % 20 != 19 else 4_800_000)
            payload = {
                "schema_version": "1.0",
                "event_id": f"bench-ev-{i}",
                "sequence_num": i + 1,
                "timestamp_monotonic_ns": comp,
                "source_id": "bench-host",
                "source_kind": "synthetic",
                "process_id": 1001,
                "thread_id": 2,
                "event_type": "task_activation",
                "task_name": "sensor_pipeline",
                "measurement": float(comp - start),
                "measurement_unit": "ns",
                "severity": "critical" if (comp - rel) > 4_000_000 else "info",
                "metadata": {
                    "activation_id": i,
                    "release_ns": rel,
                    "start_ns": start,
                    "completion_ns": comp,
                    "nominal_release_ns": rel,
                    "period_ns": 10_000_000,
                    "relative_deadline_ns": 4_000_000,
                    "execution_budget_ns": 3_200_000,
                },
            }
            frames.append(json.dumps(payload).encode("utf-8"))

        per_frame_ns: list[int] = []
        t_start = time.perf_counter_ns()
        for raw in frames:
            f0 = time.perf_counter_ns()
            res = await collector.ingest_raw_frame(raw)
            f1 = time.perf_counter_ns()
            if res.get("status") == "rejected":
                raise RuntimeError(f"Frame rejected during benchmark: {res}")
            per_frame_ns.append(f1 - f0)
        t_total_ns = time.perf_counter_ns() - t_start
        store.close()

        per_frame_ns.sort()
        total_sec = t_total_ns / 1_000_000_000
        return {
            "frames": n_frames,
            "total_seconds": round(total_sec, 4),
            "throughput_events_per_sec": round(n_frames / total_sec, 1),
            "p50_ms": round(per_frame_ns[len(per_frame_ns) // 2] / 1_000_000, 4),
            "p95_ms": round(per_frame_ns[(len(per_frame_ns) * 95) // 100] / 1_000_000, 4),
            "p99_ms": round(per_frame_ns[(len(per_frame_ns) * 99) // 100] / 1_000_000, 4),
            "max_ms": round(per_frame_ns[-1] / 1_000_000, 4),
        }


def main() -> int:
    c_stats = run_c_benchmark()
    host_stats = asyncio.run(run_host_benchmark())
    report = {
        "c11_agent_core_host_measured": c_stats,
        "host_collector_sqlite_measured": host_stats,
        "note": "Measured on development host (macOS); QNX 8.0 target numbers require qcc build on QNX target.",
    }
    out_dir = ROOT / "test-results"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "overhead-benchmark.json"
    out_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
